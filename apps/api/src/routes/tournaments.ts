import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  AppealDisputeSchema,
  CreateDisputeSchema,
  CreateTournamentSchema,
  RegisterTournamentSchema,
  ResolveDisputeSchema,
  SubmitMatchReportSchema,
  generateSingleEliminationBracket,
} from '@khelsetu/shared';
import type { TournamentState } from '@khelsetu/shared';
import { z } from 'zod';
import type { DbClient, DbExecutor } from '../db/client.js';
import { requireAuth, requireRole } from '../http/auth.js';
import { AppError, parseBody } from '../http/errors.js';
import { createNotification, notifyEntryMembers, recordAuditLog } from '../services/audit.js';
import {
  finalizeTournamentStandings,
  recomputeHostLeagueSnapshot,
} from '../services/rankings-service.js';

const UpdateTournamentSchema = z.object({
  title: z.string().min(5).max(100).optional(),
  rulesSummary: z.string().min(10).max(2000).optional(),
  startsAt: z.string().datetime().optional(),
  registrationDeadline: z.string().datetime().optional(),
  checkInOpensAt: z.string().datetime().optional(),
  checkInClosesAt: z.string().datetime().optional(),
  changeReason: z.string().min(5).max(300).optional(),
});

const TransitionSchema = z.object({
  nextStatus: z.enum([
    'published',
    'registration_open',
    'registration_closed',
    'check_in',
    'live',
    'results_pending',
    'completed',
    'cancelled',
    'abandoned',
  ]),
  reason: z.string().max(300).optional(),
});

const AssignRoomSchema = z.object({
  roomCode: z.string().min(2).max(60),
  scheduledAt: z.string().datetime().optional(),
});

const ALLOWED_TRANSITIONS: Record<TournamentState, TournamentState[]> = {
  draft: ['published', 'cancelled'],
  published: ['registration_open', 'cancelled'],
  registration_open: ['registration_closed', 'check_in', 'cancelled'],
  registration_closed: ['check_in', 'cancelled'],
  check_in: ['live', 'cancelled', 'abandoned'],
  live: ['results_pending', 'cancelled', 'abandoned'],
  results_pending: ['completed', 'abandoned'],
  completed: [],
  cancelled: [],
  abandoned: [],
};

async function advanceBracketWinner(
  tx: DbExecutor,
  match: {
    id: string;
    tournament_id: string;
    next_match_id: string | null;
    next_slot: 'a' | 'b' | null;
  },
  winnerEntryId: string,
): Promise<{ tournamentReadyForResults: boolean }> {
  if (!match.next_match_id || !match.next_slot) {
    // Final match decided!
    await tx.query(
      `UPDATE tournaments
       SET status = CASE WHEN status = 'live' THEN 'results_pending' ELSE status END,
           updated_at = NOW()
       WHERE id = $1`,
      [match.tournament_id],
    );
    return { tournamentReadyForResults: true };
  }

  const slotCol = match.next_slot === 'a' ? 'entry_a_id' : 'entry_b_id';
  await tx.query(
    `UPDATE bracket_matches
     SET ${slotCol} = $1
     WHERE id = $2`,
    [winnerEntryId, match.next_match_id],
  );

  const nextRes = await tx.query<{
    entry_a_id: string | null;
    entry_b_id: string | null;
    status: string;
  }>(
    'SELECT entry_a_id, entry_b_id, status FROM bracket_matches WHERE id = $1',
    [match.next_match_id],
  );
  const next = nextRes.rows[0];
  if (next && next.entry_a_id && next.entry_b_id && next.status === 'pending') {
    await tx.query("UPDATE bracket_matches SET status = 'ready' WHERE id = $1", [
      match.next_match_id,
    ]);
  }
  return { tournamentReadyForResults: false };
}

async function assertReporterAuthorized(
  tx: DbExecutor,
  params: {
    tournamentId: string;
    userId: string;
    entryAId: string | null;
    entryBId: string | null;
  },
): Promise<string> {
  const res = await tx.query<{
    entry_id: string;
    entrant_type: 'solo' | 'team';
    role: string;
  }>(
    `SELECT em.entry_id, te.entrant_type, em.role
     FROM entry_members em
     JOIN tournament_entries te ON te.id = em.entry_id
     WHERE em.tournament_id = $1
       AND em.user_id = $2
       AND te.id IN ($3, $4)
       AND te.status = 'checked_in'`,
    [params.tournamentId, params.userId, params.entryAId, params.entryBId],
  );
  const row = res.rows[0];
  if (!row) {
    throw new AppError(403, 'NOT_MATCH_PARTICIPANT', 'You are not a participant in this match');
  }
  if (row.entrant_type === 'team' && row.role !== 'captain' && row.role !== 'manager') {
    throw new AppError(
      403,
      'CAPTAIN_REQUIRED',
      'Only a team captain or manager can submit or dispute team match results',
    );
  }
  return row.entry_id;
}

export async function registerTournamentRoutes(app: FastifyInstance, db: DbClient): Promise<void> {
  app.get('/api/v1/tournaments', async (req) => {
    const query = (req.query ?? {}) as {
      gameId?: string;
      platform?: string;
      region?: string;
      status?: string;
      skillBand?: string;
      format?: string;
      search?: string;
    };
    const region = (query.region || req.authUser?.regionCode || 'IN').toUpperCase();

    const params: unknown[] = [region];
    const clauses = ['t.region_code = $1'];

    if (query.gameId) {
      params.push(query.gameId);
      clauses.push(`t.game_id = $${params.length}`);
    }
    if (query.platform) {
      params.push(query.platform);
      clauses.push(`g.platform = $${params.length}`);
    }
    if (query.status) {
      params.push(query.status);
      clauses.push(`t.status = $${params.length}`);
    } else {
      clauses.push("t.status <> 'draft'");
    }
    if (query.skillBand) {
      params.push(query.skillBand);
      clauses.push(`t.skill_band = $${params.length}`);
    }
    if (query.format) {
      params.push(query.format);
      clauses.push(`t.format = $${params.length}`);
    }
    if (query.search) {
      params.push(query.search.trim());
      clauses.push(`(t.title ILIKE '%' || $${params.length} || '%' OR g.title ILIKE '%' || $${params.length} || '%')`);
    }

    const res = await db.query(
      `SELECT t.id, t.title, t.game_id, g.title AS game_title,
              COALESCE(gpr.availability_state, 'Unavailable') AS game_availability_state,
              t.mode_id, gm.name AS mode_name, g.platform, t.region_code, t.season,
              t.format, t.bracket_format, t.status, t.skill_band, t.capacity,
              t.starts_at, t.registration_deadline, t.check_in_opens_at, t.check_in_closes_at,
              t.timezone, t.host_id, hp.organization_name AS host_name, hp.rank_status AS host_rank_status,
              COALESCE(hrs.composite_score::float, 60) AS host_reputation_score,
              COALESCE(pc.status, 'none') AS prize_status,
              pc.total_value_inr_label AS prize_summary,
              t.rules_summary, t.is_demo_data, t.updated_at,
              (SELECT COUNT(*)::int FROM tournament_entries te WHERE te.tournament_id = t.id AND te.status IN ('registered', 'checked_in')) AS registered_count,
              (SELECT COUNT(*)::int FROM tournament_entries te WHERE te.tournament_id = t.id AND te.status = 'checked_in') AS checked_in_count
       FROM tournaments t
       JOIN games g ON g.id = t.game_id
       JOIN game_modes gm ON gm.id = t.mode_id
       JOIN host_profiles hp ON hp.id = t.host_id
       LEFT JOIN game_policy_reviews gpr
         ON gpr.game_id = t.game_id AND gpr.region_code = t.region_code AND gpr.is_active = TRUE
       LEFT JOIN host_rating_snapshots hrs
         ON hrs.host_id = t.host_id AND hrs.game_id = t.game_id AND hrs.region_code = t.region_code AND hrs.season = t.season
       LEFT JOIN prize_commitments pc ON pc.tournament_id = t.id
       WHERE ${clauses.join(' AND ')}
       ORDER BY
         CASE t.status
           WHEN 'live' THEN 1
           WHEN 'check_in' THEN 2
           WHEN 'registration_open' THEN 3
           WHEN 'published' THEN 4
           WHEN 'results_pending' THEN 5
           WHEN 'completed' THEN 6
           ELSE 7
         END,
         t.starts_at ASC
       LIMIT 50`,
      params,
    );

    return {
      regionCode: region,
      tournaments: res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        title: r.title,
        gameId: r.game_id,
        gameTitle: r.game_title,
        gameAvailabilityState: r.game_availability_state,
        modeId: r.mode_id,
        modeName: r.mode_name,
        platform: r.platform,
        regionCode: r.region_code,
        season: r.season,
        format: r.format,
        bracketFormat: r.bracket_format,
        status: r.status,
        skillBand: r.skill_band,
        capacity: r.capacity,
        registeredCount: r.registered_count,
        checkedInCount: r.checked_in_count,
        startsAt: r.starts_at,
        registrationDeadline: r.registration_deadline,
        checkInOpensAt: r.check_in_opens_at,
        checkInClosesAt: r.check_in_closes_at,
        timezone: r.timezone,
        hostId: r.host_id,
        hostName: r.host_name,
        hostRankStatus: r.host_rank_status,
        hostReputationScore: r.host_reputation_score,
        prizeStatus: r.prize_status,
        prizeSummary: r.prize_summary,
        rulesSummary: r.rules_summary,
        isDemoData: r.is_demo_data,
        updatedAt: r.updated_at,
      })),
    };
  });

  app.get('/api/v1/tournaments/:id', async (req) => {
    const { id } = req.params as { id: string };
    const viewer = req.authUser;

    const tRes = await db.query(
      `SELECT t.*, g.title AS game_title, g.platform,
              COALESCE(gpr.availability_state, 'Unavailable') AS game_availability_state,
              gpr.expiry_date AS policy_expiry_date,
              gpr.required_disclaimer, gpr.prize_sponsor_limits,
              gm.name AS mode_name, gm.team_size, gm.max_substitutes,
              hp.user_id AS host_user_id, hp.organization_name AS host_name, hp.rank_status AS host_rank_status,
              hrs.composite_score::float AS host_composite_score,
              hrs.completed_events_count AS host_completed_events,
              hrs.unique_checked_in_participants AS host_unique_participants,
              gcv.match_format, gcv.maps_or_settings, gcv.scoring_rules, gcv.tie_breaks,
              gcv.no_show_policy, gcv.result_method, gcv.evidence_rules, gcv.dispute_deadline_minutes
       FROM tournaments t
       JOIN games g ON g.id = t.game_id
       JOIN game_modes gm ON gm.id = t.mode_id
       JOIN host_profiles hp ON hp.id = t.host_id
       JOIN game_config_versions gcv ON gcv.id = t.game_config_version_id
       LEFT JOIN game_policy_reviews gpr
         ON gpr.game_id = t.game_id AND gpr.region_code = t.region_code AND gpr.is_active = TRUE
       LEFT JOIN host_rating_snapshots hrs
         ON hrs.host_id = t.host_id AND hrs.game_id = t.game_id AND hrs.region_code = t.region_code AND hrs.season = t.season
       WHERE t.id = $1`,
      [id],
    );
    const tournament = tRes.rows[0] as Record<string, unknown> | undefined;
    if (!tournament) {
      throw new AppError(404, 'TOURNAMENT_NOT_FOUND', 'Tournament not found');
    }

    const [entriesRes, matchesRes, prizeRes, reportsRes, disputesRes] = await Promise.all([
      db.query(
        `SELECT te.id, te.entrant_type, te.user_id, te.team_id, te.display_name, te.seed,
                te.status, te.checked_in_at, te.registered_at
         FROM tournament_entries te
         WHERE te.tournament_id = $1 AND te.status <> 'withdrawn'
         ORDER BY te.seed ASC NULLS LAST, te.registered_at ASC`,
        [id],
      ),
      db.query(
        `SELECT bm.*,
                ea.display_name AS entry_a_name,
                eb.display_name AS entry_b_name
         FROM bracket_matches bm
         LEFT JOIN tournament_entries ea ON ea.id = bm.entry_a_id
         LEFT JOIN tournament_entries eb ON eb.id = bm.entry_b_id
         WHERE bm.tournament_id = $1
         ORDER BY bm.round_number ASC, bm.match_number ASC`,
        [id],
      ),
      db.query('SELECT * FROM prize_commitments WHERE tournament_id = $1', [id]),
      db.query(
        `SELECT mr.id, mr.match_id, mr.entry_id, mr.reported_winner_entry_id,
                mr.score_summary, mr.evidence_asset_ids, mr.notes, mr.created_at
         FROM match_reports mr
         WHERE mr.tournament_id = $1`,
        [id],
      ),
      db.query(
        `SELECT d.*, dd.winner_entry_id AS resolved_winner_entry_id,
                dd.rule_applied, dd.decision_reason, dd.evidence_reference,
                dd.appeal_deadline, dd.decided_at
         FROM disputes d
         LEFT JOIN dispute_decisions dd ON dd.dispute_id = d.id
         WHERE d.tournament_id = $1
         ORDER BY d.created_at DESC`,
        [id],
      ),
    ]);

    let myEntry: Record<string, unknown> | null = null;
    if (viewer) {
      const myEntryRes = await db.query(
        `SELECT te.*, em.role AS my_entry_role, em.checked_in AS my_member_checked_in
         FROM entry_members em
         JOIN tournament_entries te ON te.id = em.entry_id
         WHERE em.tournament_id = $1 AND em.user_id = $2`,
        [id, viewer.id],
      );
      myEntry = (myEntryRes.rows[0] as Record<string, unknown>) ?? null;
    }

    const canJoinGame =
      tournament.game_availability_state === 'Available' &&
      (!tournament.policy_expiry_date ||
        new Date(String(tournament.policy_expiry_date)).getTime() > Date.now());

    return {
      tournament: {
        ...tournament,
        canJoinGame,
      },
      prizeCommitment: prizeRes.rows[0] ?? null,
      entries: entriesRes.rows,
      matches: matchesRes.rows,
      matchReports: reportsRes.rows,
      disputes: disputesRes.rows,
      myEntry,
    };
  });

  app.post('/api/v1/tournaments', async (req, reply) => {
    const auth = requireRole(req, 'host', 'admin');
    const body = parseBody(CreateTournamentSchema, req.body);
    const region = body.regionCode.toUpperCase();

    const created = await db.transaction(async (tx) => {
      const hostRes = await tx.query<{ id: string }>(
        'SELECT id FROM host_profiles WHERE user_id = $1 AND suspension_reason IS NULL',
        [auth.id],
      );
      const host = hostRes.rows[0];
      if (!host) {
        throw new AppError(
          403,
          'HOST_PROFILE_REQUIRED',
          'Approved host profile is required to create tournaments',
        );
      }

      const policyRes = await tx.query<{
        availability_state: string;
        expiry_date: string | null;
      }>(
        `SELECT availability_state, expiry_date
         FROM game_policy_reviews
         WHERE game_id = $1 AND region_code = $2 AND is_active = TRUE`,
        [body.gameId, region],
      );
      const policy = policyRes.rows[0];
      const policyActive =
        policy?.availability_state === 'Available' &&
        (!policy.expiry_date || new Date(policy.expiry_date).getTime() > Date.now());

      if (!policyActive) {
        throw new AppError(
          403,
          'GAME_NOT_APPROVED_FOR_HOSTING',
          `This game is "${policy?.availability_state ?? 'Unavailable'}" in region ${region}. Only Available approved games can host tournaments.`,
        );
      }

      const cfgRes = await tx.query<{
        id: string;
        format: 'solo' | 'team';
        permitted_formats: string[];
      }>(
        `SELECT id, format, permitted_formats
         FROM game_config_versions
         WHERE id = $1 AND game_id = $2 AND mode_id = $3 AND region_code = $4`,
        [body.gameConfigVersionId, body.gameId, body.modeId, region],
      );
      const cfg = cfgRes.rows[0];
      if (!cfg) {
        throw new AppError(400, 'INVALID_GAME_CONFIG', 'Invalid game configuration version for mode/region');
      }

      const tournamentId = crypto.randomUUID();
      const inserted = await tx.query(
        `INSERT INTO tournaments (
           id, title, game_id, mode_id, game_config_version_id, host_id,
           region_code, season, format, bracket_format, status, skill_band, capacity,
           starts_at, registration_deadline, check_in_opens_at, check_in_closes_at,
           timezone, rules_summary, is_demo_data
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, 'single_elimination', 'draft', $10, $11,
           $12, $13, $14, $15,
           'Asia/Kolkata', $16, FALSE
         )
         RETURNING *`,
        [
          tournamentId,
          body.title.trim(),
          body.gameId,
          body.modeId,
          body.gameConfigVersionId,
          host.id,
          region,
          body.season,
          cfg.format,
          body.skillBand,
          body.capacity,
          body.startsAt,
          body.registrationDeadline,
          body.checkInOpensAt,
          body.checkInClosesAt,
          body.rulesSummary.trim(),
        ],
      );

      if (body.prizeCommitment) {
        await tx.query(
          `INSERT INTO prize_commitments (
             id, tournament_id, prize_source, total_value_inr_label, eligibility_terms,
             team_split_terms, terms_note, status, updated_by_user_id
           ) VALUES (
             gen_random_uuid(), $1, $2, $3, $4, $5, $6, 'planned', $7
           )`,
          [
            tournamentId,
            body.prizeCommitment.prizeSource,
            body.prizeCommitment.totalValueInrLabel,
            body.prizeCommitment.eligibilityTerms,
            body.prizeCommitment.teamSplitTerms,
            body.prizeCommitment.termsUrlOrNote ?? 'MVP non-custodial commitment display only.',
            auth.id,
          ],
        );
      }

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'tournament.created',
        entityType: 'tournament',
        entityId: tournamentId,
        metadata: { gameId: body.gameId, region, format: cfg.format },
      });

      return inserted.rows[0];
    });

    return reply.status(201).send({ tournament: created });
  });

  app.post('/api/v1/tournaments/:id/publish', async (req) => {
    const auth = requireRole(req, 'host', 'admin');
    const { id } = req.params as { id: string };

    const updated = await db.transaction(async (tx) => {
      const res = await tx.query<{
        id: string;
        status: TournamentState;
        host_user_id: string;
        game_id: string;
        region_code: string;
      }>(
        `SELECT t.id, t.status, hp.user_id AS host_user_id, t.game_id, t.region_code
         FROM tournaments t
         JOIN host_profiles hp ON hp.id = t.host_id
         WHERE t.id = $1
         FOR UPDATE OF t`,
        [id],
      );
      const t = res.rows[0];
      if (!t) {
        throw new AppError(404, 'TOURNAMENT_NOT_FOUND', 'Tournament not found');
      }
      if (t.host_user_id !== auth.id && auth.role !== 'admin') {
        throw new AppError(403, 'FORBIDDEN', 'Only the event host or admin can publish this tournament');
      }
      if (t.status !== 'draft') {
        throw new AppError(409, 'INVALID_STATE', 'Only draft tournaments can be published');
      }

      const policyRes = await tx.query<{ availability_state: string }>(
        `SELECT availability_state FROM game_policy_reviews
         WHERE game_id = $1 AND region_code = $2 AND is_active = TRUE`,
        [t.game_id, t.region_code],
      );
      if (policyRes.rows[0]?.availability_state !== 'Available') {
        throw new AppError(403, 'GAME_NOT_APPROVED', 'Game policy review is not Available for this region');
      }

      const upd = await tx.query(
        `UPDATE tournaments
         SET status = 'registration_open',
             rules_locked_at = NOW(),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [id],
      );

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'tournament.published',
        entityType: 'tournament',
        entityId: id,
      });

      return upd.rows[0];
    });

    return { tournament: updated };
  });

  app.patch('/api/v1/tournaments/:id', async (req) => {
    const auth = requireRole(req, 'host', 'admin');
    const { id } = req.params as { id: string };
    const body = parseBody(UpdateTournamentSchema, req.body);

    const updated = await db.transaction(async (tx) => {
      const res = await tx.query<{
        id: string;
        title: string;
        status: TournamentState;
        rules_locked_at: string | null;
        rules_summary: string;
        starts_at: string;
        registration_deadline: string;
        check_in_opens_at: string;
        check_in_closes_at: string;
        rule_revision: number;
        host_user_id: string;
      }>(
        `SELECT t.*, hp.user_id AS host_user_id
         FROM tournaments t
         JOIN host_profiles hp ON hp.id = t.host_id
         WHERE t.id = $1
         FOR UPDATE OF t`,
        [id],
      );
      const t = res.rows[0];
      if (!t) {
        throw new AppError(404, 'TOURNAMENT_NOT_FOUND', 'Tournament not found');
      }
      if (t.host_user_id !== auth.id && auth.role !== 'admin') {
        throw new AppError(403, 'FORBIDDEN', 'Only the event host or admin can modify this tournament');
      }
      if (['completed', 'cancelled', 'abandoned'].includes(t.status)) {
        throw new AppError(409, 'EVENT_CLOSED', 'Closed tournaments cannot be edited');
      }

      const isLocked = t.rules_locked_at !== null;
      const isMaterialChange =
        Boolean(body.rulesSummary && body.rulesSummary !== t.rules_summary) ||
        Boolean(body.startsAt && body.startsAt !== t.starts_at) ||
        Boolean(body.registrationDeadline) ||
        Boolean(body.checkInOpensAt) ||
        Boolean(body.checkInClosesAt);

      if (isLocked && isMaterialChange && !body.changeReason) {
        throw new AppError(
          400,
          'CHANGE_REASON_REQUIRED',
          'Published rules or schedules cannot be changed silently; provide a changeReason so participants can be notified.',
        );
      }

      const nextRevision = isLocked && isMaterialChange ? t.rule_revision + 1 : t.rule_revision;
      const upd = await tx.query(
        `UPDATE tournaments
         SET title = $1,
             rules_summary = $2,
             starts_at = $3,
             registration_deadline = $4,
             check_in_opens_at = $5,
             check_in_closes_at = $6,
             rule_revision = $7,
             updated_at = NOW()
         WHERE id = $8
         RETURNING *`,
        [
          body.title?.trim() ?? t.title,
          body.rulesSummary?.trim() ?? t.rules_summary,
          body.startsAt ?? t.starts_at,
          body.registrationDeadline ?? t.registration_deadline,
          body.checkInOpensAt ?? t.check_in_opens_at,
          body.checkInClosesAt ?? t.check_in_closes_at,
          nextRevision,
          id,
        ],
      );

      if (isLocked && isMaterialChange) {
        const members = await tx.query<{ user_id: string }>(
          'SELECT DISTINCT user_id FROM entry_members WHERE tournament_id = $1',
          [id],
        );
        for (const m of members.rows) {
          await createNotification(tx, {
            userId: m.user_id,
            category: 'event_change',
            isEssential: true,
            title: `Rule/Schedule Update: ${t.title}`,
            body: `Revision #${nextRevision}: ${body.changeReason}`,
            deepLink: `/tournament/${id}`,
          });
        }
      }

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'tournament.updated',
        entityType: 'tournament',
        entityId: id,
        reason: body.changeReason ?? null,
        metadata: { revision: nextRevision, isMaterialChange },
      });

      return upd.rows[0];
    });

    return { tournament: updated };
  });

  app.post('/api/v1/tournaments/:id/transition', async (req) => {
    const auth = requireRole(req, 'host', 'admin');
    const { id } = req.params as { id: string };
    const body = parseBody(TransitionSchema, req.body);

    const result = await db.transaction(async (tx) => {
      const res = await tx.query<{
        id: string;
        title: string;
        status: TournamentState;
        host_id: string;
        host_user_id: string;
        game_id: string;
        region_code: string;
        season: string;
      }>(
        `SELECT t.id, t.title, t.status, t.host_id, hp.user_id AS host_user_id,
                t.game_id, t.region_code, t.season
         FROM tournaments t
         JOIN host_profiles hp ON hp.id = t.host_id
         WHERE t.id = $1
         FOR UPDATE OF t`,
        [id],
      );
      const t = res.rows[0];
      if (!t) {
        throw new AppError(404, 'TOURNAMENT_NOT_FOUND', 'Tournament not found');
      }
      if (t.host_user_id !== auth.id && auth.role !== 'admin') {
        throw new AppError(403, 'FORBIDDEN', 'Only the event host or admin can transition this tournament');
      }

      const allowed = ALLOWED_TRANSITIONS[t.status] ?? [];
      if (!allowed.includes(body.nextStatus)) {
        throw new AppError(
          409,
          'INVALID_STATE_TRANSITION',
          `Cannot transition tournament from ${t.status} to ${body.nextStatus}`,
        );
      }

      if (body.nextStatus === 'completed') {
        await finalizeTournamentStandings(tx, id);
      }

      let generatedMatchCount = 0;
      if (body.nextStatus === 'live') {
        // Mark registered entrants who missed check-in as no_show
        await tx.query(
          `UPDATE tournament_entries
           SET status = 'no_show'
           WHERE tournament_id = $1 AND status = 'registered'`,
          [id],
        );

        const checkedInRes = await tx.query<{
          id: string;
          display_name: string;
          seed: number | null;
          registered_at: string;
        }>(
          `SELECT id, display_name, seed, registered_at
           FROM tournament_entries
           WHERE tournament_id = $1 AND status = 'checked_in'
           ORDER BY seed ASC NULLS LAST, registered_at ASC`,
          [id],
        );

        if (checkedInRes.rows.length < 2) {
          throw new AppError(
            409,
            'INSUFFICIENT_CHECKED_IN_ENTRANTS',
            'At least 2 checked-in entrants are required to generate the bracket and start the tournament',
          );
        }

        const bracket = generateSingleEliminationBracket(
          checkedInRes.rows.map((e, idx) => ({
            entryId: e.id,
            displayName: e.display_name,
            seed: e.seed ?? idx + 1,
            registeredAt: e.registered_at,
          })),
        );

        const tempToUuid = new Map<string, string>();
        for (const m of bracket.matches) {
          tempToUuid.set(m.tempId, crypto.randomUUID());
        }

        // Insert from final round down to round 1 so next_match_id FK always exists!
        const matchesDesc = [...bracket.matches].sort((a, b) => b.roundNumber - a.roundNumber);
        for (const m of matchesDesc) {
          const matchUuid = tempToUuid.get(m.tempId)!;
          const nextUuid = m.nextMatchTempId ? tempToUuid.get(m.nextMatchTempId)! : null;
          await tx.query(
            `INSERT INTO bracket_matches (
               id, tournament_id, round_number, match_number,
               entry_a_id, entry_b_id, winner_entry_id, status,
               next_match_id, next_slot
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              matchUuid,
              id,
              m.roundNumber,
              m.matchNumber,
              m.entryAId,
              m.entryBId,
              m.winnerEntryId,
              m.status,
              nextUuid,
              m.nextSlot,
            ],
          );
        }
        generatedMatchCount = bracket.matches.length;

        const members = await tx.query<{ user_id: string }>(
          `SELECT DISTINCT em.user_id
           FROM entry_members em
           JOIN tournament_entries te ON te.id = em.entry_id
           WHERE em.tournament_id = $1 AND te.status = 'checked_in'`,
          [id],
        );
        for (const mem of members.rows) {
          await createNotification(tx, {
            userId: mem.user_id,
            category: 'match',
            isEssential: true,
            title: `${t.title} is LIVE!`,
            body: 'Bracket seeded. Check your Round 1 match room and schedule.',
            deepLink: `/tournament/${id}`,
          });
        }
      }

      const upd = await tx.query(
        `UPDATE tournaments
         SET status = $1,
             rules_locked_at = COALESCE(rules_locked_at, CASE WHEN $1 <> 'draft' THEN NOW() ELSE NULL END),
             updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [body.nextStatus, id],
      );

      if (body.nextStatus === 'check_in') {
        const members = await tx.query<{ user_id: string }>(
          'SELECT DISTINCT user_id FROM entry_members WHERE tournament_id = $1',
          [id],
        );
        for (const mem of members.rows) {
          await createNotification(tx, {
            userId: mem.user_id,
            category: 'check_in',
            isEssential: true,
            title: `Check-in Open: ${t.title}`,
            body: 'Confirm your check-in before check-in closes to keep your bracket slot.',
            deepLink: `/tournament/${id}`,
          });
        }
      }

      if (['completed', 'cancelled', 'abandoned'].includes(body.nextStatus)) {
        if (body.nextStatus === 'cancelled' || body.nextStatus === 'abandoned') {
          await tx.query(
            `UPDATE prize_commitments
             SET status = 'failed',
                 updated_by_user_id = $1,
                 updated_at = NOW()
             WHERE tournament_id = $2
               AND status IN ('planned', 'secured', 'eligible')`,
            [auth.id, id],
          );
        }
        await recomputeHostLeagueSnapshot(tx, {
          hostId: t.host_id,
          gameId: t.game_id,
          regionCode: t.region_code,
          season: t.season,
          reason: `Tournament "${t.title}" transitioned to ${body.nextStatus}`,
        });
      }

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: `tournament.transitioned.${body.nextStatus}`,
        entityType: 'tournament',
        entityId: id,
        reason: body.reason ?? null,
        metadata: { previousStatus: t.status, nextStatus: body.nextStatus, generatedMatchCount },
      });

      return { tournament: upd.rows[0], generatedMatchCount };
    });

    return result;
  });

  app.post('/api/v1/tournaments/:id/register', async (req, reply) => {
    const auth = requireAuth(req);
    const { id: tournamentId } = req.params as { id: string };
    const body = parseBody(RegisterTournamentSchema, req.body ?? {});

    const entry = await db.transaction(async (tx) => {
      // Lock tournament row to serialize concurrent capacity checks cleanly
      const tRes = await tx.query<{
        id: string;
        title: string;
        game_id: string;
        mode_id: string;
        region_code: string;
        format: 'solo' | 'team';
        status: TournamentState;
        capacity: number;
        registration_deadline: string;
        team_size: number;
        max_substitutes: number;
      }>(
        `SELECT t.id, t.title, t.game_id, t.mode_id, t.region_code, t.format,
                t.status, t.capacity, t.registration_deadline,
                gm.team_size, gm.max_substitutes
         FROM tournaments t
         JOIN game_modes gm ON gm.id = t.mode_id
         WHERE t.id = $1
         FOR UPDATE OF t`,
        [tournamentId],
      );

      const t = tRes.rows[0];
      if (!t) {
        throw new AppError(404, 'TOURNAMENT_NOT_FOUND', 'Tournament not found');
      }
      if (t.status !== 'registration_open') {
        throw new AppError(
          409,
          'REGISTRATION_CLOSED',
          `Registration is not open (current status: ${t.status})`,
        );
      }
      if (new Date(t.registration_deadline).getTime() < Date.now()) {
        throw new AppError(409, 'DEADLINE_PASSED', 'Registration deadline has passed');
      }

      const policyRes = await tx.query<{
        availability_state: string;
        expiry_date: string | null;
      }>(
        `SELECT availability_state, expiry_date
         FROM game_policy_reviews
         WHERE game_id = $1 AND region_code = $2 AND is_active = TRUE`,
        [t.game_id, t.region_code],
      );
      const policy = policyRes.rows[0];
      const gameApproved =
        policy?.availability_state === 'Available' &&
        (!policy.expiry_date || new Date(policy.expiry_date).getTime() > Date.now());
      if (!gameApproved) {
        throw new AppError(
          403,
          'GAME_NOT_APPROVED_FOR_REGION',
          'Tournament registration is blocked because this game is not approved for your region.',
        );
      }

      const countRes = await tx.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM tournament_entries
         WHERE tournament_id = $1 AND status IN ('registered', 'checked_in')`,
        [tournamentId],
      );
      const currentCount = Number(countRes.rows[0]?.cnt ?? 0);
      if (currentCount >= t.capacity) {
        throw new AppError(409, 'TOURNAMENT_FULL', 'Tournament registration capacity is full');
      }

      const entryId = crypto.randomUUID();
      const nextSeed = currentCount + 1;

      if (t.format === 'solo') {
        const dup = await tx.query(
          `SELECT id FROM entry_members WHERE tournament_id = $1 AND user_id = $2`,
          [tournamentId, auth.id],
        );
        if (dup.rows.length > 0) {
          throw new AppError(409, 'DUPLICATE_REGISTRATION', 'You are already registered in this tournament');
        }

        const profRes = await tx.query<{ display_name: string }>(
          'SELECT display_name FROM player_profiles WHERE user_id = $1',
          [auth.id],
        );
        const displayName = profRes.rows[0]?.display_name ?? auth.email;

        const inserted = await tx.query(
          `INSERT INTO tournament_entries (
             id, tournament_id, entrant_type, user_id, display_name, seed, status
           ) VALUES ($1, $2, 'solo', $3, $4, $5, 'registered')
           RETURNING *`,
          [entryId, tournamentId, auth.id, displayName, nextSeed],
        );

        await tx.query(
          `INSERT INTO entry_members (id, tournament_id, entry_id, user_id, role)
           VALUES (gen_random_uuid(), $1, $2, $3, 'solo')`,
          [tournamentId, entryId, auth.id],
        );

        await createNotification(tx, {
          userId: auth.id,
          category: 'registration',
          isEssential: true,
          title: `Registered: ${t.title}`,
          body: `You are registered (Seed #${nextSeed}). Remember to check in during the check-in window.`,
          deepLink: `/tournament/${tournamentId}`,
        });

        await recordAuditLog(tx, {
          actorUserId: auth.id,
          actorRole: auth.role,
          action: 'tournament.registered_solo',
          entityType: 'tournament',
          entityId: tournamentId,
          metadata: { entryId, seed: nextSeed },
        });

        return inserted.rows[0];
      }

      // Team tournament registration
      if (!body.teamId) {
        throw new AppError(400, 'TEAM_REQUIRED', 'This is a team tournament; select a teamId');
      }

      const teamRes = await tx.query<{
        id: string;
        name: string;
        game_id: string;
        mode_id: string;
        region_code: string;
      }>('SELECT id, name, game_id, mode_id, region_code FROM teams WHERE id = $1', [
        body.teamId,
      ]);
      const team = teamRes.rows[0];
      if (!team) {
        throw new AppError(404, 'TEAM_NOT_FOUND', 'Team not found');
      }
      if (team.game_id !== t.game_id || team.mode_id !== t.mode_id || team.region_code !== t.region_code) {
        throw new AppError(
          400,
          'TEAM_MISMATCH',
          'Team must match the tournament game, mode, and region',
        );
      }

      const actorMemberRes = await tx.query<{ role: string }>(
        `SELECT role FROM team_memberships
         WHERE team_id = $1 AND user_id = $2 AND status = 'active'`,
        [team.id, auth.id],
      );
      const actorRole = actorMemberRes.rows[0]?.role;
      if (actorRole !== 'captain' && actorRole !== 'manager') {
        throw new AppError(
          403,
          'CAPTAIN_REQUIRED',
          'Only a team captain or manager can register the team',
        );
      }

      const activeMembersRes = await tx.query<{ user_id: string; role: string }>(
        `SELECT user_id, role FROM team_memberships
         WHERE team_id = $1 AND status = 'active'`,
        [team.id],
      );
      const activeByUser = new Map(activeMembersRes.rows.map((m) => [m.user_id, m.role]));
      const rosterIds =
        body.rosterUserIds && body.rosterUserIds.length > 0
          ? [...new Set(body.rosterUserIds)]
          : activeMembersRes.rows
              .filter((m) => m.role !== 'manager')
              .map((m) => m.user_id);

      for (const uid of rosterIds) {
        if (!activeByUser.has(uid)) {
          throw new AppError(400, 'INVALID_ROSTER_MEMBER', `User ${uid} is not an active member of this team`);
        }
      }

      const maxAllowed = t.team_size + t.max_substitutes;
      if (rosterIds.length < t.team_size || rosterIds.length > maxAllowed) {
        throw new AppError(
          400,
          'INVALID_ROSTER_SIZE',
          `Roster size must be between ${t.team_size} and ${maxAllowed} players (got ${rosterIds.length})`,
        );
      }

      const dupTeam = await tx.query(
        `SELECT id FROM tournament_entries
         WHERE tournament_id = $1 AND team_id = $2 AND status <> 'withdrawn'`,
        [tournamentId, team.id],
      );
      if (dupTeam.rows.length > 0) {
        throw new AppError(409, 'DUPLICATE_TEAM_REGISTRATION', 'This team is already registered');
      }

      const dupMember = await tx.query<{ user_id: string }>(
        `SELECT user_id FROM entry_members
         WHERE tournament_id = $1 AND user_id = ANY($2::uuid[])`,
        [tournamentId, rosterIds],
      );
      if (dupMember.rows.length > 0) {
        throw new AppError(
          409,
          'MEMBER_ALREADY_ENTERED',
          'One or more roster members are already registered with another entry in this tournament',
        );
      }

      const inserted = await tx.query(
        `INSERT INTO tournament_entries (
           id, tournament_id, entrant_type, team_id, display_name, seed, status
         ) VALUES ($1, $2, 'team', $3, $4, $5, 'registered')
         RETURNING *`,
        [entryId, tournamentId, team.id, team.name, nextSeed],
      );

      for (const uid of rosterIds) {
        const teamRole = activeByUser.get(uid) ?? 'starter';
        const entryRole = teamRole === 'captain' ? 'captain' : teamRole === 'substitute' ? 'substitute' : 'starter';
        await tx.query(
          `INSERT INTO entry_members (id, tournament_id, entry_id, user_id, role)
           VALUES (gen_random_uuid(), $1, $2, $3, $4)`,
          [tournamentId, entryId, uid, entryRole],
        );
        await createNotification(tx, {
          userId: uid,
          category: 'registration',
          isEssential: true,
          title: `Team Registered: ${t.title}`,
          body: `${team.name} entered ${t.title} (Seed #${nextSeed}).`,
          deepLink: `/tournament/${tournamentId}`,
        });
      }

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'tournament.registered_team',
        entityType: 'tournament',
        entityId: tournamentId,
        metadata: { entryId, teamId: team.id, rosterSize: rosterIds.length },
      });

      return inserted.rows[0];
    });

    return reply.status(201).send({ entry });
  });

  app.post('/api/v1/tournaments/:id/check-in', async (req) => {
    const auth = requireAuth(req);
    const { id: tournamentId } = req.params as { id: string };

    const entry = await db.transaction(async (tx) => {
      const tRes = await tx.query<{
        id: string;
        title: string;
        status: TournamentState;
        check_in_opens_at: string;
        check_in_closes_at: string;
      }>(
        'SELECT id, title, status, check_in_opens_at, check_in_closes_at FROM tournaments WHERE id = $1 FOR UPDATE',
        [tournamentId],
      );
      const t = tRes.rows[0];
      if (!t) {
        throw new AppError(404, 'TOURNAMENT_NOT_FOUND', 'Tournament not found');
      }

      const now = Date.now();
      const withinWindow =
        now >= new Date(t.check_in_opens_at).getTime() &&
        now <= new Date(t.check_in_closes_at).getTime();

      if (t.status !== 'check_in' && !(withinWindow && ['registration_open', 'registration_closed'].includes(t.status))) {
        throw new AppError(
          409,
          'CHECK_IN_CLOSED',
          `Check-in is not currently open (status: ${t.status})`,
        );
      }

      const memberRes = await tx.query<{
        entry_id: string;
        entrant_type: 'solo' | 'team';
        role: string;
        entry_status: string;
      }>(
        `SELECT em.entry_id, te.entrant_type, em.role, te.status AS entry_status
         FROM entry_members em
         JOIN tournament_entries te ON te.id = em.entry_id
         WHERE em.tournament_id = $1 AND em.user_id = $2`,
        [tournamentId, auth.id],
      );
      const member = memberRes.rows[0];
      if (!member) {
        throw new AppError(404, 'NOT_REGISTERED', 'You do not have an entry in this tournament');
      }
      if (member.entrant_type === 'team' && member.role !== 'captain' && member.role !== 'manager') {
        throw new AppError(403, 'CAPTAIN_REQUIRED', 'Team captain or manager checks in the team');
      }
      if (member.entry_status === 'checked_in') {
        throw new AppError(409, 'ALREADY_CHECKED_IN', 'Entry is already checked in');
      }

      const upd = await tx.query(
        `UPDATE tournament_entries
         SET status = 'checked_in', checked_in_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [member.entry_id],
      );
      await tx.query(
        'UPDATE entry_members SET checked_in = TRUE WHERE entry_id = $1',
        [member.entry_id],
      );

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'tournament.checked_in',
        entityType: 'tournament',
        entityId: tournamentId,
        metadata: { entryId: member.entry_id },
      });

      return upd.rows[0];
    });

    return { entry };
  });

  app.get('/api/v1/tournaments/:id/bracket', async (req) => {
    const { id } = req.params as { id: string };
    const matches = await db.query(
      `SELECT bm.*, ea.display_name AS entry_a_name, eb.display_name AS entry_b_name
       FROM bracket_matches bm
       LEFT JOIN tournament_entries ea ON ea.id = bm.entry_a_id
       LEFT JOIN tournament_entries eb ON eb.id = bm.entry_b_id
       WHERE bm.tournament_id = $1
       ORDER BY bm.round_number ASC, bm.match_number ASC`,
      [id],
    );
    return { matches: matches.rows };
  });

  app.post('/api/v1/matches/:matchId/room', async (req) => {
    const auth = requireRole(req, 'host', 'admin');
    const { matchId } = req.params as { matchId: string };
    const body = parseBody(AssignRoomSchema, req.body);

    const updated = await db.transaction(async (tx) => {
      const mRes = await tx.query<{
        id: string;
        tournament_id: string;
        entry_a_id: string | null;
        entry_b_id: string | null;
        host_user_id: string;
        tournament_title: string;
      }>(
        `SELECT bm.id, bm.tournament_id, bm.entry_a_id, bm.entry_b_id,
                hp.user_id AS host_user_id, t.title AS tournament_title
         FROM bracket_matches bm
         JOIN tournaments t ON t.id = bm.tournament_id
         JOIN host_profiles hp ON hp.id = t.host_id
         WHERE bm.id = $1`,
        [matchId],
      );
      const m = mRes.rows[0];
      if (!m) {
        throw new AppError(404, 'MATCH_NOT_FOUND', 'Bracket match not found');
      }
      if (m.host_user_id !== auth.id && auth.role !== 'admin') {
        throw new AppError(403, 'FORBIDDEN', 'Only the event host can assign match rooms');
      }

      const upd = await tx.query(
        `UPDATE bracket_matches
         SET room_code = $1, scheduled_at = COALESCE($2, scheduled_at)
         WHERE id = $3
         RETURNING *`,
        [body.roomCode.trim(), body.scheduledAt ?? null, matchId],
      );

      for (const entryId of [m.entry_a_id, m.entry_b_id]) {
        if (!entryId) continue;
        await notifyEntryMembers(tx, {
          entryId,
          category: 'match',
          title: `Match Room Ready: ${m.tournament_title}`,
          body: `Room / Lobby Code: ${body.roomCode.trim()}`,
          deepLink: `/tournament/${m.tournament_id}`,
        });
      }

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'match.room_assigned',
        entityType: 'bracket_match',
        entityId: matchId,
        metadata: { roomCode: body.roomCode.trim() },
      });

      return upd.rows[0];
    });

    return { match: updated };
  });

  app.post('/api/v1/matches/:matchId/report', async (req) => {
    const auth = requireAuth(req);
    const { matchId } = req.params as { matchId: string };
    const body = parseBody(SubmitMatchReportSchema, req.body);

    const outcome = await db.transaction(async (tx) => {
      const mRes = await tx.query<{
        id: string;
        tournament_id: string;
        round_number: number;
        match_number: number;
        entry_a_id: string | null;
        entry_b_id: string | null;
        status: string;
        next_match_id: string | null;
        next_slot: 'a' | 'b' | null;
        is_frozen: boolean;
        host_user_id: string;
        tournament_title: string;
      }>(
        `SELECT bm.*, hp.user_id AS host_user_id, t.title AS tournament_title
         FROM bracket_matches bm
         JOIN tournaments t ON t.id = bm.tournament_id
         JOIN host_profiles hp ON hp.id = t.host_id
         WHERE bm.id = $1
         FOR UPDATE OF bm`,
        [matchId],
      );
      const match = mRes.rows[0];
      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
      }
      if (match.is_frozen || match.status === 'disputed') {
        throw new AppError(
          409,
          'MATCH_FROZEN',
          'Match is currently frozen under dispute review until a moderator decides',
        );
      }
      if (match.status !== 'ready') {
        throw new AppError(409, 'MATCH_NOT_READY', `Cannot report match in status ${match.status}`);
      }

      const reporterEntryId = await assertReporterAuthorized(tx, {
        tournamentId: match.tournament_id,
        userId: auth.id,
        entryAId: match.entry_a_id,
        entryBId: match.entry_b_id,
      });

      if (
        body.reportedWinnerEntryId !== match.entry_a_id &&
        body.reportedWinnerEntryId !== match.entry_b_id
      ) {
        throw new AppError(400, 'INVALID_WINNER', 'Reported winner must be one of the match entrants');
      }

      const dupReport = await tx.query(
        'SELECT id FROM match_reports WHERE match_id = $1 AND entry_id = $2',
        [matchId, reporterEntryId],
      );
      if (dupReport.rows.length > 0) {
        throw new AppError(
          409,
          'DUPLICATE_MATCH_REPORT',
          'Your side has already submitted a report for this match',
        );
      }

      await tx.query(
        `INSERT INTO match_reports (
           id, match_id, tournament_id, entry_id, submitted_by_user_id,
           reported_winner_entry_id, score_summary, evidence_asset_ids, notes
         ) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
        [
          matchId,
          match.tournament_id,
          reporterEntryId,
          auth.id,
          body.reportedWinnerEntryId,
          body.scoreSummary.trim(),
          JSON.stringify(body.evidenceAssetIds),
          body.notes?.trim() ?? null,
        ],
      );

      const allReportsRes = await tx.query<{
        entry_id: string;
        reported_winner_entry_id: string;
        score_summary: string;
      }>(
        'SELECT entry_id, reported_winner_entry_id, score_summary FROM match_reports WHERE match_id = $1',
        [matchId],
      );

      const opponentEntryId =
        reporterEntryId === match.entry_a_id ? match.entry_b_id : match.entry_a_id;

      if (allReportsRes.rows.length < 2) {
        if (opponentEntryId) {
          await notifyEntryMembers(tx, {
            entryId: opponentEntryId,
            category: 'result_deadline',
            title: `Confirm Match Result: ${match.tournament_title}`,
            body: `Round ${match.round_number} Match ${match.match_number} score reported (${body.scoreSummary}). Please confirm or open a dispute.`,
            deepLink: `/tournament/${match.tournament_id}`,
          });
        }
        await recordAuditLog(tx, {
          actorUserId: auth.id,
          actorRole: auth.role,
          action: 'match.report_submitted',
          entityType: 'bracket_match',
          entityId: matchId,
          metadata: { entryId: reporterEntryId, reportedWinnerEntryId: body.reportedWinnerEntryId },
        });
        return { resolution: 'awaiting_opponent', matchStatus: 'ready', isFrozen: false };
      }

      const [r1, r2] = allReportsRes.rows;
      if (r1.reported_winner_entry_id === r2.reported_winner_entry_id) {
        // Matching reports -> auto-confirm!
        await tx.query(
          `UPDATE bracket_matches
           SET status = 'confirmed', winner_entry_id = $1, confirmed_at = NOW()
           WHERE id = $2`,
          [r1.reported_winner_entry_id, matchId],
        );

        await advanceBracketWinner(tx, match, r1.reported_winner_entry_id);

        for (const eid of [match.entry_a_id, match.entry_b_id]) {
          if (!eid) continue;
          await notifyEntryMembers(tx, {
            entryId: eid,
            category: 'match',
            title: `Match Result Confirmed: ${match.tournament_title}`,
            body: `Round ${match.round_number} Match ${match.match_number} confirmed by both sides.`,
            deepLink: `/tournament/${match.tournament_id}`,
          });
        }

        await recordAuditLog(tx, {
          actorUserId: auth.id,
          actorRole: auth.role,
          action: 'match.auto_confirmed',
          entityType: 'bracket_match',
          entityId: matchId,
          metadata: { winnerEntryId: r1.reported_winner_entry_id },
        });

        return {
          resolution: 'auto_confirmed',
          matchStatus: 'confirmed',
          winnerEntryId: r1.reported_winner_entry_id,
          isFrozen: false,
        };
      }

      // Conflicting reports -> freeze bracket advancement & open dispute!
      await tx.query(
        `UPDATE bracket_matches
         SET status = 'disputed', is_frozen = TRUE
         WHERE id = $1`,
        [matchId],
      );

      const disputeId = crypto.randomUUID();
      await tx.query(
        `INSERT INTO disputes (
           id, tournament_id, match_id, opened_by_user_id, opened_by_entry_id,
           reason, evidence_asset_ids, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'open')`,
        [
          disputeId,
          match.tournament_id,
          matchId,
          auth.id,
          reporterEntryId,
          `Conflicting result reports submitted (${r1.score_summary} vs ${r2.score_summary}). Bracket advancement frozen pending moderator review.`,
          JSON.stringify(body.evidenceAssetIds),
        ],
      );

      for (const eid of [match.entry_a_id, match.entry_b_id]) {
        if (!eid) continue;
        await notifyEntryMembers(tx, {
          entryId: eid,
          category: 'dispute',
          title: `Match Disputed & Frozen: ${match.tournament_title}`,
          body: 'Conflicting result reports were submitted. Advancement is frozen until a moderator resolves the dispute.',
          deepLink: `/tournament/${match.tournament_id}`,
        });
      }

      await createNotification(tx, {
        userId: match.host_user_id,
        category: 'dispute',
        isEssential: true,
        title: `Dispute Opened in ${match.tournament_title}`,
        body: `Round ${match.round_number} Match ${match.match_number} has conflicting reports and is frozen for moderator decision.`,
        deepLink: `/tournament/${match.tournament_id}`,
      });

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'match.conflict_frozen',
        entityType: 'dispute',
        entityId: disputeId,
        metadata: { matchId },
      });

      return {
        resolution: 'conflicting_dispute_opened',
        matchStatus: 'disputed',
        disputeId,
        isFrozen: true,
      };
    });

    return outcome;
  });

  app.post('/api/v1/matches/:matchId/dispute', async (req, reply) => {
    const auth = requireAuth(req);
    const { matchId } = req.params as { matchId: string };
    const body = parseBody(CreateDisputeSchema, req.body);

    const dispute = await db.transaction(async (tx) => {
      const mRes = await tx.query<{
        id: string;
        tournament_id: string;
        entry_a_id: string | null;
        entry_b_id: string | null;
        status: string;
        host_user_id: string;
        tournament_title: string;
      }>(
        `SELECT bm.id, bm.tournament_id, bm.entry_a_id, bm.entry_b_id, bm.status,
                hp.user_id AS host_user_id, t.title AS tournament_title
         FROM bracket_matches bm
         JOIN tournaments t ON t.id = bm.tournament_id
         JOIN host_profiles hp ON hp.id = t.host_id
         WHERE bm.id = $1
         FOR UPDATE OF bm`,
        [matchId],
      );
      const match = mRes.rows[0];
      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
      }
      if (match.status === 'confirmed' || match.status === 'bye') {
        throw new AppError(409, 'CANNOT_DISPUTE_FINAL_MATCH', 'Cannot open a dispute on a bye or already confirmed match');
      }

      const existingDispute = await tx.query<{ id: string }>(
        `SELECT id FROM disputes
         WHERE match_id = $1 AND status IN ('open', 'under_review', 'appealed')`,
        [matchId],
      );
      if (existingDispute.rows.length > 0 || match.status === 'disputed') {
        throw new AppError(
          409,
          'DISPUTE_ALREADY_OPEN',
          'An active dispute is already open for this match',
        );
      }

      const reporterEntryId = await assertReporterAuthorized(tx, {
        tournamentId: match.tournament_id,
        userId: auth.id,
        entryAId: match.entry_a_id,
        entryBId: match.entry_b_id,
      });

      await tx.query(
        `UPDATE bracket_matches SET status = 'disputed', is_frozen = TRUE WHERE id = $1`,
        [matchId],
      );

      const inserted = await tx.query(
        `INSERT INTO disputes (
           id, tournament_id, match_id, opened_by_user_id, opened_by_entry_id,
           reason, evidence_asset_ids, status
         ) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6::jsonb, 'open')
         RETURNING *`,
        [
          match.tournament_id,
          matchId,
          auth.id,
          reporterEntryId,
          body.reason.trim(),
          JSON.stringify(body.evidenceAssetIds),
        ],
      );

      await createNotification(tx, {
        userId: match.host_user_id,
        category: 'dispute',
        isEssential: true,
        title: `Dispute Filed: ${match.tournament_title}`,
        body: body.reason.trim(),
        deepLink: `/tournament/${match.tournament_id}`,
      });

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'dispute.opened',
        entityType: 'dispute',
        entityId: (inserted.rows[0] as { id: string }).id,
        reason: body.reason.trim(),
        metadata: { matchId },
      });

      return inserted.rows[0];
    });

    return reply.status(201).send({ dispute });
  });

  app.post('/api/v1/disputes/:disputeId/resolve', async (req) => {
    const mod = requireRole(req, 'moderator', 'admin');
    const { disputeId } = req.params as { disputeId: string };
    const body = parseBody(ResolveDisputeSchema, req.body);

    const decision = await db.transaction(async (tx) => {
      const dRes = await tx.query<{
        id: string;
        tournament_id: string;
        match_id: string;
        status: string;
        entry_a_id: string | null;
        entry_b_id: string | null;
        next_match_id: string | null;
        next_slot: 'a' | 'b' | null;
        host_user_id: string;
        tournament_title: string;
      }>(
        `SELECT d.id, d.tournament_id, d.match_id, d.status,
                bm.entry_a_id, bm.entry_b_id, bm.next_match_id, bm.next_slot,
                hp.user_id AS host_user_id, t.title AS tournament_title
         FROM disputes d
         JOIN bracket_matches bm ON bm.id = d.match_id
         JOIN tournaments t ON t.id = d.tournament_id
         JOIN host_profiles hp ON hp.id = t.host_id
         WHERE d.id = $1
         FOR UPDATE OF d`,
        [disputeId],
      );
      const d = dRes.rows[0];
      if (!d) {
        throw new AppError(404, 'DISPUTE_NOT_FOUND', 'Dispute not found');
      }
      if (d.status === 'resolved') {
        throw new AppError(409, 'ALREADY_RESOLVED', 'Dispute has already been resolved');
      }
      if (body.winnerEntryId !== d.entry_a_id && body.winnerEntryId !== d.entry_b_id) {
        throw new AppError(400, 'INVALID_WINNER', 'Winner must be one of the match entries');
      }

      const appealDeadline = new Date(
        Date.now() + body.appealDeadlineHours * 60 * 60 * 1000,
      ).toISOString();

      const decRes = await tx.query(
        `INSERT INTO dispute_decisions (
           id, dispute_id, match_id, winner_entry_id, evidence_reference,
           rule_applied, decision_reason, moderator_id, appeal_deadline
         ) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          disputeId,
          d.match_id,
          body.winnerEntryId,
          body.evidenceReference.trim(),
          body.ruleApplied.trim(),
          body.decisionReason.trim(),
          mod.id,
          appealDeadline,
        ],
      );

      await tx.query("UPDATE disputes SET status = 'resolved' WHERE id = $1", [disputeId]);

      await tx.query(
        `UPDATE bracket_matches
         SET status = 'confirmed', is_frozen = FALSE, winner_entry_id = $1, confirmed_at = NOW()
         WHERE id = $2`,
        [body.winnerEntryId, d.match_id],
      );

      await advanceBracketWinner(
        tx,
        {
          id: d.match_id,
          tournament_id: d.tournament_id,
          next_match_id: d.next_match_id,
          next_slot: d.next_slot,
        },
        body.winnerEntryId,
      );

      for (const eid of [d.entry_a_id, d.entry_b_id]) {
        if (!eid) continue;
        await notifyEntryMembers(tx, {
          entryId: eid,
          category: 'dispute',
          title: `Dispute Resolved: ${d.tournament_title}`,
          body: `Moderator decision recorded (${body.ruleApplied}). Appeal window ends ${appealDeadline}.`,
          deepLink: `/tournament/${d.tournament_id}`,
        });
      }

      await createNotification(tx, {
        userId: d.host_user_id,
        category: 'dispute',
        isEssential: true,
        title: `Dispute Resolved: ${d.tournament_title}`,
        body: `Moderator decision applied; bracket unfrozen and advanced.`,
        deepLink: `/tournament/${d.tournament_id}`,
      });

      await recordAuditLog(tx, {
        actorUserId: mod.id,
        actorRole: mod.role,
        action: 'dispute.resolved',
        entityType: 'dispute',
        entityId: disputeId,
        reason: body.decisionReason.trim(),
        metadata: {
          matchId: d.match_id,
          winnerEntryId: body.winnerEntryId,
          ruleApplied: body.ruleApplied.trim(),
          evidenceReference: body.evidenceReference.trim(),
          appealDeadline,
        },
      });

      return decRes.rows[0];
    });

    return { decision };
  });

  app.post('/api/v1/disputes/:disputeId/appeal', async (req, reply) => {
    const auth = requireAuth(req);
    const { disputeId } = req.params as { disputeId: string };
    const body = parseBody(AppealDisputeSchema, req.body);

    const appealed = await db.transaction(async (tx) => {
      const dRes = await tx.query<{
        id: string;
        tournament_id: string;
        match_id: string;
        status: string;
        tournament_status: string;
        tournament_title: string;
        host_user_id: string;
        entry_a_id: string | null;
        entry_b_id: string | null;
        appeal_deadline: string | null;
      }>(
        `SELECT d.id, d.tournament_id, d.match_id, d.status,
                t.status AS tournament_status, t.title AS tournament_title,
                hp.user_id AS host_user_id,
                bm.entry_a_id, bm.entry_b_id,
                dd.appeal_deadline
         FROM disputes d
         JOIN tournaments t ON t.id = d.tournament_id
         JOIN host_profiles hp ON hp.id = t.host_id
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
      if (d.status !== 'resolved') {
        throw new AppError(
          409,
          'CANNOT_APPEAL_STATE',
          `Only resolved disputes can be appealed (current status: ${d.status})`,
        );
      }
      if (!d.appeal_deadline || Date.now() > new Date(d.appeal_deadline).getTime()) {
        throw new AppError(409, 'APPEAL_WINDOW_EXPIRED', 'The appeal deadline for this decision has passed');
      }

      const appellantEntryId = await assertReporterAuthorized(tx, {
        tournamentId: d.tournament_id,
        userId: auth.id,
        entryAId: d.entry_a_id,
        entryBId: d.entry_b_id,
      });

      const upd = await tx.query(
        `UPDATE disputes SET status = 'appealed' WHERE id = $1 RETURNING *`,
        [disputeId],
      );

      await tx.query(
        `INSERT INTO moderation_cases (
           id, reporter_user_id, target_type, target_id, category, reason, status
         ) VALUES (gen_random_uuid(), $1, 'match', $2, 'other', $3, 'appealed')`,
        [
          auth.id,
          d.match_id,
          `Dispute #${disputeId.slice(0, 8)} Appeal (${body.evidenceReference ? `Ref: ${body.evidenceReference} · ` : ''}${body.reason.trim()})`,
        ],
      );

      for (const eid of [d.entry_a_id, d.entry_b_id]) {
        if (!eid) continue;
        await notifyEntryMembers(tx, {
          entryId: eid,
          category: 'dispute',
          title: `Dispute Appeal Filed: ${d.tournament_title}`,
          body: `A formal appeal was filed within the appeal window and queued for staff review.`,
          deepLink: `/tournament/${d.tournament_id}`,
        });
      }

      await createNotification(tx, {
        userId: d.host_user_id,
        category: 'dispute',
        isEssential: true,
        title: `Dispute Appealed: ${d.tournament_title}`,
        body: body.reason.trim(),
        deepLink: `/tournament/${d.tournament_id}`,
      });

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'dispute.appealed',
        entityType: 'dispute',
        entityId: disputeId,
        reason: body.reason.trim(),
        metadata: {
          matchId: d.match_id,
          appellantEntryId,
          evidenceReference: body.evidenceReference ?? null,
          tournamentStatus: d.tournament_status,
        },
      });

      return upd.rows[0];
    });

    return reply.status(201).send({ dispute: appealed });
  });

  app.post('/api/v1/tournaments/:id/finalize', async (req) => {
    const auth = requireRole(req, 'host', 'admin');
    const { id } = req.params as { id: string };

    const summary = await db.transaction(async (tx) => {
      const tRes = await tx.query<{
        id: string;
        title: string;
        status: TournamentState;
        host_user_id: string;
      }>(
        `SELECT t.id, t.title, t.status, hp.user_id AS host_user_id
         FROM tournaments t
         JOIN host_profiles hp ON hp.id = t.host_id
         WHERE t.id = $1
         FOR UPDATE OF t`,
        [id],
      );
      const t = tRes.rows[0];
      if (!t) {
        throw new AppError(404, 'TOURNAMENT_NOT_FOUND', 'Tournament not found');
      }
      if (t.host_user_id !== auth.id && auth.role !== 'admin') {
        throw new AppError(403, 'FORBIDDEN', 'Only the event host or admin can finalize results');
      }
      if (!['live', 'results_pending'].includes(t.status)) {
        throw new AppError(
          409,
          'CANNOT_FINALIZE',
          `Tournament must be live or results_pending to finalize (current: ${t.status})`,
        );
      }

      let finalized: Awaited<ReturnType<typeof finalizeTournamentStandings>>;
      try {
        finalized = await finalizeTournamentStandings(tx, id);
      } catch (err) {
        throw new AppError(
          409,
          'UNRESOLVED_MATCHES',
          err instanceof Error ? err.message : 'Matches remain unresolved',
        );
      }

      await tx.query(
        `UPDATE tournaments SET status = 'completed', updated_at = NOW() WHERE id = $1`,
        [id],
      );

      await tx.query(
        `UPDATE prize_commitments
         SET status = CASE WHEN status IN ('planned', 'secured') THEN 'eligible' ELSE status END,
             updated_by_user_id = $1,
             updated_at = NOW()
         WHERE tournament_id = $2`,
        [auth.id, id],
      );

      await recomputeHostLeagueSnapshot(tx, {
        hostId: finalized.hostId,
        gameId: finalized.gameId,
        regionCode: finalized.regionCode,
        season: finalized.season,
        reason: `Completed tournament "${t.title}" with ${finalized.verifiedEntriesCount} verified entrants`,
      });

      const members = await tx.query<{ user_id: string }>(
        'SELECT DISTINCT user_id FROM entry_members WHERE tournament_id = $1',
        [id],
      );
      for (const m of members.rows) {
        await createNotification(tx, {
          userId: m.user_id,
          category: 'prize_status',
          isEssential: true,
          title: `Final Standings Published: ${t.title}`,
          body: 'Verified results are finalized and leaderboards updated. You can now rate the event host.',
          deepLink: `/tournament/${id}`,
        });
      }

      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'tournament.finalized',
        entityType: 'tournament',
        entityId: id,
        metadata: finalized,
      });

      return finalized;
    });

    return { ok: true, ...summary };
  });
}
