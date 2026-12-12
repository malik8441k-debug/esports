import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createDbClient, type DbClient } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { SEED_IDS, seedDatabase } from '../src/db/seed.js';
import { processOutboxBatch } from '../src/workers/outbox-processor.js';

async function signInAs(app: FastifyInstance, email: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/signin',
    payload: { email, password: 'DemoPass#2026' },
  });
  expect(res.statusCode).toBe(200);
  return (res.json() as { accessToken: string }).accessToken;
}

describe('KhelSetu API end-to-end integrity suite', () => {
  let db: DbClient;
  let app: FastifyInstance;

  beforeAll(async () => {
    db = await createDbClient({ pgliteDir: 'memory://' });
    await runMigrations(db);
    await seedDatabase(db);
    app = await buildApp({ db });
  });

  afterAll(async () => {
    await app.close();
    await db.close();
  });

  it('blocks tournament creation for Candidate / Under review / Unavailable games', async () => {
    const hostToken = await signInAs(app, 'host1@khelsetu.demo');
    const now = Date.now();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/tournaments',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: {
        title: 'Unauthorized BGMI Bracket Attempt',
        gameId: SEED_IDS.games.bgmi,
        modeId: SEED_IDS.modes.bgmiSquad,
        gameConfigVersionId: SEED_IDS.configs.bgmiSquadV1,
        regionCode: 'IN',
        capacity: 16,
        registrationDeadline: new Date(now + 10 * 3600 * 1000).toISOString(),
        checkInOpensAt: new Date(now + 11 * 3600 * 1000).toISOString(),
        checkInClosesAt: new Date(now + 12 * 3600 * 1000).toISOString(),
        startsAt: new Date(now + 13 * 3600 * 1000).toISOString(),
        rulesSummary: 'Candidate game should be rejected server-side.',
      },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('GAME_NOT_APPROVED_FOR_HOSTING');
  });

  it('enforces capacity under concurrent registration races and prevents duplicate entries', async () => {
    const hostToken = await signInAs(app, 'host1@khelsetu.demo');
    const now = Date.now();

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/tournaments',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: {
        title: 'Race Capacity Check Cup',
        gameId: SEED_IDS.games.pilotSandbox,
        modeId: SEED_IDS.modes.pilotDuel1v1,
        gameConfigVersionId: SEED_IDS.configs.pilotDuelV1,
        regionCode: 'IN',
        capacity: 4,
        registrationDeadline: new Date(now + 10 * 3600 * 1000).toISOString(),
        checkInOpensAt: new Date(now + 11 * 3600 * 1000).toISOString(),
        checkInClosesAt: new Date(now + 12 * 3600 * 1000).toISOString(),
        startsAt: new Date(now + 13 * 3600 * 1000).toISOString(),
        rulesSummary: 'Concurrency test bracket with max 4 capacity.',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const tournamentId = (createRes.json() as { tournament: { id: string } }).tournament.id;

    // Publish & test silent rule edit block
    const pubRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${tournamentId}/publish`,
      headers: { authorization: `Bearer ${hostToken}` },
    });
    expect(pubRes.statusCode).toBe(200);

    const silentEdit = await app.inject({
      method: 'PATCH',
      url: `/api/v1/tournaments/${tournamentId}`,
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { rulesSummary: 'Silently altered rules without notifying players.' },
    });
    expect(silentEdit.statusCode).toBe(400);
    expect(silentEdit.json().error.code).toBe('CHANGE_REASON_REQUIRED');

    // Register 6 distinct players concurrently for capacity 4
    const playerEmails = [
      'player1@khelsetu.demo',
      'player2@khelsetu.demo',
      'player3@khelsetu.demo',
      'player4@khelsetu.demo',
      'player5@khelsetu.demo',
      'player6@khelsetu.demo',
    ];
    const tokens = await Promise.all(playerEmails.map((e) => signInAs(app, e)));

    const responses = await Promise.all(
      tokens.map((tok) =>
        app.inject({
          method: 'POST',
          url: `/api/v1/tournaments/${tournamentId}/register`,
          headers: { authorization: `Bearer ${tok}` },
          payload: {},
        }),
      ),
    );

    const successes = responses.filter((r) => r.statusCode === 201);
    const fullRejections = responses.filter((r) => r.statusCode === 409);
    expect(successes).toHaveLength(4);
    expect(fullRejections).toHaveLength(2);

    // Also verify duplicate registration rejection for an already registered player on another open event
    const dupRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${SEED_IDS.tournaments.pilotOpen2Registration}/register`,
      headers: { authorization: `Bearer ${tokens[0]}` },
      payload: {},
    });
    expect(dupRes.statusCode).toBe(201);

    const dupSecond = await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${SEED_IDS.tournaments.pilotOpen2Registration}/register`,
      headers: { authorization: `Bearer ${tokens[0]}` },
      payload: {},
    });
    expect(dupSecond.statusCode).toBe(409);
    expect(dupSecond.json().error.code).toBe('DUPLICATE_REGISTRATION');
  });

  it('completes full host -> bracket with byes -> conflict dispute freeze -> moderator resolution -> finalization', async () => {
    // 1. New player applies to host -> unauthorized self-approval fails -> admin approves
    const applicantSignUp = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: {
        email: 'newhost@khelsetu.demo',
        password: 'StrongPassword#26',
        displayName: 'NewCommunityHost',
        regionCode: 'IN',
        ageYears: 22,
        guardianConsentConfirmed: true,
      },
    });
    expect(applicantSignUp.statusCode).toBe(201);
    const applicantToken = (applicantSignUp.json() as { accessToken: string }).accessToken;

    const applyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/hosts/apply',
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: {
        organizationName: 'Jaipur Grassroots Cup',
        regionCode: 'IN',
        experienceSummary: 'Organized 5 campus brackets in Jaipur with strict fair-play rules.',
        contactChannel: 'ops@jaipur.example',
        acceptedHostRules: true,
      },
    });
    expect(applyRes.statusCode).toBe(201);
    const applicationId = (applyRes.json() as { application: { id: string } }).application.id;

    // Player cannot self-approve
    const unauthApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/host-applications/${applicationId}/decide`,
      headers: { authorization: `Bearer ${applicantToken}` },
      payload: { status: 'approved', reason: 'Trying to self approve' },
    });
    expect(unauthApprove.statusCode).toBe(403);

    const adminToken = await signInAs(app, 'admin@khelsetu.demo');
    const modToken = await signInAs(app, 'mod@khelsetu.demo');

    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/host-applications/${applicationId}/decide`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { status: 'approved', reason: 'Verified community organizer history.' },
    });
    expect(approveRes.statusCode).toBe(200);

    // Refresh token / re-signin so role reflects host
    const hostToken = await signInAs(app, 'host1@khelsetu.demo');
    const now = Date.now();

    // 2. Host creates tournament for Approved sandbox title
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/tournaments',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: {
        title: 'End-to-End 5-Player Bye & Dispute Cup',
        gameId: SEED_IDS.games.pilotSandbox,
        modeId: SEED_IDS.modes.pilotDuel1v1,
        gameConfigVersionId: SEED_IDS.configs.pilotDuelV1,
        regionCode: 'IN',
        capacity: 8,
        registrationDeadline: new Date(now + 10 * 3600 * 1000).toISOString(),
        checkInOpensAt: new Date(now + 11 * 3600 * 1000).toISOString(),
        checkInClosesAt: new Date(now + 12 * 3600 * 1000).toISOString(),
        startsAt: new Date(now + 13 * 3600 * 1000).toISOString(),
        rulesSummary: 'Single elimination Bo3 with screenshot verification on disputes.',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const tid = (createRes.json() as { tournament: { id: string } }).tournament.id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${tid}/publish`,
      headers: { authorization: `Bearer ${hostToken}` },
    });

    // 3. Register & check-in 5 players (generates Round 1 with 3 byes + 1 match!)
    const pTokens = await Promise.all([
      signInAs(app, 'player1@khelsetu.demo'),
      signInAs(app, 'player2@khelsetu.demo'),
      signInAs(app, 'player3@khelsetu.demo'),
      signInAs(app, 'player4@khelsetu.demo'),
      signInAs(app, 'player5@khelsetu.demo'),
    ]);

    const entryIds: string[] = [];
    for (const tok of pTokens) {
      const reg = await app.inject({
        method: 'POST',
        url: `/api/v1/tournaments/${tid}/register`,
        headers: { authorization: `Bearer ${tok}` },
        payload: {},
      });
      expect(reg.statusCode).toBe(201);
      entryIds.push((reg.json() as { entry: { id: string } }).entry.id);
    }

    await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${tid}/transition`,
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { nextStatus: 'check_in' },
    });

    for (const tok of pTokens) {
      const ci = await app.inject({
        method: 'POST',
        url: `/api/v1/tournaments/${tid}/check-in`,
        headers: { authorization: `Bearer ${tok}` },
        payload: {},
      });
      expect(ci.statusCode).toBe(200);
    }

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${tid}/transition`,
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { nextStatus: 'live' },
    });
    expect(startRes.statusCode).toBe(200);

    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/tournaments/${tid}`,
    });
    const detail = detailRes.json() as {
      matches: {
        id: string;
        round_number: number;
        entry_a_id: string | null;
        entry_b_id: string | null;
        status: string;
        is_frozen: boolean;
      }[];
    };

    const r1Ready = detail.matches.find((m) => m.round_number === 1 && m.status === 'ready')!;
    expect(r1Ready).toBeDefined();

    // Map entry_id to player token
    const tokenByEntry = new Map<string, string>();
    entryIds.forEach((eid, idx) => tokenByEntry.set(eid, pTokens[idx]));

    // 4. Conflicting reports on R1 ready match -> must freeze match & open dispute!
    const repA = await app.inject({
      method: 'POST',
      url: `/api/v1/matches/${r1Ready.id}/report`,
      headers: { authorization: `Bearer ${tokenByEntry.get(r1Ready.entry_a_id!)!}` },
      payload: { reportedWinnerEntryId: r1Ready.entry_a_id!, scoreSummary: '2-0' },
    });
    expect(repA.statusCode).toBe(200);
    expect(repA.json().resolution).toBe('awaiting_opponent');

    // Duplicate report by same side rejected
    const dupRepA = await app.inject({
      method: 'POST',
      url: `/api/v1/matches/${r1Ready.id}/report`,
      headers: { authorization: `Bearer ${tokenByEntry.get(r1Ready.entry_a_id!)!}` },
      payload: { reportedWinnerEntryId: r1Ready.entry_a_id!, scoreSummary: '2-0' },
    });
    expect(dupRepA.statusCode).toBe(409);

    // Conflicting report from side B
    const repB = await app.inject({
      method: 'POST',
      url: `/api/v1/matches/${r1Ready.id}/report`,
      headers: { authorization: `Bearer ${tokenByEntry.get(r1Ready.entry_b_id!)!}` },
      payload: { reportedWinnerEntryId: r1Ready.entry_b_id!, scoreSummary: '2-1' },
    });
    expect(repB.statusCode).toBe(200);
    expect(repB.json().resolution).toBe('conflicting_dispute_opened');
    expect(repB.json().isFrozen).toBe(true);
    const disputeId = repB.json().disputeId as string;

    // Cannot finalize while dispute is frozen!
    const prematureFinalize = await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${tid}/finalize`,
      headers: { authorization: `Bearer ${hostToken}` },
    });
    expect(prematureFinalize.statusCode).toBe(409);

    // 5. Moderator resolves dispute -> unfreezes & advances winner; both reports remain preserved
    const resolveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/disputes/${disputeId}/resolve`,
      headers: { authorization: `Bearer ${modToken}` },
      payload: {
        winnerEntryId: r1Ready.entry_a_id!,
        ruleApplied: 'Rule 3.1: Verified end-of-match lobby screenshot',
        decisionReason: 'Evidence confirms Side A won maps 1 and 2.',
        evidenceReference: 'match_reports + scoreboard timestamp',
        appealDeadlineHours: 48,
      },
    });
    expect(resolveRes.statusCode).toBe(200);

    // Complete remaining Round 2 & Final matches via matching reports
    const playMatchAgreed = async (matchId: string) => {
      const tDetail = (
        await app.inject({ method: 'GET', url: `/api/v1/tournaments/${tid}` })
      ).json() as {
        matches: { id: string; entry_a_id: string; entry_b_id: string; status: string }[];
      };
      const match = tDetail.matches.find((m) => m.id === matchId)!;
      expect(match.status).toBe('ready');

      await app.inject({
        method: 'POST',
        url: `/api/v1/matches/${match.id}/report`,
        headers: { authorization: `Bearer ${tokenByEntry.get(match.entry_a_id)!}` },
        payload: { reportedWinnerEntryId: match.entry_a_id, scoreSummary: '2-0' },
      });
      const confirm = await app.inject({
        method: 'POST',
        url: `/api/v1/matches/${match.id}/report`,
        headers: { authorization: `Bearer ${tokenByEntry.get(match.entry_b_id)!}` },
        payload: { reportedWinnerEntryId: match.entry_a_id, scoreSummary: '2-0' },
      });
      expect(confirm.json().resolution).toBe('auto_confirmed');
    };

    const afterR1 = (
      await app.inject({ method: 'GET', url: `/api/v1/tournaments/${tid}` })
    ).json() as { matches: { id: string; round_number: number; status: string }[] };
    for (const m of afterR1.matches.filter((x) => x.round_number === 2)) {
      await playMatchAgreed(m.id);
    }

    const afterR2 = (
      await app.inject({ method: 'GET', url: `/api/v1/tournaments/${tid}` })
    ).json() as { matches: { id: string; round_number: number; status: string }[] };
    const finalMatch = afterR2.matches.find((x) => x.round_number === 3)!;
    await playMatchAgreed(finalMatch.id);

    // 6. Finalize tournament -> computes standings & Host League
    const finRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${tid}/finalize`,
      headers: { authorization: `Bearer ${hostToken}` },
    });
    expect(finRes.statusCode).toBe(200);
    expect(finRes.json().finalizedPlayersCount).toBe(5);

    // Verify both original conflicting match_reports are still intact (not overwritten)
    const preservedReports = await db.query(
      'SELECT * FROM match_reports WHERE match_id = $1',
      [r1Ready.id],
    );
    expect(preservedReports.rows).toHaveLength(2);

    // Verify append-only audit_log trigger blocks mutations
    await expect(
      db.query("UPDATE audit_log SET reason = 'tamper' WHERE entity_id = $1", [disputeId]),
    ).rejects.toThrow(/append-only/);
  });

  it('enforces privacy controls, user blocks, two-person staff approvals, and outbox processing', async () => {
    const p2Token = await signInAs(app, 'player2@khelsetu.demo');
    const p3Token = await signInAs(app, 'player3@khelsetu.demo');
    const adminToken = await signInAs(app, 'admin@khelsetu.demo');
    const modToken = await signInAs(app, 'mod@khelsetu.demo');

    // Player 3 sets profile to private and disables scouting
    const privRes = await app.inject({
      method: 'PATCH',
      url: '/api/v1/me/privacy',
      headers: { authorization: `Bearer ${p3Token}` },
      payload: { profileVisibility: 'private', scoutingDiscoverable: false },
    });
    expect(privRes.statusCode).toBe(200);

    // Player 2 cannot view Player 3's private passport
    const viewPriv = await app.inject({
      method: 'GET',
      url: `/api/v1/players/${SEED_IDS.users.player3}`,
      headers: { authorization: `Bearer ${p2Token}` },
    });
    expect(viewPriv.statusCode).toBe(403);
    expect(viewPriv.json().error.code).toBe('PROFILE_PRIVATE');

    // Player 3 is excluded from teammate discovery
    const discover = await app.inject({
      method: 'GET',
      url: '/api/v1/teams/discover/players',
      headers: { authorization: `Bearer ${p2Token}` },
    });
    const ids = (discover.json() as { players: { id: string }[] }).players.map((p) => p.id);
    expect(ids).not.toContain(SEED_IDS.users.player3);

    // Client cannot forge game account verification status
    const acctRes = await app.inject({
      method: 'POST',
      url: '/api/v1/me/game-accounts',
      headers: { authorization: `Bearer ${p2Token}` },
      payload: {
        gameId: SEED_IDS.games.bgmi,
        platform: 'mobile',
        inGameHandle: 'ValkyrieBGMI',
      },
    });
    expect(acctRes.statusCode).toBe(200);
    expect(acctRes.json().gameAccount.verification_status).toBe('self_reported');

    // Two-person approval required for ranking_reset; initiator cannot self-approve
    const sanctionInit = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/sanctions',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        targetUserId: SEED_IDS.users.player7,
        actionType: 'ranking_reset',
        reason: 'Confirmed boosting violation in test',
      },
    });
    expect(sanctionInit.statusCode).toBe(202);
    const approvalId = (sanctionInit.json() as { approval: { id: string } }).approval.id;

    const selfApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/two-person-approvals/${approvalId}/review`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { decision: 'approved', reason: 'Same admin trying to double approve' },
    });
    expect(selfApprove.statusCode).toBe(403);
    expect(selfApprove.json().error.code).toBe('SECOND_REVIEWER_REQUIRED');

    const secondApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/two-person-approvals/${approvalId}/review`,
      headers: { authorization: `Bearer ${modToken}` },
      payload: { decision: 'approved', reason: 'Second reviewer confirmed violation evidence.' },
    });
    expect(secondApprove.statusCode).toBe(200);
    expect(secondApprove.json().approval.status).toBe('approved');

    // Outbox batch processing executes cleanly
    const outbox = await processOutboxBatch(db, 100);
    expect(outbox.processed).toBeGreaterThan(0);
    expect(outbox.failed).toBe(0);
  });

  it('enforces minor guardian consent, team roster rules, signed evidence upload, and DPDP export/deletion', async () => {
    // 1. Minor without guardian consent blocked
    const minorBlocked = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: {
        email: 'minor16@khelsetu.demo',
        password: 'StrongPassword#26',
        displayName: 'MinorPlayer16',
        regionCode: 'IN',
        ageYears: 16,
        guardianConsentConfirmed: false,
      },
    });
    expect(minorBlocked.statusCode).toBe(400);
    expect(minorBlocked.json().error.code).toBe('GUARDIAN_CONSENT_REQUIRED');

    // Minor with guardian consent succeeds
    const minorOk = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: {
        email: 'minor16@khelsetu.demo',
        password: 'StrongPassword#26',
        displayName: 'MinorPlayer16',
        regionCode: 'IN',
        ageYears: 16,
        guardianConsentConfirmed: true,
      },
    });
    expect(minorOk.statusCode).toBe(201);
    const minorToken = (minorOk.json() as { accessToken: string }).accessToken;

    // 2. Signed evidence upload + scan via outbox
    const signUpload = await app.inject({
      method: 'POST',
      url: '/api/v1/evidence/sign-upload',
      headers: { authorization: `Bearer ${minorToken}` },
      payload: { mimeType: 'image/png', byteSize: 16 },
    });
    expect(signUpload.statusCode).toBe(201);
    const { assetId, uploadUrl } = signUpload.json() as { assetId: string; uploadUrl: string };

    const putUpload = await app.inject({
      method: 'PUT',
      url: uploadUrl,
      headers: { authorization: `Bearer ${minorToken}` },
      payload: { base64Content: Buffer.from('fake-png-bytes-ok').toString('base64') },
    });
    expect(putUpload.statusCode).toBe(200);

    await processOutboxBatch(db, 20);
    const getEvidence = await app.inject({
      method: 'GET',
      url: `/api/v1/evidence/${assetId}`,
      headers: { authorization: `Bearer ${minorToken}` },
    });
    expect(getEvidence.statusCode).toBe(200);
    expect(getEvidence.json().asset.scan_status).toBe('clean');

    // 3. Team roster size enforcement & roster history preservation
    const p1Token = await signInAs(app, 'player1@khelsetu.demo');
    const hostToken = await signInAs(app, 'host1@khelsetu.demo');
    const now = Date.now();
    const squadEvent = await app.inject({
      method: 'POST',
      url: '/api/v1/tournaments',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: {
        title: 'Squad Roster Validation Cup',
        gameId: SEED_IDS.games.pilotSandbox,
        modeId: SEED_IDS.modes.pilotSquad4v4,
        gameConfigVersionId: SEED_IDS.configs.pilotSquadV1,
        regionCode: 'IN',
        capacity: 8,
        registrationDeadline: new Date(now + 10 * 3600 * 1000).toISOString(),
        checkInOpensAt: new Date(now + 11 * 3600 * 1000).toISOString(),
        checkInClosesAt: new Date(now + 12 * 3600 * 1000).toISOString(),
        startsAt: new Date(now + 13 * 3600 * 1000).toISOString(),
        rulesSummary: '4v4 squad event enforcing min 4 starters.',
      },
    });
    const squadTid = (squadEvent.json() as { tournament: { id: string } }).tournament.id;
    await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${squadTid}/publish`,
      headers: { authorization: `Bearer ${hostToken}` },
    });

    // Mumbai Strikers has only 2 active players, while 4v4 requires 4 -> rejected!
    const undersizedReg = await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${squadTid}/register`,
      headers: { authorization: `Bearer ${p1Token}` },
      payload: { teamId: SEED_IDS.teams.mumbaiStrikers },
    });
    expect(undersizedReg.statusCode).toBe(400);
    expect(undersizedReg.json().error.code).toBe('INVALID_ROSTER_SIZE');

    // 4. DPDP data export and account deletion
    const exportRes = await app.inject({
      method: 'GET',
      url: '/api/v1/me/export',
      headers: { authorization: `Bearer ${minorToken}` },
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.json().account.email).toBe('minor16@khelsetu.demo');

    const delRes = await app.inject({
      method: 'DELETE',
      url: '/api/v1/me',
      headers: { authorization: `Bearer ${minorToken}` },
    });
    expect(delRes.statusCode).toBe(200);

    const postDeleteMe = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { authorization: `Bearer ${minorToken}` },
    });
    expect(postDeleteMe.statusCode).toBe(403);
  });

  it('guards duplicate disputes, supports dispute appeals & overturns, team roster history, and admin oversight', async () => {
    const hostToken = await signInAs(app, 'host1@khelsetu.demo');
    const modToken = await signInAs(app, 'mod@khelsetu.demo');
    const adminToken = await signInAs(app, 'admin@khelsetu.demo');
    const p1Token = await signInAs(app, 'player1@khelsetu.demo');
    const p2Token = await signInAs(app, 'player2@khelsetu.demo');
    const p3Token = await signInAs(app, 'player3@khelsetu.demo');
    const p4Token = await signInAs(app, 'player4@khelsetu.demo');
    const p5Token = await signInAs(app, 'player5@khelsetu.demo');

    // 1. Invite player3 & player4 to Mumbai Strikers, accept, then player4 leaves -> rosterHistory preserved
    for (const targetUserId of [SEED_IDS.users.player3, SEED_IDS.users.player4]) {
      const inv = await app.inject({
        method: 'POST',
        url: `/api/v1/teams/${SEED_IDS.teams.mumbaiStrikers}/invite`,
        headers: { authorization: `Bearer ${p1Token}` },
        payload: { targetUserId, role: 'starter' },
      });
      expect(inv.statusCode).toBe(200);
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/teams/${SEED_IDS.teams.mumbaiStrikers}/respond`,
          headers: { authorization: `Bearer ${p3Token}` },
          payload: { accept: true },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/teams/${SEED_IDS.teams.mumbaiStrikers}/respond`,
          headers: { authorization: `Bearer ${p4Token}` },
          payload: { accept: true },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/teams/${SEED_IDS.teams.mumbaiStrikers}/leave`,
          headers: { authorization: `Bearer ${p4Token}` },
          payload: {},
        })
      ).statusCode,
    ).toBe(200);

    const teamDetail = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/teams/${SEED_IDS.teams.mumbaiStrikers}`,
      })
    ).json() as { rosterHistory: { user_id: string; status: string }[] };
    expect(teamDetail.rosterHistory.some((r) => r.user_id === SEED_IDS.users.player4 && r.status === 'left')).toBe(
      true,
    );

    // Invite player5 so team reaches 4 active starters, and test captain-only team registration
    await app.inject({
      method: 'POST',
      url: `/api/v1/teams/${SEED_IDS.teams.mumbaiStrikers}/invite`,
      headers: { authorization: `Bearer ${p1Token}` },
      payload: { targetUserId: SEED_IDS.users.player5, role: 'starter' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/teams/${SEED_IDS.teams.mumbaiStrikers}/respond`,
      headers: { authorization: `Bearer ${p5Token}` },
      payload: { accept: true },
    });

    const now = Date.now();
    const teamCup = await app.inject({
      method: 'POST',
      url: '/api/v1/tournaments',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: {
        title: 'Team Captain Gate & Cancel Cup',
        gameId: SEED_IDS.games.pilotSandbox,
        modeId: SEED_IDS.modes.pilotSquad4v4,
        gameConfigVersionId: SEED_IDS.configs.pilotSquadV1,
        regionCode: 'IN',
        capacity: 8,
        registrationDeadline: new Date(now + 10 * 3600 * 1000).toISOString(),
        checkInOpensAt: new Date(now + 11 * 3600 * 1000).toISOString(),
        checkInClosesAt: new Date(now + 12 * 3600 * 1000).toISOString(),
        startsAt: new Date(now + 13 * 3600 * 1000).toISOString(),
        rulesSummary: '4v4 squad tournament validating captain permissions & cancel prize update.',
        prizeCommitment: {
          prizeSource: 'Host Demo Commitment',
          totalValueInrLabel: 'INR 0 (Badge)',
          eligibilityTerms: 'Complete check-in.',
          teamSplitTerms: 'Equal split',
        },
      },
    });
    expect(teamCup.statusCode).toBe(201);
    const teamCupId = (teamCup.json() as { tournament: { id: string } }).tournament.id;
    await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${teamCupId}/publish`,
      headers: { authorization: `Bearer ${hostToken}` },
    });

    // Non-captain starter (player2) cannot register team
    const nonCapReg = await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${teamCupId}/register`,
      headers: { authorization: `Bearer ${p2Token}` },
      payload: { teamId: SEED_IDS.teams.mumbaiStrikers },
    });
    expect(nonCapReg.statusCode).toBe(403);
    expect(nonCapReg.json().error.code).toBe('CAPTAIN_REQUIRED');

    // Captain (player1) registers team successfully
    const capReg = await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${teamCupId}/register`,
      headers: { authorization: `Bearer ${p1Token}` },
      payload: { teamId: SEED_IDS.teams.mumbaiStrikers },
    });
    expect(capReg.statusCode).toBe(201);

    // Cancelling marks prize commitment as failed
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${teamCupId}/transition`,
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { nextStatus: 'cancelled', reason: 'Insufficient teams' },
    });
    expect(cancelRes.statusCode).toBe(200);
    const cancelledDetail = (
      await app.inject({ method: 'GET', url: `/api/v1/tournaments/${teamCupId}` })
    ).json() as { prizeCommitment: { status: string } };
    expect(cancelledDetail.prizeCommitment.status).toBe('failed');

    // 2. Duplicate dispute guard + appeal & moderator overturn on a fresh 4-player bracket
    const appealCup = await app.inject({
      method: 'POST',
      url: '/api/v1/tournaments',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: {
        title: 'Dispute Appeal Overturn Cup',
        gameId: SEED_IDS.games.pilotSandbox,
        modeId: SEED_IDS.modes.pilotDuel1v1,
        gameConfigVersionId: SEED_IDS.configs.pilotDuelV1,
        regionCode: 'IN',
        capacity: 4,
        registrationDeadline: new Date(now + 10 * 3600 * 1000).toISOString(),
        checkInOpensAt: new Date(now + 11 * 3600 * 1000).toISOString(),
        checkInClosesAt: new Date(now + 12 * 3600 * 1000).toISOString(),
        startsAt: new Date(now + 13 * 3600 * 1000).toISOString(),
        rulesSummary: 'Tests duplicate dispute block and appeal overturn flow.',
      },
    });
    const appealTid = (appealCup.json() as { tournament: { id: string } }).tournament.id;
    await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${appealTid}/publish`,
      headers: { authorization: `Bearer ${hostToken}` },
    });

    const tokens = [p1Token, p2Token, p3Token, p4Token];
    const entries: string[] = [];
    for (const tok of tokens) {
      const r = await app.inject({
        method: 'POST',
        url: `/api/v1/tournaments/${appealTid}/register`,
        headers: { authorization: `Bearer ${tok}` },
        payload: {},
      });
      entries.push((r.json() as { entry: { id: string } }).entry.id);
    }
    await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${appealTid}/transition`,
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { nextStatus: 'check_in' },
    });
    for (const tok of tokens) {
      await app.inject({
        method: 'POST',
        url: `/api/v1/tournaments/${appealTid}/check-in`,
        headers: { authorization: `Bearer ${tok}` },
        payload: {},
      });
    }
    await app.inject({
      method: 'POST',
      url: `/api/v1/tournaments/${appealTid}/transition`,
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { nextStatus: 'live' },
    });

    const bracketDetail = (
      await app.inject({ method: 'GET', url: `/api/v1/tournaments/${appealTid}` })
    ).json() as {
      matches: { id: string; round_number: number; entry_a_id: string; entry_b_id: string }[];
    };
    const r1m1 = bracketDetail.matches.find((m) => m.round_number === 1)!;
    const tokMap = new Map<string, string>();
    entries.forEach((eid, idx) => tokMap.set(eid, tokens[idx]));

    // Open explicit dispute
    const openDispute = await app.inject({
      method: 'POST',
      url: `/api/v1/matches/${r1m1.id}/dispute`,
      headers: { authorization: `Bearer ${tokMap.get(r1m1.entry_a_id)!}` },
      payload: { reason: 'Opponent disconnected and refused rematch.' },
    });
    expect(openDispute.statusCode).toBe(201);
    const disputeId = (openDispute.json() as { dispute: { id: string } }).dispute.id;

    // Duplicate dispute on same match blocked
    const dupDispute = await app.inject({
      method: 'POST',
      url: `/api/v1/matches/${r1m1.id}/dispute`,
      headers: { authorization: `Bearer ${tokMap.get(r1m1.entry_b_id)!}` },
      payload: { reason: 'Trying to open second duplicate dispute.' },
    });
    expect(dupDispute.statusCode).toBe(409);
    expect(dupDispute.json().error.code).toBe('DISPUTE_ALREADY_OPEN');

    // Moderator resolves initially in favor of entry_a
    await app.inject({
      method: 'POST',
      url: `/api/v1/disputes/${disputeId}/resolve`,
      headers: { authorization: `Bearer ${modToken}` },
      payload: {
        winnerEntryId: r1m1.entry_a_id,
        ruleApplied: 'Rule 2.1: Initial lobby check',
        decisionReason: 'Initial screenshot reviewed.',
        evidenceReference: 'initial_report',
        appealDeadlineHours: 48,
      },
    });

    // Non-participant (player5) cannot appeal
    const unauthAppeal = await app.inject({
      method: 'POST',
      url: `/api/v1/disputes/${disputeId}/appeal`,
      headers: { authorization: `Bearer ${p5Token}` },
      payload: { reason: 'Not even in this match!' },
    });
    expect(unauthAppeal.statusCode).toBe(403);

    // Side B appeals within window
    const appealRes = await app.inject({
      method: 'POST',
      url: `/api/v1/disputes/${disputeId}/appeal`,
      headers: { authorization: `Bearer ${tokMap.get(r1m1.entry_b_id)!}` },
      payload: { reason: 'Attached uncropped timestamped scoreboard showing Side B win.' },
    });
    expect(appealRes.statusCode).toBe(201);
    expect(appealRes.json().dispute.status).toBe('appealed');

    // Moderator overturns to entry_b
    const overturnRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/disputes/${disputeId}/appeal-decide`,
      headers: { authorization: `Bearer ${modToken}` },
      payload: {
        outcome: 'overturned',
        winnerEntryId: r1m1.entry_b_id,
        ruleApplied: 'Rule 2.2: Timestamped uncropped proof',
        decisionReason: 'Uncropped screenshot proves Side B won 2-1.',
        evidenceReference: 'appeal_evidence_asset',
      },
    });
    expect(overturnRes.statusCode).toBe(200);
    expect(overturnRes.json().dispute.status).toBe('resolved');

    // Verify Final match slot updated to entry_b_id
    const updatedDetail = (
      await app.inject({ method: 'GET', url: `/api/v1/tournaments/${appealTid}` })
    ).json() as {
      matches: { round_number: number; entry_a_id: string | null; entry_b_id: string | null }[];
    };
    const finalMatch = updatedDetail.matches.find((m) => m.round_number === 2)!;
    expect([finalMatch.entry_a_id, finalMatch.entry_b_id]).toContain(r1m1.entry_b_id);

    // 3. Admin oversight endpoints & role gate
    const [eventsRes, rankingAuditRes, playersRes] = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/admin/events', headers: { authorization: `Bearer ${adminToken}` } }),
      app.inject({ method: 'GET', url: '/api/v1/admin/ranking-audit', headers: { authorization: `Bearer ${adminToken}` } }),
      app.inject({ method: 'GET', url: '/api/v1/admin/players', headers: { authorization: `Bearer ${adminToken}` } }),
    ]);
    expect(eventsRes.statusCode).toBe(200);
    expect(eventsRes.json().events.length).toBeGreaterThan(0);
    expect(rankingAuditRes.statusCode).toBe(200);
    expect(rankingAuditRes.json().playerSnapshots.length).toBeGreaterThan(0);
    expect(playersRes.statusCode).toBe(200);
    expect(playersRes.json().players.length).toBeGreaterThan(0);

    const playerBlockedFromAdmin = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/events',
      headers: { authorization: `Bearer ${p1Token}` },
    });
    expect(playerBlockedFromAdmin.statusCode).toBe(403);
  });
});
