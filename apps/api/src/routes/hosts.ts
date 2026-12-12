import type { FastifyInstance } from 'fastify';
import {
  HOST_ESTABLISHED_THRESHOLDS,
  HOST_LEAGUE_FORMULA_VERSION,
  HOST_LEAGUE_WEIGHTS,
  HostApplicationSchema,
  SubmitHostFeedbackSchema,
} from '@khelsetu/shared';
import type { DbClient } from '../db/client.js';
import { requireAuth } from '../http/auth.js';
import { AppError, parseBody } from '../http/errors.js';
import { recordAuditLog } from '../services/audit.js';
import { recomputeHostLeagueSnapshot } from '../services/rankings-service.js';

export async function registerHostRoutes(app: FastifyInstance, db: DbClient): Promise<void> {
  app.post('/api/v1/hosts/apply', async (req, reply) => {
    const auth = requireAuth(req);
    const body = parseBody(HostApplicationSchema, req.body);

    const existingHost = await db.query(
      'SELECT id FROM host_profiles WHERE user_id = $1',
      [auth.id],
    );
    if (existingHost.rows.length > 0) {
      throw new AppError(409, 'ALREADY_HOST', 'You are already an approved tournament host');
    }

    const pendingApp = await db.query(
      "SELECT id FROM host_applications WHERE user_id = $1 AND status = 'pending'",
      [auth.id],
    );
    if (pendingApp.rows.length > 0) {
      throw new AppError(409, 'APPLICATION_PENDING', 'You already have a pending host application');
    }

    const application = await db.transaction(async (tx) => {
      const res = await tx.query(
        `INSERT INTO host_applications (
           id, user_id, organization_name, region_code, experience_summary,
           contact_channel, accepted_host_rules, status
         ) VALUES (
           gen_random_uuid(), $1, $2, $3, $4, $5, TRUE, 'pending'
         )
         RETURNING *`,
        [
          auth.id,
          body.organizationName.trim(),
          body.regionCode.toUpperCase(),
          body.experienceSummary.trim(),
          body.contactChannel.trim(),
        ],
      );
      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'host_application.submitted',
        entityType: 'host_application',
        entityId: (res.rows[0] as { id: string }).id,
      });
      return res.rows[0];
    });

    return reply.status(201).send({ application });
  });

  app.get('/api/v1/hosts/me', async (req) => {
    const auth = requireAuth(req);

    const [applications, hostProfile] = await Promise.all([
      db.query(
        'SELECT * FROM host_applications WHERE user_id = $1 ORDER BY created_at DESC',
        [auth.id],
      ),
      db.query('SELECT * FROM host_profiles WHERE user_id = $1', [auth.id]),
    ]);

    const profile = hostProfile.rows[0] as { id: string } | undefined;
    const events = profile
      ? (
          await db.query(
            `SELECT t.*, g.title AS game_title, gm.name AS mode_name,
                    (SELECT COUNT(*)::int FROM tournament_entries te WHERE te.tournament_id = t.id AND te.status IN ('registered', 'checked_in')) AS registered_count,
                    (SELECT COUNT(*)::int FROM tournament_entries te WHERE te.tournament_id = t.id AND te.status = 'checked_in') AS checked_in_count
             FROM tournaments t
             JOIN games g ON g.id = t.game_id
             JOIN game_modes gm ON gm.id = t.mode_id
             WHERE t.host_id = $1
             ORDER BY t.starts_at DESC`,
            [profile.id],
          )
        ).rows
      : [];

    const snapshots = profile
      ? (
          await db.query(
            `SELECT hrs.*, g.title AS game_title
             FROM host_rating_snapshots hrs
             JOIN games g ON g.id = hrs.game_id
             WHERE hrs.host_id = $1
             ORDER BY hrs.computed_at DESC`,
            [profile.id],
          )
        ).rows
      : [];

    return {
      hostProfile: profile ?? null,
      applications: applications.rows,
      events,
      leagueSnapshots: snapshots,
    };
  });

  app.get('/api/v1/hosts/league', async (req) => {
    const query = (req.query ?? {}) as {
      gameId?: string;
      region?: string;
      season?: string;
    };
    const region = (query.region || 'IN').toUpperCase();
    const season = query.season || '2026-S1';

    const params: unknown[] = [region, season];
    const clauses = ['hrs.region_code = $1', 'hrs.season = $2'];
    if (query.gameId) {
      params.push(query.gameId);
      clauses.push(`hrs.game_id = $${params.length}`);
    }

    const res = await db.query<{
      host_id: string;
      organization_name: string;
      game_id: string;
      game_title: string;
      region_code: string;
      season: string;
      rank_status: 'provisional' | 'established';
      composite_score: string;
      reliability_score: string;
      fair_operations_score: string;
      raw_satisfaction_score: string;
      smoothed_satisfaction_score: string;
      repeat_participation_score: string;
      policy_safety_score: string;
      completed_events_count: number;
      unique_checked_in_participants: number;
      valid_ratings_count: number;
      last_change_reason: string | null;
      formula_version: string;
      computed_at: string;
    }>(
      `SELECT hrs.*, hp.organization_name, g.title AS game_title
       FROM host_rating_snapshots hrs
       JOIN host_profiles hp ON hp.id = hrs.host_id
       JOIN games g ON g.id = hrs.game_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY
         CASE hrs.rank_status WHEN 'established' THEN 1 ELSE 2 END,
         hrs.composite_score DESC`,
      params,
    );

    let establishedRank = 0;
    const entries = res.rows.map((r) => ({
      rank: r.rank_status === 'established' ? ++establishedRank : null,
      hostId: r.host_id,
      organizationName: r.organization_name,
      gameId: r.game_id,
      gameTitle: r.game_title,
      regionCode: r.region_code,
      season: r.season,
      status: r.rank_status,
      compositeScore: Number(r.composite_score),
      components: {
        reliability: Number(r.reliability_score),
        fairOperations: Number(r.fair_operations_score),
        participantSatisfaction: Number(r.raw_satisfaction_score),
        participantSatisfactionSmoothed: Number(r.smoothed_satisfaction_score),
        repeatParticipation: Number(r.repeat_participation_score),
        policySafety: Number(r.policy_safety_score),
      },
      sampleSize: {
        completedEvents: r.completed_events_count,
        uniqueCheckedInParticipants: r.unique_checked_in_participants,
        validRatings: r.valid_ratings_count,
      },
      lastChangeReason: r.last_change_reason,
      formulaVersion: r.formula_version,
      computedAt: r.computed_at,
    }));

    return {
      regionCode: region,
      season,
      formulaVersion: HOST_LEAGUE_FORMULA_VERSION,
      weights: HOST_LEAGUE_WEIGHTS,
      establishedThresholds: HOST_ESTABLISHED_THRESHOLDS,
      disclaimer:
        'Host reputation is computed strictly from event reliability, fair operations, smoothed participant satisfaction, repeat participation, and policy safety. Followers, paid promotion, and sponsorship have zero impact.',
      entries,
    };
  });

  app.post('/api/v1/tournaments/:id/host-feedback', async (req, reply) => {
    const auth = requireAuth(req);
    const { id: tournamentId } = req.params as { id: string };
    const body = parseBody(SubmitHostFeedbackSchema, req.body);

    await db.transaction(async (tx) => {
      const tRes = await tx.query<{
        id: string;
        host_id: string;
        game_id: string;
        region_code: string;
        season: string;
        status: string;
      }>(
        'SELECT id, host_id, game_id, region_code, season, status FROM tournaments WHERE id = $1',
        [tournamentId],
      );
      const tournament = tRes.rows[0];
      if (!tournament) {
        throw new AppError(404, 'TOURNAMENT_NOT_FOUND', 'Tournament not found');
      }
      if (tournament.status !== 'completed') {
        throw new AppError(
          409,
          'EVENT_NOT_COMPLETED',
          'Host feedback can only be submitted after tournament completion',
        );
      }

      const eligibleRes = await tx.query(
        `SELECT 1 FROM entry_members em
         JOIN tournament_entries te ON te.id = em.entry_id
         WHERE em.tournament_id = $1
           AND em.user_id = $2
           AND te.status = 'checked_in'`,
        [tournamentId, auth.id],
      );
      if (eligibleRes.rows.length === 0) {
        throw new AppError(
          403,
          'INELIGIBLE_FOR_FEEDBACK',
          'Only checked-in participants of this tournament may rate the host',
        );
      }

      const dupRes = await tx.query(
        'SELECT id FROM host_feedback WHERE tournament_id = $1 AND reviewer_user_id = $2',
        [tournamentId, auth.id],
      );
      if (dupRes.rows.length > 0) {
        throw new AppError(
          409,
          'DUPLICATE_FEEDBACK',
          'You have already submitted feedback for this event',
        );
      }

      await tx.query(
        `INSERT INTO host_feedback (
           id, tournament_id, host_id, reviewer_user_id, rating,
           fairness_score, communication_score, comment, is_eligible
         ) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, TRUE)`,
        [
          tournamentId,
          tournament.host_id,
          auth.id,
          body.rating,
          body.fairnessScore,
          body.communicationScore,
          body.comment?.trim() ?? null,
        ],
      );

      await recomputeHostLeagueSnapshot(tx, {
        hostId: tournament.host_id,
        gameId: tournament.game_id,
        regionCode: tournament.region_code,
        season: tournament.season,
        reason: 'Updated from verified participant host feedback',
      });

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'host.feedback_submitted',
        entityType: 'tournament',
        entityId: tournamentId,
      });
    });

    return reply.status(201).send({ ok: true });
  });
}
