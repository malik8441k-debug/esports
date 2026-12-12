import type { FastifyInstance } from 'fastify';
import type { GameAvailabilityState, GamePlatform, GameSummary } from '@khelsetu/shared';
import type { DbClient } from '../db/client.js';
import { AppError } from '../http/errors.js';

function isPolicyReviewActive(
  state: GameAvailabilityState | null,
  expiryDate: string | null,
): boolean {
  if (state !== 'Available') return false;
  if (expiryDate && new Date(expiryDate).getTime() <= Date.now()) {
    return false;
  }
  return true;
}

export async function registerGameRoutes(app: FastifyInstance, db: DbClient): Promise<void> {
  app.get('/api/v1/games', async (req) => {
    const query = (req.query ?? {}) as { region?: string; category?: string };
    const regionCode = (query.region || req.authUser?.regionCode || 'IN').toUpperCase();

    const gamesRes = await db.query<{
      id: string;
      slug: string;
      title: string;
      publisher: string;
      platform: GamePlatform;
      category: 'Mobile Games' | 'PC Games' | 'Console/Cross-Platform Games';
      is_demo_data: boolean;
      availability_state: GameAvailabilityState | null;
      api_approval: string | null;
      tournament_license_tier: string | null;
      prize_sponsor_limits: string | null;
      allowed_territory: string | null;
      required_disclaimer: string | null;
      review_date: string | null;
      expiry_date: string | null;
      restrictions: string | null;
      evidence_link: string | null;
    }>(
      `SELECT g.id, g.slug, g.title, g.publisher, g.platform, g.category, g.is_demo_data,
              gpr.availability_state, gpr.api_approval, gpr.tournament_license_tier,
              gpr.prize_sponsor_limits, gpr.allowed_territory, gpr.required_disclaimer,
              gpr.review_date, gpr.expiry_date, gpr.restrictions, gpr.evidence_link
       FROM games g
       LEFT JOIN game_policy_reviews gpr
         ON gpr.game_id = g.id AND gpr.region_code = $1 AND gpr.is_active = TRUE
       ORDER BY
         CASE g.category
           WHEN 'Mobile Games' THEN 1
           WHEN 'PC Games' THEN 2
           ELSE 3
         END,
         g.title ASC`,
      [regionCode],
    );

    const modesRes = await db.query<{
      id: string;
      game_id: string;
      slug: string;
      name: string;
      format: 'solo' | 'team';
      team_size: number;
      max_substitutes: number;
      latest_config_version_id: string | null;
    }>(
      `SELECT gm.id, gm.game_id, gm.slug, gm.name, gm.format, gm.team_size, gm.max_substitutes,
              (
                SELECT gcv.id
                FROM game_config_versions gcv
                WHERE gcv.mode_id = gm.id AND gcv.region_code = $1
                ORDER BY gcv.version_number DESC
                LIMIT 1
              ) AS latest_config_version_id
       FROM game_modes gm
       ORDER BY gm.name ASC`,
      [regionCode],
    );

    const modesByGame = new Map<string, GameSummary['modes']>();
    for (const m of modesRes.rows) {
      const list = modesByGame.get(m.game_id) ?? [];
      list.push({
        id: m.id,
        slug: m.slug,
        name: m.name,
        format: m.format,
        teamSize: m.team_size,
        maxSubstitutes: m.max_substitutes,
        latestConfigVersionId: m.latest_config_version_id,
      });
      modesByGame.set(m.game_id, list);
    }

    const games: GameSummary[] = gamesRes.rows
      .filter((g) => !query.category || g.category === query.category)
      .map((g) => {
        const state: GameAvailabilityState = g.availability_state ?? 'Unavailable';
        const approved = isPolicyReviewActive(state, g.expiry_date);
        return {
          id: g.id,
          slug: g.slug,
          title: g.title,
          publisher: g.publisher,
          platform: g.platform,
          category: g.category,
          availabilityState: state,
          regionCode,
          isDemoData: g.is_demo_data,
          canHost: approved,
          canJoin: approved,
          policySummary: g.availability_state
            ? {
                apiApproval: g.api_approval ?? '',
                tournamentLicenseTier: g.tournament_license_tier ?? '',
                prizeSponsorLimits: g.prize_sponsor_limits ?? '',
                allowedTerritory: g.allowed_territory ?? regionCode,
                requiredDisclaimer: g.required_disclaimer ?? '',
                reviewDate: g.review_date ?? '',
                expiryDate: g.expiry_date ?? null,
                restrictions: g.restrictions ?? '',
                evidenceLink: g.evidence_link ?? '',
              }
            : null,
          modes: modesByGame.get(g.id) ?? [],
        };
      });

    return {
      regionCode,
      games,
      grouped: {
        mobile: games.filter((g) => g.category === 'Mobile Games'),
        pc: games.filter((g) => g.category === 'PC Games'),
        consoleCrossPlatform: games.filter(
          (g) => g.category === 'Console/Cross-Platform Games',
        ),
      },
    };
  });

  app.get('/api/v1/games/:id', async (req) => {
    const { id } = req.params as { id: string };
    const query = (req.query ?? {}) as { region?: string };
    const regionCode = (query.region || req.authUser?.regionCode || 'IN').toUpperCase();

    const gameRes = await db.query(
      `SELECT g.*, gpr.availability_state, gpr.api_approval, gpr.tournament_license_tier,
              gpr.prize_sponsor_limits, gpr.branding_streaming_rules, gpr.allowed_territory,
              gpr.required_disclaimer, gpr.evidence_link, gpr.review_date, gpr.expiry_date, gpr.restrictions
       FROM games g
       LEFT JOIN game_policy_reviews gpr
         ON gpr.game_id = g.id AND gpr.region_code = $2 AND gpr.is_active = TRUE
       WHERE g.id = $1`,
      [id, regionCode],
    );
    const game = gameRes.rows[0] as Record<string, unknown> | undefined;
    if (!game) {
      throw new AppError(404, 'GAME_NOT_FOUND', 'Game not found');
    }

    const configs = await db.query(
      `SELECT gcv.*, gm.name AS mode_name, gm.slug AS mode_slug
       FROM game_config_versions gcv
       JOIN game_modes gm ON gm.id = gcv.mode_id
       WHERE gcv.game_id = $1 AND gcv.region_code = $2
       ORDER BY gm.name ASC, gcv.version_number DESC`,
      [id, regionCode],
    );

    const state = (game.availability_state as GameAvailabilityState | null) ?? 'Unavailable';
    const approved = isPolicyReviewActive(
      state,
      (game.expiry_date as string | null) ?? null,
    );

    return {
      game: {
        ...game,
        availabilityState: state,
        canHost: approved,
        canJoin: approved,
      },
      configs: configs.rows,
    };
  });
}
