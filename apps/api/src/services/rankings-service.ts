import {
  PLAYER_LEADERBOARD_FORMULA_VERSION,
  computeEventScore,
  computeHostLeagueScore,
  computePlayerSeasonScore,
} from '@khelsetu/shared';
import type { DbExecutor } from '../db/client.js';

interface TournamentRow {
  id: string;
  game_id: string;
  mode_id: string;
  host_id: string;
  region_code: string;
  season: string;
  platform: string;
}

interface BracketMatchRow {
  id: string;
  round_number: number;
  match_number: number;
  entry_a_id: string | null;
  entry_b_id: string | null;
  winner_entry_id: string | null;
  status: 'pending' | 'ready' | 'bye' | 'disputed' | 'confirmed';
  is_frozen: boolean;
}

/**
 * Recomputes a single player's season rating snapshot for a specific
 * (user_id, game_id, mode_id, platform, region_code, season) bucket.
 * Only finalized, non-disqualified results count.
 */
export async function refreshPlayerSeasonSnapshot(
  tx: DbExecutor,
  params: {
    userId: string;
    gameId: string;
    modeId: string;
    platform: string;
    regionCode: string;
    season: string;
  },
): Promise<void> {
  const res = await tx.query<{
    event_points: string;
    verified_matches_count: number;
    is_finalized: boolean;
    is_disqualified: boolean;
  }>(
    `SELECT event_points::text, verified_matches_count, is_finalized, is_disqualified
     FROM player_results
     WHERE user_id = $1
       AND game_id = $2
       AND mode_id = $3
       AND platform = $4
       AND region_code = $5
       AND season = $6
       AND is_finalized = TRUE
       AND is_disqualified = FALSE`,
    [
      params.userId,
      params.gameId,
      params.modeId,
      params.platform,
      params.regionCode,
      params.season,
    ],
  );

  const eventScores = res.rows.map((r) => Number(r.event_points));
  const totalMatches = res.rows.reduce((sum, r) => sum + r.verified_matches_count, 0);
  const seasonCalc = computePlayerSeasonScore(eventScores);

  await tx.query(
    `INSERT INTO player_rating_snapshots (
       id, user_id, game_id, mode_id, platform, region_code, season,
       season_score, verified_events_count, verified_matches_count, counted_events_count, formula_version, computed_at
     ) VALUES (
       gen_random_uuid(), $1, $2, $3, $4, $5, $6,
       $7, $8, $9, $10, $11, NOW()
     )
     ON CONFLICT (user_id, game_id, mode_id, platform, region_code, season)
     DO UPDATE SET
       season_score = EXCLUDED.season_score,
       verified_events_count = EXCLUDED.verified_events_count,
       verified_matches_count = EXCLUDED.verified_matches_count,
       counted_events_count = EXCLUDED.counted_events_count,
       formula_version = EXCLUDED.formula_version,
       computed_at = NOW()`,
    [
      params.userId,
      params.gameId,
      params.modeId,
      params.platform,
      params.regionCode,
      params.season,
      seasonCalc.seasonScore,
      res.rows.length,
      totalMatches,
      seasonCalc.countedScores.length,
      PLAYER_LEADERBOARD_FORMULA_VERSION,
    ],
  );
}

/**
 * Computes placements and finalized player_results for a completed single-elimination tournament.
 * Requires every non-bye bracket match to be confirmed and not frozen.
 */
export async function finalizeTournamentStandings(
  tx: DbExecutor,
  tournamentId: string,
): Promise<{
  verifiedEntriesCount: number;
  finalizedPlayersCount: number;
  hostId: string;
  gameId: string;
  regionCode: string;
  season: string;
}> {
  const tRes = await tx.query<TournamentRow>(
    `SELECT t.id, t.game_id, t.mode_id, t.host_id, t.region_code, t.season, g.platform
     FROM tournaments t
     JOIN games g ON g.id = t.game_id
     WHERE t.id = $1`,
    [tournamentId],
  );
  const tournament = tRes.rows[0];
  if (!tournament) {
    throw new Error('Tournament not found');
  }

  const matchesRes = await tx.query<BracketMatchRow>(
    `SELECT id, round_number, match_number, entry_a_id, entry_b_id, winner_entry_id, status, is_frozen
     FROM bracket_matches
     WHERE tournament_id = $1
     ORDER BY round_number DESC, match_number ASC`,
    [tournamentId],
  );
  const matches = matchesRes.rows;
  if (matches.length === 0) {
    throw new Error('Cannot finalize tournament without bracket matches');
  }

  const unresolved = matches.filter(
    (m) => m.is_frozen || m.status === 'disputed' || m.status === 'ready' || m.status === 'pending',
  );
  if (unresolved.length > 0) {
    throw new Error('Cannot finalize tournament while matches remain unresolved or disputed');
  }

  const totalRounds = Math.max(...matches.map((m) => m.round_number));
  const finalMatch = matches.find((m) => m.round_number === totalRounds);
  if (!finalMatch || !finalMatch.winner_entry_id) {
    throw new Error('Final match winner is not yet confirmed');
  }

  // Count confirmed non-bye matches per entry
  const confirmedMatchesPlayed = new Map<string, number>();
  const placementByEntry = new Map<string, number>();

  for (const m of matches) {
    if (m.status === 'confirmed') {
      if (m.entry_a_id) {
        confirmedMatchesPlayed.set(
          m.entry_a_id,
          (confirmedMatchesPlayed.get(m.entry_a_id) ?? 0) + 1,
        );
      }
      if (m.entry_b_id) {
        confirmedMatchesPlayed.set(
          m.entry_b_id,
          (confirmedMatchesPlayed.get(m.entry_b_id) ?? 0) + 1,
        );
      }
    }
  }

  // Champion = 1
  placementByEntry.set(finalMatch.winner_entry_id, 1);
  // Runner-up = 2
  const finalLoser =
    finalMatch.entry_a_id === finalMatch.winner_entry_id
      ? finalMatch.entry_b_id
      : finalMatch.entry_a_id;
  if (finalLoser) {
    placementByEntry.set(finalLoser, 2);
  }

  // Earlier rounds: assign deterministic bracket tiers (3..4, 5..8, 9..16, etc.)
  for (let round = totalRounds - 1; round >= 1; round--) {
    const roundMatches = matches
      .filter((m) => m.round_number === round && m.status === 'confirmed')
      .sort((a, b) => a.match_number - b.match_number);

    const tierStart = Math.pow(2, totalRounds - round) + 1;
    let offset = 0;
    for (const m of roundMatches) {
      const loser =
        m.entry_a_id === m.winner_entry_id ? m.entry_b_id : m.entry_a_id;
      if (loser && !placementByEntry.has(loser)) {
        placementByEntry.set(loser, tierStart + offset);
        offset += 1;
      }
    }
  }

  // Verified entrants = checked-in/non-disqualified entries with at least 1 finalized match
  const entriesRes = await tx.query<{
    id: string;
    status: string;
  }>(
    `SELECT id, status
     FROM tournament_entries
     WHERE tournament_id = $1
       AND status IN ('checked_in', 'disqualified')`,
    [tournamentId],
  );

  const verifiedEntriesCount = entriesRes.rows.filter(
    (e) => e.status === 'checked_in' && (confirmedMatchesPlayed.get(e.id) ?? 0) >= 1,
  ).length;

  const membersRes = await tx.query<{
    entry_id: string;
    user_id: string;
    entry_status: string;
  }>(
    `SELECT em.entry_id, em.user_id, te.status AS entry_status
     FROM entry_members em
     JOIN tournament_entries te ON te.id = em.entry_id
     WHERE em.tournament_id = $1
       AND te.status IN ('checked_in', 'disqualified')`,
    [tournamentId],
  );

  let finalizedPlayersCount = 0;
  for (const member of membersRes.rows) {
    const isDisqualified = member.entry_status === 'disqualified';
    const placement = placementByEntry.get(member.entry_id) ?? Math.max(3, entriesRes.rows.length);
    const verifiedMatches = confirmedMatchesPlayed.get(member.entry_id) ?? 0;

    const score = computeEventScore({
      placement,
      verifiedEntries: verifiedEntriesCount,
      isFinalized: true,
      isDisqualified,
    });

    await tx.query(
      `INSERT INTO player_results (
         id, tournament_id, entry_id, user_id, game_id, mode_id, platform,
         region_code, season, placement, verified_entries_count, verified_matches_count,
         event_points, formula_version, is_finalized, is_disqualified, finalized_at
       ) VALUES (
         gen_random_uuid(), $1, $2, $3, $4, $5, $6,
         $7, $8, $9, $10, $11,
         $12, $13, TRUE, $14, NOW()
       )
       ON CONFLICT (tournament_id, user_id)
       DO UPDATE SET
         placement = EXCLUDED.placement,
         verified_entries_count = EXCLUDED.verified_entries_count,
         verified_matches_count = EXCLUDED.verified_matches_count,
         event_points = EXCLUDED.event_points,
         formula_version = EXCLUDED.formula_version,
         is_finalized = TRUE,
         is_disqualified = EXCLUDED.is_disqualified,
         finalized_at = NOW()`,
      [
        tournamentId,
        member.entry_id,
        member.user_id,
        tournament.game_id,
        tournament.mode_id,
        tournament.platform,
        tournament.region_code,
        tournament.season,
        placement,
        verifiedEntriesCount,
        verifiedMatches,
        score.eventScore,
        PLAYER_LEADERBOARD_FORMULA_VERSION,
        isDisqualified,
      ],
    );

    await refreshPlayerSeasonSnapshot(tx, {
      userId: member.user_id,
      gameId: tournament.game_id,
      modeId: tournament.mode_id,
      platform: tournament.platform,
      regionCode: tournament.region_code,
      season: tournament.season,
    });
    finalizedPlayersCount += 1;
  }

  return {
    verifiedEntriesCount,
    finalizedPlayersCount,
    hostId: tournament.host_id,
    gameId: tournament.game_id,
    regionCode: tournament.region_code,
    season: tournament.season,
  };
}

/**
 * Recomputes a host's transparent Host League snapshot for (host_id, game_id, region_code, season).
 * Followers, paid promotion, and sponsorship never affect this score.
 */
export async function recomputeHostLeagueSnapshot(
  tx: DbExecutor,
  params: {
    hostId: string;
    gameId: string;
    regionCode: string;
    season: string;
    reason: string;
  },
): Promise<void> {
  const eventStats = await tx.query<{
    completed_count: string;
    abandoned_or_cancelled_count: string;
  }>(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'completed')::text AS completed_count,
       COUNT(*) FILTER (WHERE status IN ('abandoned', 'cancelled'))::text AS abandoned_or_cancelled_count
     FROM tournaments
     WHERE host_id = $1 AND game_id = $2 AND region_code = $3 AND season = $4`,
    [params.hostId, params.gameId, params.regionCode, params.season],
  );

  const completedCount = Number(eventStats.rows[0]?.completed_count ?? 0);
  const abandonedCount = Number(eventStats.rows[0]?.abandoned_or_cancelled_count ?? 0);
  const totalFinishedEvents = completedCount + abandonedCount;

  const participantStats = await tx.query<{
    unique_participants: string;
    repeat_participants: string;
  }>(
    `WITH per_user AS (
       SELECT em.user_id, COUNT(DISTINCT em.tournament_id) AS event_cnt
       FROM entry_members em
       JOIN tournament_entries te ON te.id = em.entry_id
       JOIN tournaments t ON t.id = em.tournament_id
       WHERE t.host_id = $1
         AND t.game_id = $2
         AND t.region_code = $3
         AND t.season = $4
         AND t.status = 'completed'
         AND te.status = 'checked_in'
       GROUP BY em.user_id
     )
     SELECT
       COUNT(*)::text AS unique_participants,
       COUNT(*) FILTER (WHERE event_cnt >= 2)::text AS repeat_participants
     FROM per_user`,
    [params.hostId, params.gameId, params.regionCode, params.season],
  );

  const uniqueCheckedIn = Number(participantStats.rows[0]?.unique_participants ?? 0);
  const repeatParticipants = Number(participantStats.rows[0]?.repeat_participants ?? 0);

  const feedbackStats = await tx.query<{
    rating_count: string;
    rating_sum_0_to_100: string;
    fairness_avg_0_to_100: string;
  }>(
    `SELECT
       COUNT(*)::text AS rating_count,
       COALESCE(SUM(hf.rating * 20), 0)::text AS rating_sum_0_to_100,
       COALESCE(AVG(hf.fairness_score * 20), 85)::text AS fairness_avg_0_to_100
     FROM host_feedback hf
     JOIN tournaments t ON t.id = hf.tournament_id
     WHERE hf.host_id = $1
       AND t.game_id = $2
       AND t.region_code = $3
       AND t.season = $4
       AND hf.is_eligible = TRUE`,
    [params.hostId, params.gameId, params.regionCode, params.season],
  );

  const validRatingsCount = Number(feedbackStats.rows[0]?.rating_count ?? 0);
  const rawSatisfactionSum0to100 = Number(feedbackStats.rows[0]?.rating_sum_0_to_100 ?? 0);
  const fairnessFeedbackAvg = Number(feedbackStats.rows[0]?.fairness_avg_0_to_100 ?? 85);

  // Policy & safety penalty from valid resolved host/tournament cases
  const policyPenaltyRes = await tx.query<{ penalty_cases: string }>(
    `SELECT COUNT(*)::text AS penalty_cases
     FROM moderation_cases mc
     WHERE mc.target_type = 'host'
       AND mc.target_id = $1
       AND mc.status = 'resolved'`,
    [params.hostId],
  );
  const penaltyCases = Number(policyPenaltyRes.rows[0]?.penalty_cases ?? 0);

  const reliabilityScore =
    totalFinishedEvents > 0
      ? Math.round((completedCount / totalFinishedEvents) * 10000) / 100
      : 80;
  const repeatParticipationScore =
    uniqueCheckedIn > 0
      ? Math.min(100, Math.round((repeatParticipants / uniqueCheckedIn) * 10000) / 100 + 50)
      : 50;
  const policySafetyScore = Math.max(0, 100 - penaltyCases * 20);

  const calc = computeHostLeagueScore({
    reliabilityScore,
    fairOperationsScore: fairnessFeedbackAvg,
    rawSatisfactionSum0to100,
    validRatingsCount,
    repeatParticipationScore,
    policySafetyScore,
    completedEventsCount: completedCount,
    uniqueCheckedInParticipants: uniqueCheckedIn,
  });

  await tx.query(
    `INSERT INTO host_rating_snapshots (
       id, host_id, game_id, region_code, season, rank_status, composite_score,
       reliability_score, fair_operations_score, raw_satisfaction_score,
       smoothed_satisfaction_score, repeat_participation_score, policy_safety_score,
       completed_events_count, unique_checked_in_participants, valid_ratings_count,
       last_change_reason, formula_version, computed_at
     ) VALUES (
       gen_random_uuid(), $1, $2, $3, $4, $5, $6,
       $7, $8, $9, $10, $11, $12,
       $13, $14, $15, $16, $17, NOW()
     )
     ON CONFLICT (host_id, game_id, region_code, season)
     DO UPDATE SET
       rank_status = EXCLUDED.rank_status,
       composite_score = EXCLUDED.composite_score,
       reliability_score = EXCLUDED.reliability_score,
       fair_operations_score = EXCLUDED.fair_operations_score,
       raw_satisfaction_score = EXCLUDED.raw_satisfaction_score,
       smoothed_satisfaction_score = EXCLUDED.smoothed_satisfaction_score,
       repeat_participation_score = EXCLUDED.repeat_participation_score,
       policy_safety_score = EXCLUDED.policy_safety_score,
       completed_events_count = EXCLUDED.completed_events_count,
       unique_checked_in_participants = EXCLUDED.unique_checked_in_participants,
       valid_ratings_count = EXCLUDED.valid_ratings_count,
       last_change_reason = EXCLUDED.last_change_reason,
       formula_version = EXCLUDED.formula_version,
       computed_at = NOW()`,
    [
      params.hostId,
      params.gameId,
      params.regionCode,
      params.season,
      calc.status,
      calc.compositeScore,
      reliabilityScore,
      Math.round(fairnessFeedbackAvg * 100) / 100,
      calc.rawSatisfactionAverage,
      calc.smoothedSatisfaction,
      Math.round(repeatParticipationScore * 100) / 100,
      policySafetyScore,
      completedCount,
      uniqueCheckedIn,
      validRatingsCount,
      params.reason,
      calc.formulaVersion,
    ],
  );

  await tx.query(
    `UPDATE host_profiles
     SET rank_status = $1, updated_at = NOW()
     WHERE id = $2`,
    [calc.status, params.hostId],
  );
}
