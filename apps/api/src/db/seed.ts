import {
  PLAYER_LEADERBOARD_FORMULA_VERSION,
  computeEventScore,
  computeHostLeagueScore,
  computePlayerSeasonScore,
} from '@khelsetu/shared';
import type { DbClient } from './client.js';
import { hashPassword } from '../security/crypto.js';

export const SEED_IDS = {
  users: {
    admin: '11111111-1111-4111-8111-111111111101',
    moderator: '11111111-1111-4111-8111-111111111102',
    host1: '11111111-1111-4111-8111-111111111103',
    player1: '11111111-1111-4111-8111-111111111104',
    player2: '11111111-1111-4111-8111-111111111105',
    player3: '11111111-1111-4111-8111-111111111106',
    player4: '11111111-1111-4111-8111-111111111107',
    player5: '11111111-1111-4111-8111-111111111108',
    player6: '11111111-1111-4111-8111-111111111109',
    player7: '11111111-1111-4111-8111-111111111110',
    player8: '11111111-1111-4111-8111-111111111111',
  },
  games: {
    bgmi: '22222222-2222-4222-8222-222222222201',
    freeFireMax: '22222222-2222-4222-8222-222222222202',
    mobaLegends: '22222222-2222-4222-8222-222222222203',
    realCricket: '22222222-2222-4222-8222-222222222204',
    chessCom: '22222222-2222-4222-8222-222222222205',
    eaFcMobile: '22222222-2222-4222-8222-222222222206',
    valorant: '22222222-2222-4222-8222-222222222207',
    pubgPc: '22222222-2222-4222-8222-222222222208',
    apexBlocked: '22222222-2222-4222-8222-222222222209',
    pilotSandbox: '22222222-2222-4222-8222-222222222210',
  },
  modes: {
    bgmiSquad: '33333333-3333-4333-8333-333333333301',
    freeFireSquad: '33333333-3333-4333-8333-333333333302',
    moba5v5: '33333333-3333-4333-8333-333333333303',
    realCricket1v1: '33333333-3333-4333-8333-333333333304',
    chessRapid1v1: '33333333-3333-4333-8333-333333333305',
    eaFc1v1: '33333333-3333-4333-8333-333333333306',
    valorant5v5: '33333333-3333-4333-8333-333333333307',
    pubgDuo: '33333333-3333-4333-8333-333333333308',
    apexTrio: '33333333-3333-4333-8333-333333333309',
    pilotDuel1v1: '33333333-3333-4333-8333-333333333310',
    pilotSquad4v4: '33333333-3333-4333-8333-333333333311',
  },
  configs: {
    bgmiSquadV1: '44444444-4444-4444-8444-444444444401',
    pilotDuelV1: '44444444-4444-4444-8444-444444444410',
    pilotSquadV1: '44444444-4444-4444-8444-444444444411',
  },
  hostProfiles: {
    host1: '55555555-5555-4555-8555-555555555501',
  },
  teams: {
    mumbaiStrikers: '66666666-6666-4666-8666-666666666601',
  },
  tournaments: {
    pilotOpen1Completed: '77777777-7777-4777-8777-777777777701',
    pilotOpen2Registration: '77777777-7777-4777-8777-777777777702',
  },
} as const;

export async function seedDatabase(db: DbClient): Promise<void> {
  const existingGames = await db.query<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM games',
  );
  if (Number(existingGames.rows[0]?.count ?? 0) > 0) {
    return;
  }

  const demoPasswordHash = hashPassword('DemoPass#2026');
  const now = new Date();
  const inTwoDays = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000).toISOString();
  const regDeadline = new Date(now.getTime() + 36 * 60 * 60 * 1000).toISOString();
  const checkInOpen = new Date(now.getTime() + 46 * 60 * 60 * 1000).toISOString();
  const checkInClose = new Date(now.getTime() + 47.5 * 60 * 60 * 1000).toISOString();
  const pastStart = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000).toISOString();

  await db.transaction(async (tx) => {
    const users = [
      {
        id: SEED_IDS.users.admin,
        email: 'admin@khelsetu.demo',
        role: 'admin',
        name: 'KhelSetu Ops Admin (Staff)',
        skill: 'advanced',
        bio: 'Platform integrity and policy operations.',
        primaryRole: 'Admin',
      },
      {
        id: SEED_IDS.users.moderator,
        email: 'mod@khelsetu.demo',
        role: 'moderator',
        name: 'Riya Verma (Moderator)',
        skill: 'advanced',
        bio: 'Match dispute resolution and fair-play reviewer.',
        primaryRole: 'Moderator',
      },
      {
        id: SEED_IDS.users.host1,
        email: 'host1@khelsetu.demo',
        role: 'host',
        name: 'Deccan Grassroots Org (Demo)',
        skill: 'intermediate',
        bio: 'Community organizer running weekend pilot brackets.',
        primaryRole: 'Host',
      },
      {
        id: SEED_IDS.users.player1,
        email: 'player1@khelsetu.demo',
        role: 'player',
        name: 'Aarav "Kite" Sharma (Demo)',
        skill: 'advanced',
        bio: 'Mumbai-based IGL and duel player.',
        primaryRole: 'IGL',
      },
      {
        id: SEED_IDS.users.player2,
        email: 'player2@khelsetu.demo',
        role: 'player',
        name: 'Diya "Valkyrie" Nair (Demo)',
        skill: 'advanced',
        bio: 'Bengaluru entry fragger & tactician.',
        primaryRole: 'Fragger',
      },
      {
        id: SEED_IDS.users.player3,
        email: 'player3@khelsetu.demo',
        role: 'player',
        name: 'Kabir "Saffron" Mehta (Demo)',
        skill: 'intermediate',
        bio: 'Pune weekend bracket competitor.',
        primaryRole: 'Support',
      },
      {
        id: SEED_IDS.users.player4,
        email: 'player4@khelsetu.demo',
        role: 'player',
        name: 'Ananya "Flux" Rao (Demo)',
        skill: 'intermediate',
        bio: 'Hyderabad mobile & chess strategist.',
        primaryRole: 'Flex',
      },
      {
        id: SEED_IDS.users.player5,
        email: 'player5@khelsetu.demo',
        role: 'player',
        name: 'Vikram "Bison" Singh (Demo)',
        skill: 'intermediate',
        bio: 'Chandigarh ranked grinder.',
        primaryRole: 'Anchor',
      },
      {
        id: SEED_IDS.users.player6,
        email: 'player6@khelsetu.demo',
        role: 'player',
        name: 'Meera "Drift" Iyer (Demo)',
        skill: 'beginner',
        bio: 'Chennai college circuit player.',
        primaryRole: 'Scout',
      },
      {
        id: SEED_IDS.users.player7,
        email: 'player7@khelsetu.demo',
        role: 'player',
        name: 'Rohan "Pulse" Das (Demo)',
        skill: 'intermediate',
        bio: 'Kolkata scrim regular.',
        primaryRole: 'Flex',
      },
      {
        id: SEED_IDS.users.player8,
        email: 'player8@khelsetu.demo',
        role: 'player',
        name: 'Zoya "Astra" Khan (Demo)',
        skill: 'pro',
        bio: 'Delhi NCR competitive captain.',
        primaryRole: 'Captain',
      },
    ];

    for (const u of users) {
      await tx.query(
        `INSERT INTO users (id, email, password_hash, role, region_code, age_years, guardian_consent_confirmed)
         VALUES ($1, $2, $3, $4, 'IN', 21, TRUE)`,
        [u.id, u.email, demoPasswordHash, u.role],
      );
      await tx.query(
        `INSERT INTO user_preferences (user_id, profile_visibility, scouting_discoverable)
         VALUES ($1, 'community', TRUE)`,
        [u.id],
      );
      await tx.query(
        `INSERT INTO player_profiles (user_id, display_name, bio, primary_role, skill_band, availability_status, preferred_languages, achievements, portfolio_opt_in)
         VALUES ($1, $2, $3, $4, $5, 'looking_for_team', '["English","Hindi"]'::jsonb, '[]'::jsonb, TRUE)`,
        [u.id, u.name, u.bio, u.primaryRole, u.skill],
      );
    }

    // Seed Games Catalog
    const games = [
      {
        id: SEED_IDS.games.bgmi,
        slug: 'bgmi',
        title: 'Battlegrounds Mobile India (BGMI)',
        publisher: 'KRAFTON India',
        platform: 'mobile',
        category: 'Mobile Games',
        availability: 'Candidate',
        isDemo: false,
        apiApproval: 'Pending formal publisher authorization',
        tier: 'Candidate (Google Play Arena 2026 / KRAFTON India Esports reference)',
        prizeLimits: 'No community prize hosting until written KRAFTON India license review',
        branding: 'Official KRAFTON India tournament guidelines apply; no unauthorized logos',
        restrictions: 'Candidate only — community hosting & tournament join disabled pending legal/publisher approval.',
        evidence: 'https://krafton.in/esports/',
      },
      {
        id: SEED_IDS.games.freeFireMax,
        slug: 'free-fire-max',
        title: 'Free Fire MAX',
        publisher: 'Garena',
        platform: 'mobile',
        category: 'Mobile Games',
        availability: 'Candidate',
        isDemo: false,
        apiApproval: 'None (Candidate)',
        tier: 'Candidate (Google Play Arena 2026 title)',
        prizeLimits: 'Disabled until Garena India community tournament terms reviewed',
        branding: 'Garena IP guidelines required prior to activation',
        restrictions: 'Candidate only — hosting & tournament join disabled pending publisher permission.',
        evidence: 'https://blog.google/intl/en-in/products/introducing-google-play-arena-indias-ultimate-mobile-gaming-championship/',
      },
      {
        id: SEED_IDS.games.mobaLegends,
        slug: 'moba-legends-5v5',
        title: 'Moba Legends: 5v5!',
        publisher: 'Vizta Games',
        platform: 'mobile',
        category: 'Mobile Games',
        availability: 'Candidate',
        isDemo: false,
        apiApproval: 'None (Candidate)',
        tier: 'Candidate (Google Play Arena 2026 title)',
        prizeLimits: 'Disabled until publisher license & Indian entity terms verified',
        branding: 'Publisher branding rules unreviewed',
        restrictions: 'Candidate only — hosting & tournament join disabled pending publisher approval.',
        evidence: 'https://blog.google/intl/en-in/products/introducing-google-play-arena-indias-ultimate-mobile-gaming-championship/',
      },
      {
        id: SEED_IDS.games.realCricket,
        slug: 'real-cricket',
        title: 'Real Cricket',
        publisher: 'Nautilus Mobile / KRAFTON India',
        platform: 'mobile',
        category: 'Mobile Games',
        availability: 'Candidate',
        isDemo: false,
        apiApproval: 'None (Candidate)',
        tier: 'Candidate (Google Play Arena 2026 title)',
        prizeLimits: 'Disabled until Nautilus Mobile / KRAFTON India community policy review',
        branding: 'Subject to publisher authorization',
        restrictions: 'Candidate only — hosting & tournament join disabled pending publisher approval.',
        evidence: 'https://blog.google/intl/en-in/products/introducing-google-play-arena-indias-ultimate-mobile-gaming-championship/',
      },
      {
        id: SEED_IDS.games.chessCom,
        slug: 'chess-com',
        title: 'Chess.com',
        publisher: 'Chess.com',
        platform: 'mobile',
        category: 'Mobile Games',
        availability: 'Candidate',
        isDemo: false,
        apiApproval: 'Public read-only API exists; commercial tournament API unapproved',
        tier: 'Candidate (Google Play Arena 2026 title)',
        prizeLimits: 'Fair-play anti-engine checks & API terms review required',
        branding: 'Chess.com trademark approval required',
        restrictions: 'Candidate only — hosting & tournament join disabled pending API & policy approval.',
        evidence: 'https://blog.google/intl/en-in/products/introducing-google-play-arena-indias-ultimate-mobile-gaming-championship/',
      },
      {
        id: SEED_IDS.games.eaFcMobile,
        slug: 'ea-sports-fc-mobile',
        title: 'EA SPORTS FC Mobile',
        publisher: 'Electronic Arts',
        platform: 'mobile',
        category: 'Mobile Games',
        availability: 'Candidate',
        isDemo: false,
        apiApproval: 'None (Candidate)',
        tier: 'Candidate (Google Play Arena 2026 title)',
        prizeLimits: 'EA Community Tournament Guidelines & prize caps not yet signed off',
        branding: 'Strict EA Sports IP and club licensing restrictions',
        restrictions: 'Candidate only — hosting & tournament join disabled pending EA licensing review.',
        evidence: 'https://blog.google/intl/en-in/products/introducing-google-play-arena-indias-ultimate-mobile-gaming-championship/',
      },
      {
        id: SEED_IDS.games.valorant,
        slug: 'valorant',
        title: 'VALORANT',
        publisher: 'Riot Games',
        platform: 'pc',
        category: 'PC Games',
        availability: 'Under review',
        isDemo: false,
        apiApproval: 'Riot Developer Portal RSO/Tournament API review in progress',
        tier: 'Under review (Community Competition Guidelines)',
        prizeLimits: 'Riot community prize pool & sponsor category restrictions under review',
        branding: 'Must include Riot Games non-affiliation disclaimer',
        restrictions: 'Under review — PC tournament creation & registration locked until API & legal approval.',
        evidence: 'https://developer.riotgames.com/',
      },
      {
        id: SEED_IDS.games.pubgPc,
        slug: 'pubg-battlegrounds',
        title: 'PUBG: BATTLEGROUNDS',
        publisher: 'KRAFTON',
        platform: 'cross_platform',
        category: 'Console/Cross-Platform Games',
        availability: 'Under review',
        isDemo: false,
        apiApproval: 'PUBG API key scope review pending',
        tier: 'Under review (PC / Console Cross-Platform)',
        prizeLimits: 'KRAFTON community guidelines review pending',
        branding: 'No official championship branding allowed',
        restrictions: 'Under review — disabled for India region until review completes.',
        evidence: 'https://documentation.pubg.com/',
      },
      {
        id: SEED_IDS.games.apexBlocked,
        slug: 'apex-legends-sample',
        title: 'Apex Legends (Regional Hold Sample)',
        publisher: 'Electronic Arts / Respawn',
        platform: 'console',
        category: 'Console/Cross-Platform Games',
        availability: 'Unavailable',
        isDemo: false,
        apiApproval: 'Not available for third-party community automation',
        tier: 'Blocked / Unavailable in IN MVP',
        prizeLimits: 'Not permitted on platform',
        branding: 'Not permitted',
        restrictions: 'Unavailable — no India server/community tournament license approved.',
        evidence: 'https://www.ea.com/games/apex-legends/community-tournament-guidelines',
      },
      {
        id: SEED_IDS.games.pilotSandbox,
        slug: 'khelsetu-pilot-arena',
        title: 'KhelSetu Pilot Arena (Demo Sandbox)',
        publisher: 'KhelSetu Internal Sandbox',
        platform: 'mobile',
        category: 'Mobile Games',
        availability: 'Available',
        isDemo: true,
        apiApproval: 'Internal Sandbox Manual Reporting (Demo Only)',
        tier: 'Internal Pilot Sandbox — Non-Commercial Testing Only',
        prizeLimits: 'Non-cash recognition / commitment tracking only; zero entry fees or wallets',
        branding: 'Clearly marked [DEMO DATA] internal test title',
        restrictions: 'Demo sandbox title used to verify end-to-end tournament, dispute, and ranking flows.',
        evidence: 'internal://docs/india-game-permissions#pilot-sandbox',
      },
    ];

    for (const g of games) {
      await tx.query(
        `INSERT INTO games (id, slug, title, publisher, platform, category, is_demo_data)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [g.id, g.slug, g.title, g.publisher, g.platform, g.category, g.isDemo],
      );

      await tx.query(
        `INSERT INTO game_policy_reviews (
           id, game_id, region_code, availability_state, publisher, api_approval,
           tournament_license_tier, prize_sponsor_limits, branding_streaming_rules,
           allowed_territory, required_disclaimer, evidence_link, reviewer_id,
           review_date, expiry_date, restrictions
         ) VALUES (
           gen_random_uuid(), $1, 'IN', $2, $3, $4,
           $5, $6, $7,
           'IN', 'Community event — not affiliated with or endorsed by the game publisher.', $8, $9,
           NOW(), $10, $11
         )`,
        [
          g.id,
          g.availability,
          g.publisher,
          g.apiApproval,
          g.tier,
          g.prizeLimits,
          g.branding,
          g.evidence,
          SEED_IDS.users.admin,
          g.availability === 'Available' ? '2027-06-01T00:00:00.000Z' : null,
          g.restrictions,
        ],
      );
    }

    // Seed Modes
    const modes = [
      { id: SEED_IDS.modes.bgmiSquad, gameId: SEED_IDS.games.bgmi, slug: 'classic-squad', name: 'Classic Squad (TPP)', format: 'team', teamSize: 4, subs: 1 },
      { id: SEED_IDS.modes.freeFireSquad, gameId: SEED_IDS.games.freeFireMax, slug: 'clash-squad', name: 'Clash Squad 4v4', format: 'team', teamSize: 4, subs: 1 },
      { id: SEED_IDS.modes.moba5v5, gameId: SEED_IDS.games.mobaLegends, slug: '5v5-draft', name: '5v5 Tournament Draft', format: 'team', teamSize: 5, subs: 1 },
      { id: SEED_IDS.modes.realCricket1v1, gameId: SEED_IDS.games.realCricket, slug: '1v1-5-overs', name: '1v1 Quick 5-Over', format: 'solo', teamSize: 1, subs: 0 },
      { id: SEED_IDS.modes.chessRapid1v1, gameId: SEED_IDS.games.chessCom, slug: 'rapid-10-0', name: '10+0 Rapid Swiss/KO', format: 'solo', teamSize: 1, subs: 0 },
      { id: SEED_IDS.modes.eaFc1v1, gameId: SEED_IDS.games.eaFcMobile, slug: '1v1-h2h', name: '1v1 Head-to-Head', format: 'solo', teamSize: 1, subs: 0 },
      { id: SEED_IDS.modes.valorant5v5, gameId: SEED_IDS.games.valorant, slug: '5v5-standard', name: '5v5 Tournament Mode', format: 'team', teamSize: 5, subs: 1 },
      { id: SEED_IDS.modes.pubgDuo, gameId: SEED_IDS.games.pubgPc, slug: 'fpp-duo', name: 'FPP Duo', format: 'team', teamSize: 2, subs: 0 },
      { id: SEED_IDS.modes.apexTrio, gameId: SEED_IDS.games.apexBlocked, slug: 'trios', name: 'Trios Custom Lobby', format: 'team', teamSize: 3, subs: 0 },
      { id: SEED_IDS.modes.pilotDuel1v1, gameId: SEED_IDS.games.pilotSandbox, slug: '1v1-duel', name: '1v1 Duel (Demo)', format: 'solo', teamSize: 1, subs: 0 },
      { id: SEED_IDS.modes.pilotSquad4v4, gameId: SEED_IDS.games.pilotSandbox, slug: '4v4-squad', name: '4v4 Squad Scrim (Demo)', format: 'team', teamSize: 4, subs: 1 },
    ];

    for (const m of modes) {
      await tx.query(
        `INSERT INTO game_modes (id, game_id, slug, name, format, team_size, max_substitutes)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [m.id, m.gameId, m.slug, m.name, m.format, m.teamSize, m.subs],
      );
    }

    // Seed versioned game configurations
    await tx.query(
      `INSERT INTO game_config_versions (
         id, game_id, mode_id, version_number, platform, region_code, format,
         roster_size, max_substitutes, maps_or_settings, scoring_rules, tie_breaks,
         match_format, default_capacity, eligibility_rules, no_show_policy,
         result_method, evidence_rules, dispute_deadline_minutes,
         permitted_formats, branding_rules, prize_restrictions, required_disclaimer, review_date
       ) VALUES (
         $1, $2, $3, 1, 'mobile', 'IN', 'solo',
         1, 0, '{"lobby":"Demo Arena Map 1","server":"Mumbai-IN"}'::jsonb,
         '{"win_condition":"Best of 3 rounds"}'::jsonb,
         '["Head-to-head","Seed priority"]'::jsonb,
         'Bo3 Single Elimination', 16,
         '{"min_age":16,"region":"IN","account_status":"self_reported_or_verified"}'::jsonb,
         '10-minute grace period after scheduled match start before forfeit',
         'Dual-side manual result confirmation with screenshot evidence on dispute',
         'Post-match end-screen screenshot showing both handles and final score',
         30, '["single_elimination"]'::jsonb,
         'Demo Sandbox branding only', 'Non-custodial commitment display only; no entry fees',
         'Demo sandbox event for pilot testing only.', NOW()
       )`,
      [SEED_IDS.configs.pilotDuelV1, SEED_IDS.games.pilotSandbox, SEED_IDS.modes.pilotDuel1v1],
    );

    await tx.query(
      `INSERT INTO game_config_versions (
         id, game_id, mode_id, version_number, platform, region_code, format,
         roster_size, max_substitutes, maps_or_settings, scoring_rules, tie_breaks,
         match_format, default_capacity, eligibility_rules, no_show_policy,
         result_method, evidence_rules, dispute_deadline_minutes,
         permitted_formats, branding_rules, prize_restrictions, required_disclaimer, review_date
       ) VALUES (
         $1, $2, $3, 1, 'mobile', 'IN', 'team',
         4, 1, '{"lobby":"Demo Squad Map","server":"Mumbai-IN"}'::jsonb,
         '{"win_condition":"Best of 3 maps"}'::jsonb,
         '["Map differential","Round differential"]'::jsonb,
         'Bo3 Single Elimination', 16,
         '{"min_age":16,"region":"IN","locked_roster":true}'::jsonb,
         '10-minute grace period after scheduled match start',
         'Team captain manual result confirmation with screenshot evidence',
         'Full scoreboard screenshot with all 8 players visible',
         30, '["single_elimination"]'::jsonb,
         'Demo Sandbox branding only', 'Non-custodial commitment display only; no entry fees',
         'Demo sandbox event for pilot testing only.', NOW()
       )`,
      [SEED_IDS.configs.pilotSquadV1, SEED_IDS.games.pilotSandbox, SEED_IDS.modes.pilotSquad4v4],
    );

    await tx.query(
      `INSERT INTO game_config_versions (
         id, game_id, mode_id, version_number, platform, region_code, format,
         roster_size, max_substitutes, maps_or_settings, scoring_rules, tie_breaks,
         match_format, default_capacity, eligibility_rules, no_show_policy,
         result_method, evidence_rules, dispute_deadline_minutes,
         permitted_formats, branding_rules, prize_restrictions, required_disclaimer, review_date
       ) VALUES (
         $1, $2, $3, 1, 'mobile', 'IN', 'team',
         4, 1, '{"maps":["Erangel","Miramar","Sanhok"],"perspective":"TPP"}'::jsonb,
         '{"note":"Placement + finish points reference; disabled until publisher approval"}'::jsonb,
         '["WWCD","Placement Points","Finish Points"]'::jsonb,
         'Single Elimination (Locked until Approved)', 16,
         '{"min_age":16,"region":"IN","requires_publisher_approval":true}'::jsonb,
         '10-minute lobby check-in cutoff',
         'Manual lobby screenshot pending publisher API',
         'Full match result screen showing team tags and placement',
         45, '["single_elimination"]'::jsonb,
         'KRAFTON India Esports guidelines required', 'No prizes permitted while Candidate',
         'BGMI is a Candidate title; events disabled until approved.', NOW()
       )`,
      [SEED_IDS.configs.bgmiSquadV1, SEED_IDS.games.bgmi, SEED_IDS.modes.bgmiSquad],
    );

    // Seed Player Game Accounts across all verification statuses for honest UI display
    await tx.query(
      `INSERT INTO player_game_accounts (id, user_id, game_id, platform, in_game_handle, in_game_uid, verification_status, review_note)
       VALUES
         (gen_random_uuid(), $1, $2, 'mobile', 'KiteIN_Pilot', 'PLT-1001', 'manually_reviewed', 'Verified for pilot testing'),
         (gen_random_uuid(), $1, $3, 'mobile', 'KiteBGMI', '5123498761', 'self_reported', 'Awaiting publisher API integration'),
         (gen_random_uuid(), $4, $2, 'mobile', 'Valkyrie_Pilot', 'PLT-1002', 'manually_reviewed', 'Verified for pilot testing')`,
      [SEED_IDS.users.player1, SEED_IDS.games.pilotSandbox, SEED_IDS.games.bgmi, SEED_IDS.users.player2],
    );

    // Seed Host Profile & Approved Application for host1
    await tx.query(
      `INSERT INTO host_applications (
         id, user_id, organization_name, region_code, experience_summary,
         contact_channel, accepted_host_rules, status, reviewer_id, review_reason, reviewed_at
       ) VALUES (
         gen_random_uuid(), $1, 'Deccan Grassroots Org (Demo)', 'IN',
         'Organized 12 college & community mobile brackets across Pune and Bengaluru with documented rulebooks.',
         'ops@deccan-demo.example', TRUE, 'approved', $2, 'Demo organizer approved for pilot sandbox testing.', NOW()
       )`,
      [SEED_IDS.users.host1, SEED_IDS.users.admin],
    );

    await tx.query(
      `INSERT INTO host_profiles (id, user_id, organization_name, region_code, rank_status, accepted_host_rules_at)
       VALUES ($1, $2, 'Deccan Grassroots Org (Demo)', 'IN', 'provisional', NOW())`,
      [SEED_IDS.hostProfiles.host1, SEED_IDS.users.host1],
    );

    // Seed a Team (Mumbai Strikers)
    await tx.query(
      `INSERT INTO teams (id, name, tag, game_id, mode_id, region_code, preferred_language, skill_band, recruiting_open, captain_user_id)
       VALUES ($1, 'Mumbai Strikers (Demo)', 'MUM', $2, $3, 'IN', 'Hindi/English', 'advanced', TRUE, $4)`,
      [SEED_IDS.teams.mumbaiStrikers, SEED_IDS.games.pilotSandbox, SEED_IDS.modes.pilotSquad4v4, SEED_IDS.users.player1],
    );

    await tx.query(
      `INSERT INTO team_memberships (id, team_id, user_id, role, status, invited_by_user_id, joined_at)
       VALUES
         (gen_random_uuid(), $1, $2, 'captain', 'active', $2, NOW()),
         (gen_random_uuid(), $1, $3, 'starter', 'active', $2, NOW())`,
      [SEED_IDS.teams.mumbaiStrikers, SEED_IDS.users.player1, SEED_IDS.users.player2],
    );

    // Seed Completed 8-player Pilot Tournament #1 with verified results & Host League snapshot
    await tx.query(
      `INSERT INTO tournaments (
         id, title, game_id, mode_id, game_config_version_id, host_id,
         region_code, season, format, bracket_format, status, skill_band, capacity,
         starts_at, registration_deadline, check_in_opens_at, check_in_closes_at,
         timezone, rules_summary, rules_locked_at, is_demo_data
       ) VALUES (
         $1, 'KhelSetu Pilot Open #1 (Demo)', $2, $3, $4, $5,
         'IN', '2026-S1', 'solo', 'single_elimination', 'completed', 'open', 16,
         $6, $6, $6, $6, 'Asia/Kolkata',
         'Bo3 single elimination. Check in 30 mins prior. Upload match screenshot if disputed.',
         $6, TRUE
       )`,
      [
        SEED_IDS.tournaments.pilotOpen1Completed,
        SEED_IDS.games.pilotSandbox,
        SEED_IDS.modes.pilotDuel1v1,
        SEED_IDS.configs.pilotDuelV1,
        SEED_IDS.hostProfiles.host1,
        pastStart,
      ],
    );

    const placements = [
      { userId: SEED_IDS.users.player1, name: 'Aarav "Kite" Sharma (Demo)', placement: 1, matches: 3 },
      { userId: SEED_IDS.users.player8, name: 'Zoya "Astra" Khan (Demo)', placement: 2, matches: 3 },
      { userId: SEED_IDS.users.player2, name: 'Diya "Valkyrie" Nair (Demo)', placement: 3, matches: 2 },
      { userId: SEED_IDS.users.player4, name: 'Ananya "Flux" Rao (Demo)', placement: 4, matches: 2 },
      { userId: SEED_IDS.users.player3, name: 'Kabir "Saffron" Mehta (Demo)', placement: 5, matches: 1 },
      { userId: SEED_IDS.users.player5, name: 'Vikram "Bison" Singh (Demo)', placement: 6, matches: 1 },
      { userId: SEED_IDS.users.player6, name: 'Meera "Drift" Iyer (Demo)', placement: 7, matches: 1 },
      { userId: SEED_IDS.users.player7, name: 'Rohan "Pulse" Das (Demo)', placement: 8, matches: 1 },
    ];

    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      const entryId = `88888888-8888-4888-8888-88888888880${i + 1}`;
      await tx.query(
        `INSERT INTO tournament_entries (id, tournament_id, entrant_type, user_id, display_name, seed, status, checked_in_at)
         VALUES ($1, $2, 'solo', $3, $4, $5, 'checked_in', $6)`,
        [entryId, SEED_IDS.tournaments.pilotOpen1Completed, p.userId, p.name, i + 1, pastStart],
      );
      await tx.query(
        `INSERT INTO entry_members (id, tournament_id, entry_id, user_id, role, checked_in)
         VALUES (gen_random_uuid(), $1, $2, $3, 'solo', TRUE)`,
        [SEED_IDS.tournaments.pilotOpen1Completed, entryId, p.userId],
      );

      const score = computeEventScore({
        placement: p.placement,
        verifiedEntries: 8,
        isFinalized: true,
        isDisqualified: false,
      });
      const season = computePlayerSeasonScore([score.eventScore]);

      await tx.query(
        `INSERT INTO player_results (
           id, tournament_id, entry_id, user_id, game_id, mode_id, platform,
           region_code, season, placement, verified_entries_count, verified_matches_count,
           event_points, formula_version, is_finalized, is_disqualified, finalized_at
         ) VALUES (
           gen_random_uuid(), $1, $2, $3, $4, $5, 'mobile',
           'IN', '2026-S1', $6, 8, $7, $8, $9, TRUE, FALSE, NOW()
         )`,
        [
          SEED_IDS.tournaments.pilotOpen1Completed,
          entryId,
          p.userId,
          SEED_IDS.games.pilotSandbox,
          SEED_IDS.modes.pilotDuel1v1,
          p.placement,
          p.matches,
          score.eventScore,
          PLAYER_LEADERBOARD_FORMULA_VERSION,
        ],
      );

      await tx.query(
        `INSERT INTO player_rating_snapshots (
           id, user_id, game_id, mode_id, platform, region_code, season,
           season_score, verified_events_count, verified_matches_count, counted_events_count, formula_version
         ) VALUES (
           gen_random_uuid(), $1, $2, $3, 'mobile', 'IN', '2026-S1',
           $4, 1, $5, 1, $6
         )`,
        [
          p.userId,
          SEED_IDS.games.pilotSandbox,
          SEED_IDS.modes.pilotDuel1v1,
          season.seasonScore,
          p.matches,
          PLAYER_LEADERBOARD_FORMULA_VERSION,
        ],
      );
    }

    // Seed Host Feedback & Provisional Host League Snapshot
    const feedbackUsers = [
      { userId: SEED_IDS.users.player1, rating: 5, fair: 5, comm: 5 },
      { userId: SEED_IDS.users.player2, rating: 4, fair: 5, comm: 4 },
      { userId: SEED_IDS.users.player3, rating: 5, fair: 4, comm: 5 },
      { userId: SEED_IDS.users.player4, rating: 4, fair: 4, comm: 4 },
      { userId: SEED_IDS.users.player8, rating: 5, fair: 5, comm: 4 },
    ];
    for (const f of feedbackUsers) {
      await tx.query(
        `INSERT INTO host_feedback (id, tournament_id, host_id, reviewer_user_id, rating, fairness_score, communication_score, comment, is_eligible)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, 'Smooth check-in and clear match rooms.', TRUE)`,
        [
          SEED_IDS.tournaments.pilotOpen1Completed,
          SEED_IDS.hostProfiles.host1,
          f.userId,
          f.rating,
          f.fair,
          f.comm,
        ],
      );
    }

    const hostScore = computeHostLeagueScore({
      reliabilityScore: 95,
      fairOperationsScore: 92,
      rawSatisfactionSum0to100: (5 + 4 + 5 + 4 + 5) * 20, // 460 across 5 ratings (avg 92)
      validRatingsCount: 5,
      repeatParticipationScore: 70,
      policySafetyScore: 100,
      completedEventsCount: 1,
      uniqueCheckedInParticipants: 8,
    });

    await tx.query(
      `INSERT INTO host_rating_snapshots (
         id, host_id, game_id, region_code, season, rank_status, composite_score,
         reliability_score, fair_operations_score, raw_satisfaction_score,
         smoothed_satisfaction_score, repeat_participation_score, policy_safety_score,
         completed_events_count, unique_checked_in_participants, valid_ratings_count,
         last_change_reason, formula_version
       ) VALUES (
         gen_random_uuid(), $1, $2, 'IN', '2026-S1', $3, $4,
         95, 92, $5, $6, 70, 100,
         1, 8, 5,
         'Provisional score from Pilot Open #1 (8 checked-in participants, 5 verified ratings).', $7
       )`,
      [
        SEED_IDS.hostProfiles.host1,
        SEED_IDS.games.pilotSandbox,
        hostScore.status,
        hostScore.compositeScore,
        hostScore.rawSatisfactionAverage,
        hostScore.smoothedSatisfaction,
        hostScore.formulaVersion,
      ],
    );

    // Seed Upcoming Open Tournament #2 (registration_open)
    await tx.query(
      `INSERT INTO tournaments (
         id, title, game_id, mode_id, game_config_version_id, host_id,
         region_code, season, format, bracket_format, status, skill_band, capacity,
         starts_at, registration_deadline, check_in_opens_at, check_in_closes_at,
         timezone, rules_summary, rules_locked_at, is_demo_data
       ) VALUES (
         $1, 'KhelSetu Pilot Open #2 (Demo)', $2, $3, $4, $5,
         'IN', '2026-S1', 'solo', 'single_elimination', 'registration_open', 'open', 16,
         $6, $7, $8, $9, 'Asia/Kolkata',
         'Free merit-based entry. Single elimination Bo3. Check-in opens 2 hours prior. Report scores honestly with screenshot on conflict.',
         NOW(), TRUE
       )`,
      [
        SEED_IDS.tournaments.pilotOpen2Registration,
        SEED_IDS.games.pilotSandbox,
        SEED_IDS.modes.pilotDuel1v1,
        SEED_IDS.configs.pilotDuelV1,
        SEED_IDS.hostProfiles.host1,
        inTwoDays,
        regDeadline,
        checkInOpen,
        checkInClose,
      ],
    );

    await tx.query(
      `INSERT INTO prize_commitments (
         id, tournament_id, prize_source, total_value_inr_label, eligibility_terms,
         team_split_terms, terms_note, status, updated_by_user_id
       ) VALUES (
         gen_random_uuid(), $1, 'Host Demo Commitment (Non-Monetary / Recognition)',
         'INR 0 (Pilot Badge & Verified Points)',
         'Must complete check-in and finish matches without forfeit/disqualification.',
         '100% to solo winner (no cash/wallet payout in MVP)',
         'MVP displays commitment status only — no deposits, wallets, or payout processing.',
         'planned', $2
       )`,
      [SEED_IDS.tournaments.pilotOpen2Registration, SEED_IDS.users.host1],
    );

    // Seed Curated Learning Resources
    const guides = [
      {
        gameId: SEED_IDS.games.bgmi,
        title: 'BGMI Zone Rotation & Late-Circle Utility Guide',
        summary: 'How Indian competitive IGLs plan early compound splits, vehicle holds, and utility economy in Erangel.',
        body: '1. Land split timing: assign 2 scouts and 2 looters.\n2. Track circle 2->3 hard shifts using ridge priority rather than open-field compounds.\n3. Carry minimum 3 smokes and 2 frags per player entering Zone 5.',
        creator: 'KhelSetu Editorial · Adapted from KRAFTON India Esports Scrim Notes',
        band: 'intermediate',
        tags: ['IGL', 'Rotations', 'Erangel'],
      },
      {
        gameId: SEED_IDS.games.freeFireMax,
        title: 'Free Fire MAX Clash Squad Gloo Wall & Economy Control',
        summary: 'Round-by-round purchase discipline and fast gloo-wall angles for 4v4 Clash Squad brackets.',
        body: '1. Coordinate Round 1 pistol focus fire before splitting angles.\n2. Never force-buy Round 2 after an opening loss; save for full utility Round 3.\n3. Use 360-degree crouch-gloo placement when reviving behind cover.',
        creator: 'KhelSetu Editorial · Community Coaching Desk',
        band: 'beginner',
        tags: ['Clash Squad', 'Economy', 'Utility'],
      },
      {
        gameId: SEED_IDS.games.mobaLegends,
        title: 'Moba Legends 5v5: Turtle Timing & Wave Management',
        summary: 'Syncing mid-lane priority with jungle rotations 20 seconds before Turtle spawns.',
        body: '1. Clear mid wave at 1:40 so your mage can zone river bush.\n2. Roamer checks enemy jungler buff timer to predict retri contests.\n3. Freeze side lanes when ahead to deny gold without overextending.',
        creator: 'KhelSetu Editorial · India MOBA Desk',
        band: 'intermediate',
        tags: ['Macro', 'Objectives', 'Draft'],
      },
      {
        gameId: SEED_IDS.games.realCricket,
        title: 'Real Cricket 5-Over Matchup: Death Bowling Variations',
        summary: 'Mixing yorkers, slower cutters, and field traps in quick-format 1v1 competitive matches.',
        body: '1. Pace-off cutters into the pitch force mishits on leg-side slogs.\n2. Keep deep mid-wicket and long-on back while tempting cover drives.\n3. Avoid predictable full tosses under latency spikes.',
        creator: 'KhelSetu Editorial · Mobile Cricket Lab',
        band: 'beginner',
        tags: ['Bowling', '1v1', 'Mindgames'],
      },
      {
        gameId: SEED_IDS.games.chessCom,
        title: '10+0 Rapid Time Management & Blunder Check Routine',
        summary: 'A practical 3-step candidate move checklist for rapid online tournament brackets.',
        body: '1. Before every move, check opponent checks, captures, and threats (CCT).\n2. Spend up to 25% of your clock on critical middle-game transitions, never on opening theory you know.\n3. Keep 90 seconds on the clock for endgame conversion.',
        creator: 'KhelSetu Editorial · Chess Tactics Group',
        band: 'intermediate',
        tags: ['Time Control', 'Rapid', 'Endgame'],
      },
      {
        gameId: SEED_IDS.games.eaFcMobile,
        title: 'EA SPORTS FC Mobile: Defending Kick-Off & Wing Cutbacks',
        summary: 'Manual jockey spacing and second-defender press timing in H2H tournament play.',
        body: '1. Drop your CDM manually during kick-off runs instead of pulling CBs out of line.\n2. Use second-defender press only to angle wingers toward the touchline.\n3. Switch to manual pass direction for crisp low-driven cutbacks.',
        creator: 'KhelSetu Editorial · Mobile Football Desk',
        band: 'intermediate',
        tags: ['Defense', 'H2H', 'Spacing'],
      },
      {
        gameId: SEED_IDS.games.valorant,
        title: 'VALORANT Default Conditioning & Mid-Round Executions',
        summary: 'Drawing out defender utility before committing to a site hit in 5v5 tournament play.',
        body: '1. Run a 2-1-2 default for the first 35 seconds to gather sentinel trips.\n2. Trade early recon darts for map control rather than blind rushing.\n3. Save one flash + smoke for post-plant crossfires.',
        creator: 'KhelSetu Editorial · Tactical Shooter Guide',
        band: 'advanced',
        tags: ['Macro', 'Utility', 'Post-Plant'],
      },
      {
        gameId: SEED_IDS.games.pilotSandbox,
        title: 'How Match Check-In, Evidence & Dispute Rules Work on KhelSetu',
        summary: 'Step-by-step walkthrough for players and captains entering verified pilot brackets.',
        body: '1. Check in within the tournament check-in window.\n2. Join the assigned match room and screenshot the lobby and end-of-match scoreboard.\n3. Submit honest scores; conflicting reports freeze advancement for moderator review.',
        creator: 'KhelSetu Operations Team',
        band: 'beginner',
        tags: ['Fair Play', 'Evidence', 'Brackets'],
      },
    ];

    for (const guide of guides) {
      await tx.query(
        `INSERT INTO learning_resources (
           id, game_id, title, summary, content_body, creator_attribution,
           skill_band, tags, last_reviewed_at
         ) VALUES (
           gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7::jsonb, NOW()
         )`,
        [
          guide.gameId,
          guide.title,
          guide.summary,
          guide.body,
          guide.creator,
          guide.band,
          JSON.stringify(guide.tags),
        ],
      );
    }

    // Seed initial notification for player1
    await tx.query(
      `INSERT INTO notifications (id, user_id, category, is_essential, title, body, deep_link)
       VALUES (
         gen_random_uuid(), $1, 'system', TRUE,
         'Pilot Open #2 Registration Open',
         'KhelSetu Pilot Open #2 (Demo) is open for solo registration in India (IN).',
         '/tournament/${SEED_IDS.tournaments.pilotOpen2Registration}'
       )`,
      [SEED_IDS.users.player1],
    );

    // Seed initial audit entry
    await tx.query(
      `INSERT INTO audit_log (id, actor_user_id, actor_role, action, entity_type, entity_id, reason, metadata)
       VALUES (
         gen_random_uuid(), $1, 'admin', 'seed.initialized', 'system', 'initial',
         'Initial India-first demo catalog and pilot tournament seeded', '{"region":"IN"}'::jsonb
       )`,
      [SEED_IDS.users.admin],
    );
  });
}
