import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { CreateTeamSchema, InviteTeamMemberSchema } from '@khelsetu/shared';
import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { requireAuth } from '../http/auth.js';
import { AppError, parseBody } from '../http/errors.js';
import { createNotification, recordAuditLog } from '../services/audit.js';

const RespondInviteSchema = z.object({
  accept: z.boolean(),
});

export async function registerTeamRoutes(app: FastifyInstance, db: DbClient): Promise<void> {
  app.get('/api/v1/teams', async (req) => {
    const query = (req.query ?? {}) as {
      gameId?: string;
      region?: string;
      skillBand?: string;
      mineOnly?: string;
    };
    const viewer = req.authUser;
    const regionCode = (query.region || viewer?.regionCode || 'IN').toUpperCase();

    if (query.mineOnly === 'true') {
      const auth = requireAuth(req);
      const mine = await db.query(
        `SELECT t.*, g.title AS game_title, gm.name AS mode_name, gm.team_size, gm.max_substitutes,
                tm.role AS my_role, tm.status AS my_membership_status,
                (SELECT COUNT(*)::int FROM team_memberships m WHERE m.team_id = t.id AND m.status = 'active') AS active_member_count
         FROM team_memberships tm
         JOIN teams t ON t.id = tm.team_id
         JOIN games g ON g.id = t.game_id
         JOIN game_modes gm ON gm.id = t.mode_id
         WHERE tm.user_id = $1 AND tm.status IN ('active', 'invited')
         ORDER BY t.created_at DESC`,
        [auth.id],
      );
      return { teams: mine.rows };
    }

    const params: unknown[] = [regionCode];
    const clauses = ['t.region_code = $1'];
    if (query.gameId) {
      params.push(query.gameId);
      clauses.push(`t.game_id = $${params.length}`);
    }
    if (query.skillBand) {
      params.push(query.skillBand);
      clauses.push(`t.skill_band = $${params.length}`);
    }

    const res = await db.query(
      `SELECT t.*, g.title AS game_title, gm.name AS mode_name, gm.team_size, gm.max_substitutes,
              p.display_name AS captain_name,
              (SELECT COUNT(*)::int FROM team_memberships m WHERE m.team_id = t.id AND m.status = 'active') AS active_member_count
       FROM teams t
       JOIN games g ON g.id = t.game_id
       JOIN game_modes gm ON gm.id = t.mode_id
       JOIN player_profiles p ON p.user_id = t.captain_user_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY t.created_at DESC
       LIMIT 50`,
      params,
    );

    return { teams: res.rows };
  });

  app.get('/api/v1/teams/discover/players', async (req) => {
    const auth = requireAuth(req);
    const query = (req.query ?? {}) as {
      gameId?: string;
      role?: string;
      region?: string;
      language?: string;
      skillBand?: string;
      availability?: string;
    };

    const region = (query.region || auth.regionCode || 'IN').toUpperCase();
    const params: unknown[] = [auth.id, region];
    const clauses = [
      "u.account_status = 'active'",
      'u.id <> $1',
      'u.region_code = $2',
      "pref.profile_visibility <> 'private'",
      'pref.scouting_discoverable = TRUE',
      `NOT EXISTS (
         SELECT 1 FROM user_blocks ub
         WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = u.id)
            OR (ub.blocker_user_id = u.id AND ub.blocked_user_id = $1)
       )`,
    ];

    if (query.skillBand) {
      params.push(query.skillBand);
      clauses.push(`p.skill_band = $${params.length}`);
    }
    if (query.role) {
      params.push(query.role.toLowerCase());
      clauses.push(`LOWER(p.primary_role) = $${params.length}`);
    }
    if (query.availability) {
      params.push(query.availability);
      clauses.push(`p.availability_status = $${params.length}`);
    }
    if (query.gameId) {
      params.push(query.gameId);
      clauses.push(
        `EXISTS (SELECT 1 FROM player_game_accounts pga WHERE pga.user_id = u.id AND pga.game_id = $${params.length})`,
      );
    }
    if (query.language) {
      params.push(query.language);
      clauses.push(`p.preferred_languages::text ILIKE '%' || $${params.length} || '%'`);
    }

    const res = await db.query(
      `SELECT u.id, p.display_name, u.region_code, p.primary_role, p.skill_band,
              CASE WHEN pref.show_availability THEN p.availability_status ELSE NULL END AS availability_status,
              p.preferred_languages
       FROM users u
       JOIN player_profiles p ON p.user_id = u.id
       JOIN user_preferences pref ON pref.user_id = u.id
       WHERE ${clauses.join(' AND ')}
       ORDER BY p.updated_at DESC
       LIMIT 50`,
      params,
    );

    return { players: res.rows };
  });

  app.post('/api/v1/teams', async (req, reply) => {
    const auth = requireAuth(req);
    const body = parseBody(CreateTeamSchema, req.body);

    const modeRes = await db.query<{ id: string; game_id: string; format: string }>(
      'SELECT id, game_id, format FROM game_modes WHERE id = $1 AND game_id = $2',
      [body.modeId, body.gameId],
    );
    const mode = modeRes.rows[0];
    if (!mode) {
      throw new AppError(404, 'MODE_NOT_FOUND', 'Game mode not found for this game');
    }

    const teamId = crypto.randomUUID();
    const team = await db.transaction(async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO teams (
           id, name, tag, game_id, mode_id, region_code, preferred_language,
           skill_band, recruiting_open, captain_user_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`,
        [
          teamId,
          body.name.trim(),
          body.tag.trim(),
          body.gameId,
          body.modeId,
          body.regionCode.toUpperCase(),
          body.preferredLanguage,
          body.skillBand,
          body.recruitingOpen,
          auth.id,
        ],
      );

      await tx.query(
        `INSERT INTO team_memberships (id, team_id, user_id, role, status, invited_by_user_id, joined_at)
         VALUES (gen_random_uuid(), $1, $2, 'captain', 'active', $2, NOW())`,
        [teamId, auth.id],
      );

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'team.created',
        entityType: 'team',
        entityId: teamId,
        metadata: { gameId: body.gameId, modeId: body.modeId },
      });

      return inserted.rows[0];
    });

    return reply.status(201).send({ team });
  });

  app.get('/api/v1/teams/:id', async (req) => {
    const { id } = req.params as { id: string };

    const teamRes = await db.query(
      `SELECT t.*, g.title AS game_title, gm.name AS mode_name, gm.format, gm.team_size, gm.max_substitutes
       FROM teams t
       JOIN games g ON g.id = t.game_id
       JOIN game_modes gm ON gm.id = t.mode_id
       WHERE t.id = $1`,
      [id],
    );
    const team = teamRes.rows[0];
    if (!team) {
      throw new AppError(404, 'TEAM_NOT_FOUND', 'Team not found');
    }

    const membersRes = await db.query(
      `SELECT tm.id, tm.user_id, p.display_name, p.primary_role, p.skill_band,
              tm.role, tm.status, tm.joined_at, tm.left_at, tm.created_at
       FROM team_memberships tm
       JOIN player_profiles p ON p.user_id = tm.user_id
       WHERE tm.team_id = $1
       ORDER BY
         CASE tm.status WHEN 'active' THEN 1 WHEN 'invited' THEN 2 ELSE 3 END,
         tm.created_at ASC`,
      [id],
    );

    const activeRoster = membersRes.rows.filter(
      (m) => (m as { status: string }).status === 'active' || (m as { status: string }).status === 'invited',
    );
    const rosterHistory = membersRes.rows.filter(
      (m) => (m as { status: string }).status === 'left' || (m as { status: string }).status === 'removed',
    );

    return { team, activeRoster, rosterHistory };
  });

  app.post('/api/v1/teams/:id/invite', async (req) => {
    const auth = requireAuth(req);
    const { id: teamId } = req.params as { id: string };
    const body = parseBody(InviteTeamMemberSchema, req.body);

    await db.transaction(async (tx) => {
      const teamRes = await tx.query<{
        id: string;
        name: string;
        team_size: number;
        max_substitutes: number;
      }>(
        `SELECT t.id, t.name, gm.team_size, gm.max_substitutes
         FROM teams t
         JOIN game_modes gm ON gm.id = t.mode_id
         WHERE t.id = $1
         FOR UPDATE OF t`,
        [teamId],
      );
      const team = teamRes.rows[0];
      if (!team) {
        throw new AppError(404, 'TEAM_NOT_FOUND', 'Team not found');
      }

      const actorRoleRes = await tx.query<{ role: string }>(
        `SELECT role FROM team_memberships
         WHERE team_id = $1 AND user_id = $2 AND status = 'active'`,
        [teamId, auth.id],
      );
      const actorRole = actorRoleRes.rows[0]?.role;
      if (actorRole !== 'captain' && actorRole !== 'manager') {
        throw new AppError(403, 'FORBIDDEN', 'Only team captain or manager can invite players');
      }

      const targetRes = await tx.query<{ id: string }>(
        "SELECT id FROM users WHERE id = $1 AND account_status = 'active'",
        [body.targetUserId],
      );
      if (targetRes.rows.length === 0) {
        throw new AppError(404, 'TARGET_USER_NOT_FOUND', 'Target player not found');
      }

      const countRes = await tx.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM team_memberships
         WHERE team_id = $1 AND status IN ('active', 'invited')`,
        [teamId],
      );
      const maxRoster = team.team_size + team.max_substitutes + 1;
      if (Number(countRes.rows[0]?.total ?? 0) >= maxRoster) {
        throw new AppError(
          409,
          'ROSTER_FULL',
          `Team roster cap (${maxRoster} including substitutes/manager) reached`,
        );
      }

      const existingRes = await tx.query(
        `SELECT id FROM team_memberships
         WHERE team_id = $1 AND user_id = $2 AND status IN ('active', 'invited')`,
        [teamId, body.targetUserId],
      );
      if (existingRes.rows.length > 0) {
        throw new AppError(409, 'ALREADY_ON_TEAM', 'Player is already invited or active on this team');
      }

      await tx.query(
        `INSERT INTO team_memberships (id, team_id, user_id, role, status, invited_by_user_id)
         VALUES (gen_random_uuid(), $1, $2, $3, 'invited', $4)`,
        [teamId, body.targetUserId, body.role, auth.id],
      );

      await createNotification(tx, {
        userId: body.targetUserId,
        category: 'system',
        isEssential: true,
        title: `Team Invite: ${team.name}`,
        body: `You were invited to join ${team.name} as ${body.role}.`,
        deepLink: `/team/${teamId}`,
      });

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'team.member_invited',
        entityType: 'team',
        entityId: teamId,
        metadata: { targetUserId: body.targetUserId, role: body.role },
      });
    });

    return { ok: true };
  });

  app.post('/api/v1/teams/:id/respond', async (req) => {
    const auth = requireAuth(req);
    const { id: teamId } = req.params as { id: string };
    const body = parseBody(RespondInviteSchema, req.body);

    await db.transaction(async (tx) => {
      const inviteRes = await tx.query<{ id: string }>(
        `SELECT id FROM team_memberships
         WHERE team_id = $1 AND user_id = $2 AND status = 'invited'`,
        [teamId, auth.id],
      );
      const invite = inviteRes.rows[0];
      if (!invite) {
        throw new AppError(404, 'INVITE_NOT_FOUND', 'No pending invite found for this team');
      }

      if (body.accept) {
        await tx.query(
          `UPDATE team_memberships
           SET status = 'active', joined_at = NOW()
           WHERE id = $1`,
          [invite.id],
        );
      } else {
        await tx.query(
          `UPDATE team_memberships
           SET status = 'left', left_at = NOW()
           WHERE id = $1`,
          [invite.id],
        );
      }

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: body.accept ? 'team.invite_accepted' : 'team.invite_declined',
        entityType: 'team',
        entityId: teamId,
      });
    });

    return { ok: true };
  });

  app.post('/api/v1/teams/:id/leave', async (req) => {
    const auth = requireAuth(req);
    const { id: teamId } = req.params as { id: string };

    await db.transaction(async (tx) => {
      const memberRes = await tx.query<{ id: string; role: string }>(
        `SELECT id, role FROM team_memberships
         WHERE team_id = $1 AND user_id = $2 AND status = 'active'`,
        [teamId, auth.id],
      );
      const member = memberRes.rows[0];
      if (!member) {
        throw new AppError(404, 'MEMBERSHIP_NOT_FOUND', 'Active team membership not found');
      }
      if (member.role === 'captain') {
        throw new AppError(
          400,
          'CAPTAIN_CANNOT_LEAVE',
          'Team captain cannot leave without transferring leadership or disbanding',
        );
      }

      await tx.query(
        `UPDATE team_memberships
         SET status = 'left', left_at = NOW()
         WHERE id = $1`,
        [member.id],
      );
      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'team.member_left',
        entityType: 'team',
        entityId: teamId,
      });
    });

    return { ok: true };
  });
}
