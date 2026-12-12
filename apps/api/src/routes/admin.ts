import type { FastifyInstance } from 'fastify';
import {
  AdminGamePolicyDecisionSchema,
  AdminHostApplicationDecisionSchema,
  AdminResolveAppealSchema,
  AdminSanctionRequestSchema,
  AdminSecondApprovalSchema,
} from '@khelsetu/shared';
import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { requireRole } from '../http/auth.js';
import { AppError, parseBody } from '../http/errors.js';
import { createNotification, notifyEntryMembers, recordAuditLog } from '../services/audit.js';
import { recomputeHostLeagueSnapshot } from '../services/rankings-service.js';

const ModerationDecisionSchema = z.object({
  status: z.enum(['investigating', 'resolved', 'dismissed']),
  resolutionNote: z.string().min(5).max(500),
});

const AdminPrizeStatusSchema = z.object({
  status: z.enum(['planned', 'secured', 'eligible', 'paid_externally', 'failed', 'under_review']),
  reason: z.string().min(5).max(500),
});

export async function registerAdminRoutes(app: FastifyInstance, db: DbClient): Promise<void> {
  app.get('/api/v1/admin/overview', async (req) => {
    requireRole(req, 'moderator', 'admin');

    const [
      pendingHostApps,
      openDisputes,
      openCases,
      pendingTwoPerson,
      pendingOutbox,
      failedOutbox,
      activeEvents,
    ] = await Promise.all([
      db.query<{ c: string }>("SELECT COUNT(*)::text AS c FROM host_applications WHERE status = 'pending'"),
      db.query<{ c: string }>("SELECT COUNT(*)::text AS c FROM disputes WHERE status IN ('open', 'under_review', 'appealed')"),
      db.query<{ c: string }>("SELECT COUNT(*)::text AS c FROM moderation_cases WHERE status IN ('open', 'investigating', 'appealed')"),
      db.query<{ c: string }>("SELECT COUNT(*)::text AS c FROM two_person_approvals WHERE status = 'pending_second_approval'"),
      db.query<{ c: string }>("SELECT COUNT(*)::text AS c FROM outbox_events WHERE status = 'pending'"),
      db.query<{ c: string }>("SELECT COUNT(*)::text AS c FROM outbox_events WHERE status = 'failed'"),
      db.query<{ c: string }>("SELECT COUNT(*)::text AS c FROM tournaments WHERE status IN ('registration_open', 'check_in', 'live', 'results_pending')"),
    ]);

    return {
      health: {
        dbKind: db.kind,
        status: 'ok',
        pendingOutboxEvents: Number(pendingOutbox.rows[0]?.c ?? 0),
        failedOutboxEvents: Number(failedOutbox.rows[0]?.c ?? 0),
      },
      queues: {
        pendingHostApplications: Number(pendingHostApps.rows[0]?.c ?? 0),
        openDisputes: Number(openDisputes.rows[0]?.c ?? 0),
        openModerationCases: Number(openCases.rows[0]?.c ?? 0),
        pendingTwoPersonApprovals: Number(pendingTwoPerson.rows[0]?.c ?? 0),
        activeEvents: Number(activeEvents.rows[0]?.c ?? 0),
      },
    };
  });

  app.get('/api/v1/admin/host-applications', async (req) => {
    requireRole(req, 'moderator', 'admin');
    const res = await db.query(
      `SELECT ha.*, p.display_name, u.email
       FROM host_applications ha
       JOIN users u ON u.id = ha.user_id
       JOIN player_profiles p ON p.user_id = ha.user_id
       ORDER BY
         CASE ha.status WHEN 'pending' THEN 1 ELSE 2 END,
         ha.created_at DESC`,
    );
    return { applications: res.rows };
  });

  app.post('/api/v1/admin/host-applications/:id/decide', async (req) => {
    const staff = requireRole(req, 'admin', 'moderator');
    const { id } = req.params as { id: string };
    const body = parseBody(AdminHostApplicationDecisionSchema, req.body);

    const result = await db.transaction(async (tx) => {
      const appRes = await tx.query<{
        id: string;
        user_id: string;
        organization_name: string;
        region_code: string;
        status: string;
      }>('SELECT * FROM host_applications WHERE id = $1 FOR UPDATE', [id]);
      const application = appRes.rows[0];
      if (!application) {
        throw new AppError(404, 'APPLICATION_NOT_FOUND', 'Host application not found');
      }
      if (application.status !== 'pending') {
        throw new AppError(409, 'ALREADY_DECIDED', 'Host application has already been decided');
      }

      const upd = await tx.query(
        `UPDATE host_applications
         SET status = $1, reviewer_id = $2, review_reason = $3, reviewed_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [body.status, staff.id, body.reason.trim(), id],
      );

      if (body.status === 'approved') {
        await tx.query(
          `UPDATE users
           SET role = CASE WHEN role = 'player' THEN 'host' ELSE role END,
               updated_at = NOW()
           WHERE id = $1`,
          [application.user_id],
        );

        await tx.query(
          `INSERT INTO host_profiles (
             id, user_id, organization_name, region_code, rank_status, accepted_host_rules_at
           ) VALUES (gen_random_uuid(), $1, $2, $3, 'provisional', NOW())
           ON CONFLICT (user_id) DO NOTHING`,
          [application.user_id, application.organization_name, application.region_code],
        );
      }

      await createNotification(tx, {
        userId: application.user_id,
        category: 'system',
        isEssential: true,
        title: `Host Application ${body.status === 'approved' ? 'Approved' : 'Rejected'}`,
        body: body.reason.trim(),
        deepLink: '/host-center',
      });

      await recordAuditLog(tx, {
        actorUserId: staff.id,
        actorRole: staff.role,
        action: `host_application.${body.status}`,
        entityType: 'host_application',
        entityId: id,
        reason: body.reason.trim(),
        metadata: { applicantUserId: application.user_id },
      });

      return upd.rows[0];
    });

    return { application: result };
  });

  app.post('/api/v1/admin/games/policy-review', async (req) => {
    const admin = requireRole(req, 'admin');
    const body = parseBody(AdminGamePolicyDecisionSchema, req.body);
    const region = body.regionCode.toUpperCase();

    const updated = await db.transaction(async (tx) => {
      const gameRes = await tx.query('SELECT id FROM games WHERE id = $1', [body.gameId]);
      if (gameRes.rows.length === 0) {
        throw new AppError(404, 'GAME_NOT_FOUND', 'Game not found');
      }

      const res = await tx.query(
        `INSERT INTO game_policy_reviews (
           id, game_id, region_code, availability_state, publisher, api_approval,
           tournament_license_tier, prize_sponsor_limits, branding_streaming_rules,
           allowed_territory, required_disclaimer, evidence_link, reviewer_id,
           review_date, expiry_date, restrictions, is_active
         ) VALUES (
           gen_random_uuid(), $1, $2, $3, $4, $5,
           $6, $7, $8,
           $9, 'Community event — not affiliated with or endorsed by the game publisher.', $10, $11,
           NOW(), $12, $13, TRUE
         )
         ON CONFLICT (game_id, region_code)
         DO UPDATE SET
           availability_state = EXCLUDED.availability_state,
           publisher = EXCLUDED.publisher,
           api_approval = EXCLUDED.api_approval,
           tournament_license_tier = EXCLUDED.tournament_license_tier,
           prize_sponsor_limits = EXCLUDED.prize_sponsor_limits,
           branding_streaming_rules = EXCLUDED.branding_streaming_rules,
           allowed_territory = EXCLUDED.allowed_territory,
           evidence_link = EXCLUDED.evidence_link,
           reviewer_id = EXCLUDED.reviewer_id,
           review_date = NOW(),
           expiry_date = EXCLUDED.expiry_date,
           restrictions = EXCLUDED.restrictions,
           is_active = TRUE
         RETURNING *`,
        [
          body.gameId,
          region,
          body.availabilityState,
          body.publisher,
          body.apiApproval,
          body.tournamentLicenseTier,
          body.prizeSponsorLimits,
          body.brandingStreamingRules,
          body.allowedTerritory,
          body.evidenceLink,
          admin.id,
          body.expiryDate,
          body.restrictions,
        ],
      );

      await recordAuditLog(tx, {
        actorUserId: admin.id,
        actorRole: admin.role,
        action: 'game_policy_review.updated',
        entityType: 'game',
        entityId: body.gameId,
        reason: body.reason.trim(),
        metadata: { region, availabilityState: body.availabilityState },
      });

      return res.rows[0];
    });

    return { policyReview: updated };
  });

  app.get('/api/v1/admin/disputes', async (req) => {
    requireRole(req, 'moderator', 'admin');
    const res = await db.query(
      `SELECT d.*, t.title AS tournament_title, bm.round_number, bm.match_number,
              bm.entry_a_id, bm.entry_b_id, ea.display_name AS entry_a_name, eb.display_name AS entry_b_name,
              dd.winner_entry_id AS resolved_winner_entry_id, dd.rule_applied, dd.decision_reason,
              dd.appeal_deadline, dd.decided_at
       FROM disputes d
       JOIN tournaments t ON t.id = d.tournament_id
       JOIN bracket_matches bm ON bm.id = d.match_id
       LEFT JOIN tournament_entries ea ON ea.id = bm.entry_a_id
       LEFT JOIN tournament_entries eb ON eb.id = bm.entry_b_id
       LEFT JOIN dispute_decisions dd ON dd.dispute_id = d.id
       ORDER BY
         CASE d.status WHEN 'open' THEN 1 WHEN 'under_review' THEN 2 ELSE 3 END,
         d.created_at DESC`,
    );

    const matchIds = res.rows.map((r) => (r as { match_id: string }).match_id);
    const reports =
      matchIds.length > 0
        ? (
            await db.query(
              `SELECT mr.*, te.display_name AS entry_name
               FROM match_reports mr
               JOIN tournament_entries te ON te.id = mr.entry_id
               WHERE mr.match_id = ANY($1::uuid[])`,
              [matchIds],
            )
          ).rows
        : [];

    return { disputes: res.rows, matchReports: reports };
  });

  app.get('/api/v1/admin/moderation-cases', async (req) => {
    requireRole(req, 'moderator', 'admin');
    const res = await db.query(
      `SELECT mc.*, rp.display_name AS reporter_name
       FROM moderation_cases mc
       JOIN player_profiles rp ON rp.user_id = mc.reporter_user_id
       ORDER BY
         CASE mc.status WHEN 'open' THEN 1 WHEN 'investigating' THEN 2 ELSE 3 END,
         mc.created_at DESC`,
    );
    return { cases: res.rows };
  });

  app.post('/api/v1/admin/moderation-cases/:id/decide', async (req) => {
    const staff = requireRole(req, 'moderator', 'admin');
    const { id } = req.params as { id: string };
    const body = parseBody(ModerationDecisionSchema, req.body);

    const updated = await db.transaction(async (tx) => {
      const res = await tx.query(
        `UPDATE moderation_cases
         SET status = $1,
             assigned_moderator_id = $2,
             resolution_note = $3,
             resolved_at = CASE WHEN $1 IN ('resolved', 'dismissed') THEN NOW() ELSE NULL END
         WHERE id = $4
         RETURNING *`,
        [body.status, staff.id, body.resolutionNote.trim(), id],
      );
      if (res.rows.length === 0) {
        throw new AppError(404, 'CASE_NOT_FOUND', 'Moderation case not found');
      }

      const c = res.rows[0] as { target_type: string; target_id: string };
      if (body.status === 'resolved' && c.target_type === 'host') {
        const hostTournaments = await tx.query<{
          game_id: string;
          region_code: string;
          season: string;
        }>(
          'SELECT DISTINCT game_id, region_code, season FROM tournaments WHERE host_id = $1',
          [c.target_id],
        );
        for (const ht of hostTournaments.rows) {
          await recomputeHostLeagueSnapshot(tx, {
            hostId: c.target_id,
            gameId: ht.game_id,
            regionCode: ht.region_code,
            season: ht.season,
            reason: `Policy & safety update from moderation case resolution`,
          });
        }
      }

      await recordAuditLog(tx, {
        actorUserId: staff.id,
        actorRole: staff.role,
        action: `moderation_case.${body.status}`,
        entityType: 'moderation_case',
        entityId: id,
        reason: body.resolutionNote.trim(),
      });
      return res.rows[0];
    });

    return { case: updated };
  });

  app.post('/api/v1/admin/sanctions', async (req, reply) => {
    const staff = requireRole(req, 'moderator', 'admin');
    const body = parseBody(AdminSanctionRequestSchema, req.body);

    if (body.actionType === 'permanent_ban' || body.actionType === 'ranking_reset') {
      const approval = await db.transaction(async (tx) => {
        const res = await tx.query(
          `INSERT INTO two_person_approvals (
             id, action_type, target_type, target_id, payload,
             initiator_user_id, initiator_reason, status
           ) VALUES (gen_random_uuid(), $1, 'user', $2, $3::jsonb, $4, $5, 'pending_second_approval')
           RETURNING *`,
          [
            body.actionType,
            body.targetUserId,
            JSON.stringify({ targetUserId: body.targetUserId }),
            staff.id,
            body.reason.trim(),
          ],
        );

        await recordAuditLog(tx, {
          actorUserId: staff.id,
          actorRole: staff.role,
          action: `two_person_approval.requested.${body.actionType}`,
          entityType: 'user',
          entityId: body.targetUserId,
          reason: body.reason.trim(),
        });

        return res.rows[0];
      });

      return reply.status(202).send({
        requiresSecondReviewer: true,
        approval,
      });
    }

    await db.transaction(async (tx) => {
      if (body.actionType === 'temporary_suspension') {
        await tx.query(
          "UPDATE users SET account_status = 'suspended', updated_at = NOW() WHERE id = $1",
          [body.targetUserId],
        );
      }

      await createNotification(tx, {
        userId: body.targetUserId,
        category: 'system',
        isEssential: true,
        title: `Account Notice: ${body.actionType === 'warning' ? 'Official Warning' : 'Temporary Suspension'}`,
        body: body.reason.trim(),
      });

      await recordAuditLog(tx, {
        actorUserId: staff.id,
        actorRole: staff.role,
        action: `sanction.${body.actionType}`,
        entityType: 'user',
        entityId: body.targetUserId,
        reason: body.reason.trim(),
        metadata: { durationHours: body.durationHours ?? null },
      });
    });

    return { ok: true, requiresSecondReviewer: false };
  });

  app.get('/api/v1/admin/two-person-approvals', async (req) => {
    requireRole(req, 'moderator', 'admin');
    const res = await db.query(
      `SELECT tpa.*, ip.display_name AS initiator_name, sp.display_name AS second_reviewer_name
       FROM two_person_approvals tpa
       JOIN player_profiles ip ON ip.user_id = tpa.initiator_user_id
       LEFT JOIN player_profiles sp ON sp.user_id = tpa.second_reviewer_id
       ORDER BY
         CASE tpa.status WHEN 'pending_second_approval' THEN 1 ELSE 2 END,
         tpa.created_at DESC`,
    );
    return { approvals: res.rows };
  });

  app.post('/api/v1/admin/two-person-approvals/:id/review', async (req) => {
    const reviewer = requireRole(req, 'admin', 'moderator');
    const { id } = req.params as { id: string };
    const body = parseBody(AdminSecondApprovalSchema, req.body);

    const updated = await db.transaction(async (tx) => {
      const res = await tx.query<{
        id: string;
        action_type: 'permanent_ban' | 'ranking_reset' | 'post_event_prize_correction';
        target_type: string;
        target_id: string;
        payload: Record<string, unknown>;
        initiator_user_id: string;
        status: string;
      }>('SELECT * FROM two_person_approvals WHERE id = $1 FOR UPDATE', [id]);
      const reqRow = res.rows[0];
      if (!reqRow) {
        throw new AppError(404, 'APPROVAL_NOT_FOUND', 'Approval request not found');
      }
      if (reqRow.status !== 'pending_second_approval') {
        throw new AppError(409, 'ALREADY_DECIDED', 'This approval request has already been decided');
      }
      if (reqRow.initiator_user_id === reviewer.id) {
        throw new AppError(
          403,
          'SECOND_REVIEWER_REQUIRED',
          'A different staff member must serve as the second reviewer for permanent bans, ranking resets, and post-event prize corrections',
        );
      }

      const upd = await tx.query(
        `UPDATE two_person_approvals
         SET second_reviewer_id = $1,
             second_review_reason = $2,
             status = $3,
             decided_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [reviewer.id, body.reason.trim(), body.decision, id],
      );

      if (body.decision === 'approved') {
        if (reqRow.action_type === 'permanent_ban') {
          await tx.query(
            "UPDATE users SET account_status = 'banned', updated_at = NOW() WHERE id = $1",
            [reqRow.target_id],
          );
          await tx.query('UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = $1', [
            reqRow.target_id,
          ]);
        } else if (reqRow.action_type === 'ranking_reset') {
          await tx.query(
            `UPDATE player_results
             SET is_disqualified = TRUE, event_points = 0
             WHERE user_id = $1`,
            [reqRow.target_id],
          );
          await tx.query(
            `UPDATE player_rating_snapshots
             SET season_score = 0, computed_at = NOW()
             WHERE user_id = $1`,
            [reqRow.target_id],
          );
        } else if (reqRow.action_type === 'post_event_prize_correction') {
          const nextStatus = String(reqRow.payload.nextStatus ?? 'under_review');
          await tx.query(
            `UPDATE prize_commitments
             SET status = $1, updated_by_user_id = $2, updated_at = NOW()
             WHERE tournament_id = $3`,
            [nextStatus, reviewer.id, reqRow.target_id],
          );
        }
      }

      await recordAuditLog(tx, {
        actorUserId: reviewer.id,
        actorRole: reviewer.role,
        action: `two_person_approval.${body.decision}.${reqRow.action_type}`,
        entityType: reqRow.target_type,
        entityId: reqRow.target_id,
        reason: body.reason.trim(),
        metadata: { approvalId: id, initiatorUserId: reqRow.initiator_user_id },
      });

      return upd.rows[0];
    });

    return { approval: updated };
  });

  app.post('/api/v1/admin/prizes/:tournamentId/status', async (req, reply) => {
    const staff = requireRole(req, 'admin', 'moderator');
    const { tournamentId } = req.params as { tournamentId: string };
    const body = parseBody(AdminPrizeStatusSchema, req.body);

    const tRes = await db.query<{ status: string }>(
      'SELECT status FROM tournaments WHERE id = $1',
      [tournamentId],
    );
    const t = tRes.rows[0];
    if (!t) {
      throw new AppError(404, 'TOURNAMENT_NOT_FOUND', 'Tournament not found');
    }

    if (t.status === 'completed') {
      const approval = await db.transaction(async (tx) => {
        const res = await tx.query(
          `INSERT INTO two_person_approvals (
             id, action_type, target_type, target_id, payload,
             initiator_user_id, initiator_reason, status
           ) VALUES (
             gen_random_uuid(), 'post_event_prize_correction', 'tournament', $1, $2::jsonb,
             $3, $4, 'pending_second_approval'
           )
           RETURNING *`,
          [
            tournamentId,
            JSON.stringify({ nextStatus: body.status }),
            staff.id,
            body.reason.trim(),
          ],
        );
        await recordAuditLog(tx, {
          actorUserId: staff.id,
          actorRole: staff.role,
          action: 'two_person_approval.requested.post_event_prize_correction',
          entityType: 'tournament',
          entityId: tournamentId,
          reason: body.reason.trim(),
        });
        return res.rows[0];
      });
      return reply.status(202).send({ requiresSecondReviewer: true, approval });
    }

    const updated = await db.transaction(async (tx) => {
      const res = await tx.query(
        `UPDATE prize_commitments
         SET status = $1, updated_by_user_id = $2, updated_at = NOW()
         WHERE tournament_id = $3
         RETURNING *`,
        [body.status, staff.id, tournamentId],
      );
      if (res.rows.length === 0) {
        throw new AppError(404, 'PRIZE_COMMITMENT_NOT_FOUND', 'No prize commitment exists for this event');
      }
      await recordAuditLog(tx, {
        actorUserId: staff.id,
        actorRole: staff.role,
        action: 'prize_commitment.status_updated',
        entityType: 'tournament',
        entityId: tournamentId,
        reason: body.reason.trim(),
        metadata: { status: body.status },
      });
      return res.rows[0];
    });

    return { requiresSecondReviewer: false, prizeCommitment: updated };
  });

  app.get('/api/v1/admin/audit-log', async (req) => {
    requireRole(req, 'moderator', 'admin');
    const res = await db.query(
      `SELECT al.*, p.display_name AS actor_name
       FROM audit_log al
       LEFT JOIN player_profiles p ON p.user_id = al.actor_user_id
       ORDER BY al.created_at DESC
       LIMIT 150`,
    );
    return { entries: res.rows };
  });

  app.get('/api/v1/admin/events', async (req) => {
    requireRole(req, 'moderator', 'admin');
    const res = await db.query(
      `SELECT t.id, t.title, t.status, t.region_code, t.season, t.format, t.capacity,
              t.starts_at, g.title AS game_title, hp.organization_name AS host_name,
              COALESCE(pc.status, 'none') AS prize_status,
              pc.total_value_inr_label AS prize_label,
              (SELECT COUNT(*)::int FROM tournament_entries te WHERE te.tournament_id = t.id AND te.status IN ('registered', 'checked_in')) AS registered_count,
              (SELECT COUNT(*)::int FROM disputes d WHERE d.tournament_id = t.id AND d.status IN ('open', 'under_review', 'appealed')) AS open_disputes_count
       FROM tournaments t
       JOIN games g ON g.id = t.game_id
       JOIN host_profiles hp ON hp.id = t.host_id
       LEFT JOIN prize_commitments pc ON pc.tournament_id = t.id
       ORDER BY
         CASE WHEN t.status IN ('live', 'check_in', 'registration_open', 'results_pending') THEN 1 ELSE 2 END,
         t.starts_at DESC
       LIMIT 100`,
    );
    return { events: res.rows };
  });

  app.get('/api/v1/admin/ranking-audit', async (req) => {
    requireRole(req, 'moderator', 'admin');
    const [playerSnapshots, hostSnapshots, recentResults] = await Promise.all([
      db.query(
        `SELECT prs.*, p.display_name, u.account_status, g.title AS game_title, gm.name AS mode_name
         FROM player_rating_snapshots prs
         JOIN users u ON u.id = prs.user_id
         JOIN player_profiles p ON p.user_id = prs.user_id
         JOIN games g ON g.id = prs.game_id
         JOIN game_modes gm ON gm.id = prs.mode_id
         ORDER BY prs.computed_at DESC, prs.season_score DESC
         LIMIT 50`,
      ),
      db.query(
        `SELECT hrs.*, hp.organization_name, g.title AS game_title
         FROM host_rating_snapshots hrs
         JOIN host_profiles hp ON hp.id = hrs.host_id
         JOIN games g ON g.id = hrs.game_id
         ORDER BY hrs.computed_at DESC
         LIMIT 50`,
      ),
      db.query(
        `SELECT pr.*, p.display_name, t.title AS tournament_title, g.title AS game_title
         FROM player_results pr
         JOIN player_profiles p ON p.user_id = pr.user_id
         JOIN tournaments t ON t.id = pr.tournament_id
         JOIN games g ON g.id = pr.game_id
         ORDER BY pr.created_at DESC
         LIMIT 50`,
      ),
    ]);
    return {
      playerSnapshots: playerSnapshots.rows,
      hostSnapshots: hostSnapshots.rows,
      recentResults: recentResults.rows,
    };
  });

  app.get('/api/v1/admin/players', async (req) => {
    requireRole(req, 'moderator', 'admin');
    const res = await db.query(
      `SELECT u.id, u.email, u.role, u.region_code, u.account_status, p.display_name
       FROM users u
       JOIN player_profiles p ON p.user_id = u.id
       WHERE u.account_status <> 'deleted'
       ORDER BY u.created_at DESC
       LIMIT 100`,
    );
    return { players: res.rows };
  });

  app.post('/api/v1/admin/disputes/:disputeId/appeal-decide', async (req) => {
    const mod = requireRole(req, 'moderator', 'admin');
    const { disputeId } = req.params as { disputeId: string };
    const body = parseBody(AdminResolveAppealSchema, req.body);

    const updated = await db.transaction(async (tx) => {
      const dRes = await tx.query<{
        id: string;
        tournament_id: string;
        match_id: string;
        status: string;
        tournament_status: string;
        tournament_title: string;
        entry_a_id: string | null;
        entry_b_id: string | null;
        next_match_id: string | null;
        next_slot: 'a' | 'b' | null;
        previous_winner_entry_id: string | null;
      }>(
        `SELECT d.id, d.tournament_id, d.match_id, d.status,
                t.status AS tournament_status, t.title AS tournament_title,
                bm.entry_a_id, bm.entry_b_id, bm.next_match_id, bm.next_slot,
                dd.winner_entry_id AS previous_winner_entry_id
         FROM disputes d
         JOIN tournaments t ON t.id = d.tournament_id
         JOIN bracket_matches bm ON bm.id = d.match_id
         LEFT JOIN dispute_decisions dd ON dd.dispute_id = d.id
         WHERE d.id = $1
         FOR UPDATE OF d`,
        [disputeId],
      );
      const d = dRes.rows[0];
      if (!d) {
        throw new AppError(404, 'DISPUTE_NOT_FOUND', 'Dispute not found');
      }
      if (d.status !== 'appealed') {
        throw new AppError(409, 'DISPUTE_NOT_APPEALED', 'Only appealed disputes can be decided via appeal review');
      }

      if (body.outcome === 'overturned') {
        if (!body.winnerEntryId || (body.winnerEntryId !== d.entry_a_id && body.winnerEntryId !== d.entry_b_id)) {
          throw new AppError(400, 'INVALID_WINNER', 'Overturning an appeal requires a valid winnerEntryId from the match');
        }
        if (d.tournament_status === 'completed') {
          throw new AppError(
            409,
            'TOURNAMENT_ALREADY_COMPLETED',
            'Tournament is already finalized; use a two-person ranking_reset or manual correction rather than mutating completed bracket slots',
          );
        }
        if (d.next_match_id) {
          const nextRes = await tx.query<{ status: string }>(
            'SELECT status FROM bracket_matches WHERE id = $1 FOR UPDATE',
            [d.next_match_id],
          );
          if (nextRes.rows[0]?.status === 'confirmed' || nextRes.rows[0]?.status === 'disputed') {
            throw new AppError(
              409,
              'NEXT_MATCH_LOCKED',
              'Next round match has already been confirmed or disputed; appeal overturn cannot alter bracket slot directly',
            );
          }
          if (d.next_slot) {
            const slotCol = d.next_slot === 'a' ? 'entry_a_id' : 'entry_b_id';
            await tx.query(
              `UPDATE bracket_matches SET ${slotCol} = $1 WHERE id = $2`,
              [body.winnerEntryId, d.next_match_id],
            );
          }
        }
        await tx.query(
          `UPDATE bracket_matches
           SET winner_entry_id = $1, confirmed_at = NOW()
           WHERE id = $2`,
          [body.winnerEntryId, d.match_id],
        );
        await tx.query(
          `UPDATE dispute_decisions
           SET winner_entry_id = $1,
               rule_applied = $2,
               decision_reason = $3,
               evidence_reference = $4,
               moderator_id = $5,
               decided_at = NOW()
           WHERE dispute_id = $6`,
          [
            body.winnerEntryId,
            body.ruleApplied.trim(),
            `[APPEAL OVERTURNED] ${body.decisionReason.trim()}`,
            body.evidenceReference.trim(),
            mod.id,
            disputeId,
          ],
        );
      }

      const upd = await tx.query(
        `UPDATE disputes SET status = 'resolved' WHERE id = $1 RETURNING *`,
        [disputeId],
      );
      await tx.query(
        `UPDATE moderation_cases
         SET status = 'resolved', assigned_moderator_id = $1, resolution_note = $2, resolved_at = NOW()
         WHERE target_type = 'match' AND target_id = $3 AND status = 'appealed'`,
        [mod.id, `${body.outcome}: ${body.decisionReason.trim()}`, d.match_id],
      );

      for (const eid of [d.entry_a_id, d.entry_b_id]) {
        if (!eid) continue;
        await notifyEntryMembers(tx, {
          entryId: eid,
          category: 'dispute',
          title: `Appeal Decision: ${d.tournament_title}`,
          body: `Appeal ${body.outcome === 'overturned' ? 'overturned prior ruling' : 'upheld original decision'}: ${body.decisionReason.trim()}`,
          deepLink: `/tournament/${d.tournament_id}`,
        });
      }

      await recordAuditLog(tx, {
        actorUserId: mod.id,
        actorRole: mod.role,
        action: `dispute.appeal_${body.outcome}`,
        entityType: 'dispute',
        entityId: disputeId,
        reason: body.decisionReason.trim(),
        metadata: {
          matchId: d.match_id,
          previousWinnerEntryId: d.previous_winner_entry_id,
          newWinnerEntryId: body.outcome === 'overturned' ? body.winnerEntryId : d.previous_winner_entry_id,
          ruleApplied: body.ruleApplied.trim(),
          evidenceReference: body.evidenceReference.trim(),
        },
      });

      return upd.rows[0];
    });

    return { dispute: updated };
  });
}
