import type { FastifyInstance } from 'fastify';
import {
  CreateModerationReportSchema,
  PLAYER_BEST_N_EVENTS,
  PLAYER_LEADERBOARD_FORMULA_VERSION,
  PLAYER_MIN_VERIFIED_ENTRANTS,
} from '@khelsetu/shared';
import type { DbClient } from '../db/client.js';
import { requireAuth } from '../http/auth.js';
import { AppError, parseBody } from '../http/errors.js';
import { recordAuditLog } from '../services/audit.js';

export async function registerCommunityRoutes(app: FastifyInstance, db: DbClient): Promise<void> {
  app.get('/api/v1/leaderboards/players', async (req) => {
    const query = (req.query ?? {}) as {
      gameId?: string;
      modeId?: string;
      platform?: string;
      region?: string;
      season?: string;
    };
    const region = (query.region || 'IN').toUpperCase();
    const season = query.season || '2026-S1';

    const params: unknown[] = [region, season];
    const clauses = [
      'prs.region_code = $1',
      'prs.season = $2',
      'prs.season_score > 0',
      "u.account_status = 'active'",
    ];

    if (query.gameId) {
      params.push(query.gameId);
      clauses.push(`prs.game_id = $${params.length}`);
    }
    if (query.modeId) {
      params.push(query.modeId);
      clauses.push(`prs.mode_id = $${params.length}`);
    }
    if (query.platform) {
      params.push(query.platform);
      clauses.push(`prs.platform = $${params.length}`);
    }

    const res = await db.query<{
      user_id: string;
      display_name: string;
      region_code: string;
      game_id: string;
      game_title: string;
      mode_id: string;
      mode_name: string;
      platform: string;
      season: string;
      season_score: string;
      verified_events_count: number;
      verified_matches_count: number;
      counted_events_count: number;
      formula_version: string;
      computed_at: string;
    }>(
      `SELECT prs.*, p.display_name, g.title AS game_title, gm.name AS mode_name
       FROM player_rating_snapshots prs
       JOIN users u ON u.id = prs.user_id
       JOIN player_profiles p ON p.user_id = prs.user_id
       JOIN games g ON g.id = prs.game_id
       JOIN game_modes gm ON gm.id = prs.mode_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY prs.season_score DESC, prs.verified_matches_count DESC, prs.computed_at ASC
       LIMIT 100`,
      params,
    );

    return {
      regionCode: region,
      season,
      formulaVersion: PLAYER_LEADERBOARD_FORMULA_VERSION,
      explanation: `Rankings are strictly separated by game, mode, platform, region, and season. Only finalized, verified events with >= ${PLAYER_MIN_VERIFIED_ENTRANTS} verified entrants count. Season score sums the player's best ${PLAYER_BEST_N_EVENTS} events: base placement points (100/75/55/35/20/10) × min(1.5, sqrt(verified_entries / 16)).`,
      entries: res.rows.map((r, index) => ({
        rank: index + 1,
        userId: r.user_id,
        displayName: r.display_name,
        regionCode: r.region_code,
        gameId: r.game_id,
        gameTitle: r.game_title,
        modeId: r.mode_id,
        modeName: r.mode_name,
        platform: r.platform,
        season: r.season,
        seasonScore: Number(r.season_score),
        verifiedEventsCount: r.verified_events_count,
        verifiedMatchesCount: r.verified_matches_count,
        countedEventsCount: r.counted_events_count,
        formulaVersion: r.formula_version,
        computedAt: r.computed_at,
      })),
    };
  });

  app.get('/api/v1/learning', async (req) => {
    const query = (req.query ?? {}) as {
      gameId?: string;
      skillBand?: string;
      tag?: string;
      search?: string;
    };

    const params: unknown[] = [];
    const clauses: string[] = ['1=1'];

    if (query.gameId) {
      params.push(query.gameId);
      clauses.push(`lr.game_id = $${params.length}`);
    }
    if (query.skillBand) {
      params.push(query.skillBand);
      clauses.push(`lr.skill_band = $${params.length}`);
    }
    if (query.tag) {
      params.push(query.tag);
      clauses.push(`lr.tags::text ILIKE '%' || $${params.length} || '%'`);
    }
    if (query.search) {
      params.push(query.search.trim());
      clauses.push(`(lr.title ILIKE '%' || $${params.length} || '%' OR lr.summary ILIKE '%' || $${params.length} || '%')`);
    }

    const res = await db.query(
      `SELECT lr.*, g.title AS game_title, g.category AS game_category
       FROM learning_resources lr
       JOIN games g ON g.id = lr.game_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY lr.last_reviewed_at DESC, lr.title ASC`,
      params,
    );

    return { resources: res.rows };
  });

  app.get('/api/v1/notifications', async (req) => {
    const auth = requireAuth(req);
    const res = await db.query(
      `SELECT * FROM notifications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [auth.id],
    );
    const unreadCount = res.rows.filter((n) => (n as { read_at: string | null }).read_at === null).length;
    return { notifications: res.rows, unreadCount };
  });

  app.patch('/api/v1/notifications/:id/read', async (req) => {
    const auth = requireAuth(req);
    const { id } = req.params as { id: string };
    const res = await db.query(
      `UPDATE notifications
       SET read_at = COALESCE(read_at, NOW())
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [id, auth.id],
    );
    if (res.rows.length === 0) {
      throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
    }
    return { notification: res.rows[0] };
  });

  app.post('/api/v1/notifications/read-all', async (req) => {
    const auth = requireAuth(req);
    await db.query(
      'UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL',
      [auth.id],
    );
    return { ok: true };
  });

  app.post('/api/v1/reports', async (req, reply) => {
    const auth = requireAuth(req);
    const body = parseBody(CreateModerationReportSchema, req.body);

    const report = await db.transaction(async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO moderation_cases (
           id, reporter_user_id, target_type, target_id, category, reason, status
         ) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'open')
         RETURNING *`,
        [
          auth.id,
          body.targetType,
          body.targetId,
          body.category,
          body.reason.trim(),
        ],
      );
      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'moderation_case.reported',
        entityType: 'moderation_case',
        entityId: (inserted.rows[0] as { id: string }).id,
        reason: body.reason.trim(),
        metadata: { targetType: body.targetType, targetId: body.targetId, category: body.category },
      });
      return inserted.rows[0];
    });

    return reply.status(201).send({ report });
  });
}
