import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  PasswordRecoveryConfirmSchema,
  PasswordRecoveryRequestSchema,
  SignInSchema,
  SignUpSchema,
  UpdatePrivacySchema,
  UpdateProfileSchema,
  UpsertGameAccountSchema,
} from '@khelsetu/shared';
import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { requireAuth } from '../http/auth.js';
import { AppError, parseBody } from '../http/errors.js';
import {
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  signJwt,
  verifyPassword,
} from '../security/crypto.js';
import { recordAuditLog } from '../services/audit.js';

const RefreshSchema = z.object({
  refreshToken: z.string().min(10),
});

const PushTokenSchema = z.object({
  pushToken: z.string().min(5).max(300),
});

const BlockUserSchema = z.object({
  reason: z.string().max(300).optional(),
});

async function issueAuthTokens(
  tx: Parameters<DbClient['transaction']>[0] extends (tx: infer T) => Promise<unknown> ? T : never,
  user: { id: string; role: 'player' | 'host' | 'moderator' | 'admin'; regionCode: string },
) {
  const accessToken = signJwt({
    sub: user.id,
    role: user.role,
    region: user.regionCode,
  });
  const refreshToken = generateOpaqueToken(32);
  const refreshTtl = Number(process.env.API_REFRESH_TOKEN_TTL_SECONDS || 604800);
  const expiresAt = new Date(Date.now() + refreshTtl * 1000).toISOString();

  await tx.query(
    `INSERT INTO auth_sessions (id, user_id, refresh_token_hash, expires_at)
     VALUES (gen_random_uuid(), $1, $2, $3)`,
    [user.id, sha256Hex(refreshToken), expiresAt],
  );

  return { accessToken, refreshToken, expiresAt };
}

export async function registerAuthRoutes(app: FastifyInstance, db: DbClient): Promise<void> {
  app.post('/api/v1/auth/signup', async (req, reply) => {
    const body = parseBody(SignUpSchema, req.body);
    const normalizedEmail = body.email.trim().toLowerCase();

    if (body.ageYears < 18 && !body.guardianConsentConfirmed) {
      throw new AppError(
        400,
        'GUARDIAN_CONSENT_REQUIRED',
        'Players aged 13-17 must confirm parent/guardian consent before creating an account.',
      );
    }

    const existing = await db.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [normalizedEmail],
    );
    if (existing.rows.length > 0) {
      throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
    }

    const userId = crypto.randomUUID();
    const passwordHash = hashPassword(body.password);

    const tokens = await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO users (id, email, password_hash, role, region_code, age_years, guardian_consent_confirmed)
         VALUES ($1, $2, $3, 'player', $4, $5, $6)`,
        [
          userId,
          normalizedEmail,
          passwordHash,
          body.regionCode.toUpperCase(),
          body.ageYears,
          body.guardianConsentConfirmed,
        ],
      );
      await tx.query(
        `INSERT INTO user_preferences (user_id)
         VALUES ($1)`,
        [userId],
      );
      await tx.query(
        `INSERT INTO player_profiles (user_id, display_name)
         VALUES ($1, $2)`,
        [userId, body.displayName.trim()],
      );
      await recordAuditLog(tx, {
        actorUserId: userId,
        actorRole: 'player',
        action: 'user.signup',
        entityType: 'user',
        entityId: userId,
        metadata: { regionCode: body.regionCode.toUpperCase(), isMinor: body.ageYears < 18 },
      });

      return issueAuthTokens(tx, {
        id: userId,
        role: 'player',
        regionCode: body.regionCode.toUpperCase(),
      });
    });

    return reply.status(201).send({
      user: {
        id: userId,
        email: normalizedEmail,
        role: 'player',
        regionCode: body.regionCode.toUpperCase(),
        displayName: body.displayName.trim(),
      },
      ...tokens,
    });
  });

  app.post('/api/v1/auth/signin', async (req) => {
    const body = parseBody(SignInSchema, req.body);
    const normalizedEmail = body.email.trim().toLowerCase();

    const userRes = await db.query<{
      id: string;
      email: string;
      password_hash: string;
      role: 'player' | 'host' | 'moderator' | 'admin';
      region_code: string;
      account_status: string;
      display_name: string | null;
    }>(
      `SELECT u.id, u.email, u.password_hash, u.role, u.region_code, u.account_status, p.display_name
       FROM users u
       LEFT JOIN player_profiles p ON p.user_id = u.id
       WHERE u.email = $1`,
      [normalizedEmail],
    );

    const user = userRes.rows[0];
    if (!user || !verifyPassword(body.password, user.password_hash)) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (user.account_status !== 'active') {
      throw new AppError(403, 'ACCOUNT_RESTRICTED', `Account is ${user.account_status}`);
    }

    const tokens = await db.transaction(async (tx) => {
      await recordAuditLog(tx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'user.signin',
        entityType: 'user',
        entityId: user.id,
      });
      return issueAuthTokens(tx, {
        id: user.id,
        role: user.role,
        regionCode: user.region_code,
      });
    });

    return {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        regionCode: user.region_code,
        displayName: user.display_name ?? user.email,
      },
      ...tokens,
    };
  });

  app.post('/api/v1/auth/refresh', async (req) => {
    const body = parseBody(RefreshSchema, req.body);
    const tokenHash = sha256Hex(body.refreshToken);

    const sessionRes = await db.query<{
      session_id: string;
      user_id: string;
      expires_at: string;
      revoked_at: string | null;
      role: 'player' | 'host' | 'moderator' | 'admin';
      region_code: string;
      account_status: string;
    }>(
      `SELECT s.id AS session_id, s.user_id, s.expires_at, s.revoked_at,
              u.role, u.region_code, u.account_status
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.refresh_token_hash = $1`,
      [tokenHash],
    );

    const session = sessionRes.rows[0];
    if (
      !session ||
      session.revoked_at !== null ||
      new Date(session.expires_at).getTime() <= Date.now()
    ) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is expired or revoked');
    }
    if (session.account_status !== 'active') {
      throw new AppError(403, 'ACCOUNT_RESTRICTED', `Account is ${session.account_status}`);
    }

    const tokens = await db.transaction(async (tx) => {
      await tx.query('UPDATE auth_sessions SET revoked_at = NOW() WHERE id = $1', [
        session.session_id,
      ]);
      return issueAuthTokens(tx, {
        id: session.user_id,
        role: session.role,
        regionCode: session.region_code,
      });
    });

    return tokens;
  });

  app.post('/api/v1/auth/signout', async (req) => {
    const user = requireAuth(req);
    const body = (req.body ?? {}) as { refreshToken?: string };

    await db.transaction(async (tx) => {
      if (body.refreshToken) {
        await tx.query(
          'UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = $1 AND refresh_token_hash = $2',
          [user.id, sha256Hex(body.refreshToken)],
        );
      } else {
        await tx.query(
          'UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL',
          [user.id],
        );
      }
      await recordAuditLog(tx, {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'user.signout',
        entityType: 'user',
        entityId: user.id,
      });
    });

    return { ok: true };
  });

  app.post('/api/v1/auth/recovery/request', async (req) => {
    const body = parseBody(PasswordRecoveryRequestSchema, req.body);
    const email = body.email.trim().toLowerCase();

    const userRes = await db.query<{ id: string; account_status: string }>(
      'SELECT id, account_status FROM users WHERE email = $1',
      [email],
    );

    let devToken: string | undefined;
    const user = userRes.rows[0];
    if (user && user.account_status === 'active') {
      const token = generateOpaqueToken(24);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      await db.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
           VALUES (gen_random_uuid(), $1, $2, $3)`,
          [user.id, sha256Hex(token), expiresAt],
        );
        await recordAuditLog(tx, {
          actorUserId: user.id,
          actorRole: 'player',
          action: 'user.recovery_requested',
          entityType: 'user',
          entityId: user.id,
        });
      });
      if (process.env.NODE_ENV !== 'production') {
        devToken = token;
      }
    }

    return {
      ok: true,
      message: 'If the email is registered and active, a recovery link has been queued.',
      ...(devToken ? { devRecoveryToken: devToken } : {}),
    };
  });

  app.post('/api/v1/auth/recovery/confirm', async (req) => {
    const body = parseBody(PasswordRecoveryConfirmSchema, req.body);
    const tokenHash = sha256Hex(body.token);

    const res = await db.query<{
      id: string;
      user_id: string;
      expires_at: string;
      used_at: string | null;
    }>(
      `SELECT id, user_id, expires_at, used_at
       FROM password_reset_tokens
       WHERE token_hash = $1`,
      [tokenHash],
    );

    const row = res.rows[0];
    if (!row || row.used_at !== null || new Date(row.expires_at).getTime() <= Date.now()) {
      throw new AppError(400, 'INVALID_RECOVERY_TOKEN', 'Recovery token is invalid or expired');
    }

    const newHash = hashPassword(body.newPassword);
    await db.transaction(async (tx) => {
      await tx.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [
        newHash,
        row.user_id,
      ]);
      await tx.query('UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1', [row.id]);
      await tx.query('UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = $1', [
        row.user_id,
      ]);
      await recordAuditLog(tx, {
        actorUserId: row.user_id,
        actorRole: 'player',
        action: 'user.recovery_completed',
        entityType: 'user',
        entityId: row.user_id,
      });
    });

    return { ok: true };
  });

  app.get('/api/v1/me', async (req) => {
    const auth = requireAuth(req);

    const userRes = await db.query(
      `SELECT u.id, u.email, u.role, u.region_code, u.age_years, u.guardian_consent_confirmed,
              u.account_status, u.created_at,
              p.display_name, p.bio, p.primary_role, p.skill_band, p.availability_status,
              p.preferred_languages, p.clip_links, p.achievements, p.portfolio_opt_in,
              pref.profile_visibility, pref.show_clips, pref.show_game_ids,
              pref.show_availability, pref.scouting_discoverable,
              pref.non_essential_notifications, pref.push_notifications_enabled
       FROM users u
       JOIN player_profiles p ON p.user_id = u.id
       JOIN user_preferences pref ON pref.user_id = u.id
       WHERE u.id = $1`,
      [auth.id],
    );

    const accountsRes = await db.query(
      `SELECT pga.id, pga.game_id, g.title AS game_title, pga.platform, pga.in_game_handle,
              pga.in_game_uid, pga.verification_status, pga.review_note, pga.verified_at
       FROM player_game_accounts pga
       JOIN games g ON g.id = pga.game_id
       WHERE pga.user_id = $1
       ORDER BY g.title ASC`,
      [auth.id],
    );

    const resultsRes = await db.query(
      `SELECT pr.id, pr.tournament_id, t.title AS tournament_title, g.title AS game_title,
              pr.placement, pr.verified_entries_count, pr.verified_matches_count,
              pr.event_points::float AS event_points, pr.is_finalized, pr.is_disqualified, pr.finalized_at
       FROM player_results pr
       JOIN tournaments t ON t.id = pr.tournament_id
       JOIN games g ON g.id = pr.game_id
       WHERE pr.user_id = $1
       ORDER BY pr.finalized_at DESC NULLS LAST`,
      [auth.id],
    );

    const unreadRes = await db.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL',
      [auth.id],
    );

    const hostAppRes = await db.query(
      `SELECT id, organization_name, status, review_reason, created_at, reviewed_at
       FROM host_applications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [auth.id],
    );

    return {
      user: userRes.rows[0],
      gameAccounts: accountsRes.rows,
      verifiedResults: resultsRes.rows,
      unreadNotificationsCount: Number(unreadRes.rows[0]?.count ?? 0),
      latestHostApplication: hostAppRes.rows[0] ?? null,
    };
  });

  app.patch('/api/v1/me/profile', async (req) => {
    const auth = requireAuth(req);
    const body = parseBody(UpdateProfileSchema, req.body);

    const currentRes = await db.query<{
      display_name: string;
      bio: string;
      primary_role: string;
      skill_band: string;
      availability_status: string;
      preferred_languages: string[];
      clip_links: string[];
      portfolio_opt_in: boolean;
    }>('SELECT * FROM player_profiles WHERE user_id = $1', [auth.id]);

    const current = currentRes.rows[0];
    if (!current) {
      throw new AppError(404, 'PROFILE_NOT_FOUND', 'Profile not found');
    }

    const updated = await db.transaction(async (tx) => {
      const res = await tx.query(
        `UPDATE player_profiles
         SET display_name = $1,
             bio = $2,
             primary_role = $3,
             skill_band = $4,
             availability_status = $5,
             preferred_languages = $6::jsonb,
             clip_links = $7::jsonb,
             portfolio_opt_in = $8,
             updated_at = NOW()
         WHERE user_id = $9
         RETURNING *`,
        [
          body.displayName?.trim() ?? current.display_name,
          body.bio ?? current.bio,
          body.primaryRole ?? current.primary_role,
          body.skillBand ?? current.skill_band,
          body.availabilityStatus ?? current.availability_status,
          JSON.stringify(body.preferredLanguages ?? current.preferred_languages),
          JSON.stringify(body.clipLinks ?? current.clip_links),
          body.portfolioOptIn ?? current.portfolio_opt_in,
          auth.id,
        ],
      );
      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'profile.updated',
        entityType: 'player_profile',
        entityId: auth.id,
      });
      return res.rows[0];
    });

    return { profile: updated };
  });

  app.patch('/api/v1/me/privacy', async (req) => {
    const auth = requireAuth(req);
    const body = parseBody(UpdatePrivacySchema, req.body);

    const currentRes = await db.query<{
      profile_visibility: string;
      show_clips: boolean;
      show_game_ids: boolean;
      show_availability: boolean;
      scouting_discoverable: boolean;
      non_essential_notifications: boolean;
      push_notifications_enabled: boolean;
    }>('SELECT * FROM user_preferences WHERE user_id = $1', [auth.id]);

    const current = currentRes.rows[0];
    if (!current) {
      throw new AppError(404, 'PREFERENCES_NOT_FOUND', 'Preferences not found');
    }

    const updated = await db.transaction(async (tx) => {
      const res = await tx.query(
        `UPDATE user_preferences
         SET profile_visibility = $1,
             show_clips = $2,
             show_game_ids = $3,
             show_availability = $4,
             scouting_discoverable = $5,
             non_essential_notifications = $6,
             push_notifications_enabled = $7,
             updated_at = NOW()
         WHERE user_id = $8
         RETURNING *`,
        [
          body.profileVisibility ?? current.profile_visibility,
          body.showClips ?? current.show_clips,
          body.showGameIds ?? current.show_game_ids,
          body.showAvailability ?? current.show_availability,
          body.scoutingDiscoverable ?? current.scouting_discoverable,
          body.nonEssentialNotifications ?? current.non_essential_notifications,
          body.pushNotificationsEnabled ?? current.push_notifications_enabled,
          auth.id,
        ],
      );
      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'privacy.updated',
        entityType: 'user_preferences',
        entityId: auth.id,
        metadata: body as Record<string, unknown>,
      });
      return res.rows[0];
    });

    return { preferences: updated };
  });

  app.post('/api/v1/me/push-token', async (req) => {
    const auth = requireAuth(req);
    const body = parseBody(PushTokenSchema, req.body);

    await db.query(
      'UPDATE user_preferences SET push_token = $1, updated_at = NOW() WHERE user_id = $2',
      [body.pushToken, auth.id],
    );
    return { ok: true };
  });

  app.post('/api/v1/me/game-accounts', async (req) => {
    const auth = requireAuth(req);
    const body = parseBody(UpsertGameAccountSchema, req.body);

    const gameRes = await db.query<{ id: string }>(
      'SELECT id FROM games WHERE id = $1',
      [body.gameId],
    );
    if (gameRes.rows.length === 0) {
      throw new AppError(404, 'GAME_NOT_FOUND', 'Game not found');
    }

    // Client can never set publisher_verified or manually_reviewed directly.
    const account = await db.transaction(async (tx) => {
      const res = await tx.query(
        `INSERT INTO player_game_accounts (
           id, user_id, game_id, platform, in_game_handle, in_game_uid,
           verification_status, review_note, verified_at, updated_at
         ) VALUES (
           gen_random_uuid(), $1, $2, $3, $4, $5,
           'self_reported', 'Self-reported by player; publisher API verification pending.', NULL, NOW()
         )
         ON CONFLICT (user_id, game_id, platform)
         DO UPDATE SET
           in_game_handle = EXCLUDED.in_game_handle,
           in_game_uid = EXCLUDED.in_game_uid,
           verification_status = 'self_reported',
           review_note = 'Updated by player; awaits review/verification.',
           verified_at = NULL,
           updated_at = NOW()
         RETURNING *`,
        [
          auth.id,
          body.gameId,
          body.platform,
          body.inGameHandle.trim(),
          body.inGameUid?.trim() ?? null,
        ],
      );
      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'game_account.upserted',
        entityType: 'player_game_account',
        entityId: (res.rows[0] as { id: string }).id,
        metadata: { gameId: body.gameId, platform: body.platform },
      });
      return res.rows[0];
    });

    return { gameAccount: account };
  });

  app.get('/api/v1/me/export', async (req) => {
    const auth = requireAuth(req);

    const [user, profile, prefs, gameAccounts, memberships, results, notifications] =
      await Promise.all([
        db.query(
          'SELECT id, email, role, region_code, age_years, guardian_consent_confirmed, account_status, created_at FROM users WHERE id = $1',
          [auth.id],
        ),
        db.query('SELECT * FROM player_profiles WHERE user_id = $1', [auth.id]),
        db.query(
          'SELECT profile_visibility, show_clips, show_game_ids, show_availability, scouting_discoverable, non_essential_notifications, push_notifications_enabled, updated_at FROM user_preferences WHERE user_id = $1',
          [auth.id],
        ),
        db.query('SELECT * FROM player_game_accounts WHERE user_id = $1', [auth.id]),
        db.query('SELECT * FROM team_memberships WHERE user_id = $1', [auth.id]),
        db.query('SELECT * FROM player_results WHERE user_id = $1', [auth.id]),
        db.query(
          'SELECT id, category, title, body, created_at, read_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200',
          [auth.id],
        ),
      ]);

    await db.transaction(async (tx) => {
      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'user.data_exported',
        entityType: 'user',
        entityId: auth.id,
      });
    });

    return {
      exportedAt: new Date().toISOString(),
      notice: 'DPDP personal data export generated for account holder.',
      account: user.rows[0] ?? null,
      profile: profile.rows[0] ?? null,
      preferences: prefs.rows[0] ?? null,
      gameAccounts: gameAccounts.rows,
      teamMemberships: memberships.rows,
      verifiedResults: results.rows,
      notifications: notifications.rows,
    };
  });

  app.delete('/api/v1/me', async (req) => {
    const auth = requireAuth(req);

    await db.transaction(async (tx) => {
      const anonymizedEmail = `deleted+${auth.id}@deleted.khelsetu.local`;
      await tx.query(
        `UPDATE users
         SET email = $1,
             password_hash = 'deleted',
             account_status = 'deleted',
             deleted_at = NOW(),
             updated_at = NOW()
         WHERE id = $2`,
        [anonymizedEmail, auth.id],
      );
      await tx.query(
        `UPDATE player_profiles
         SET display_name = 'Deleted Player',
             bio = '',
             clip_links = '[]'::jsonb,
             portfolio_opt_in = FALSE,
             updated_at = NOW()
         WHERE user_id = $1`,
        [auth.id],
      );
      await tx.query(
        `UPDATE user_preferences
         SET profile_visibility = 'private',
             show_clips = FALSE,
             show_game_ids = FALSE,
             show_availability = FALSE,
             scouting_discoverable = FALSE,
             push_token = NULL,
             updated_at = NOW()
         WHERE user_id = $1`,
        [auth.id],
      );
      await tx.query('DELETE FROM player_game_accounts WHERE user_id = $1', [auth.id]);
      await tx.query(
        'UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL',
        [auth.id],
      );
      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'user.account_deleted',
        entityType: 'user',
        entityId: auth.id,
        reason: 'User initiated account deletion',
      });
    });

    return { ok: true, status: 'deleted' };
  });

  app.get('/api/v1/me/blocks', async (req) => {
    const auth = requireAuth(req);
    const res = await db.query(
      `SELECT ub.blocked_user_id, p.display_name, ub.reason, ub.created_at
       FROM user_blocks ub
       JOIN player_profiles p ON p.user_id = ub.blocked_user_id
       WHERE ub.blocker_user_id = $1
       ORDER BY ub.created_at DESC`,
      [auth.id],
    );
    return { blocks: res.rows };
  });

  app.post('/api/v1/users/:id/block', async (req) => {
    const auth = requireAuth(req);
    const { id: targetId } = req.params as { id: string };
    const body = parseBody(BlockUserSchema, req.body ?? {});

    if (targetId === auth.id) {
      throw new AppError(400, 'CANNOT_BLOCK_SELF', 'You cannot block yourself');
    }

    await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO user_blocks (blocker_user_id, blocked_user_id, reason)
         VALUES ($1, $2, $3)
         ON CONFLICT (blocker_user_id, blocked_user_id) DO NOTHING`,
        [auth.id, targetId, body.reason ?? null],
      );
      await recordAuditLog(tx, {
        actorUserId: auth.id,
        actorRole: auth.role,
        action: 'user.blocked',
        entityType: 'user',
        entityId: targetId,
        reason: body.reason ?? null,
      });
    });

    return { ok: true };
  });

  app.delete('/api/v1/users/:id/block', async (req) => {
    const auth = requireAuth(req);
    const { id: targetId } = req.params as { id: string };

    await db.query(
      'DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2',
      [auth.id, targetId],
    );
    return { ok: true };
  });

  app.get('/api/v1/players/:id', async (req) => {
    const { id: targetId } = req.params as { id: string };
    const viewer = req.authUser;

    const res = await db.query<{
      id: string;
      region_code: string;
      account_status: string;
      display_name: string;
      bio: string;
      primary_role: string;
      skill_band: string;
      availability_status: string;
      preferred_languages: string[];
      clip_links: string[];
      achievements: unknown[];
      portfolio_opt_in: boolean;
      profile_visibility: 'public' | 'community' | 'private';
      show_clips: boolean;
      show_game_ids: boolean;
      show_availability: boolean;
      scouting_discoverable: boolean;
    }>(
      `SELECT u.id, u.region_code, u.account_status,
              p.display_name, p.bio, p.primary_role, p.skill_band, p.availability_status,
              p.preferred_languages, p.clip_links, p.achievements, p.portfolio_opt_in,
              pref.profile_visibility, pref.show_clips, pref.show_game_ids,
              pref.show_availability, pref.scouting_discoverable
       FROM users u
       JOIN player_profiles p ON p.user_id = u.id
       JOIN user_preferences pref ON pref.user_id = u.id
       WHERE u.id = $1`,
      [targetId],
    );

    const player = res.rows[0];
    if (!player || player.account_status === 'deleted') {
      throw new AppError(404, 'PLAYER_NOT_FOUND', 'Player profile not found');
    }

    const isSelf = viewer?.id === targetId;
    const isStaff = viewer?.role === 'admin' || viewer?.role === 'moderator';

    if (!isSelf && !isStaff && viewer) {
      const blocked = await db.query(
        `SELECT 1 FROM user_blocks
         WHERE (blocker_user_id = $1 AND blocked_user_id = $2)
            OR (blocker_user_id = $2 AND blocked_user_id = $1)`,
        [viewer.id, targetId],
      );
      if (blocked.rows.length > 0) {
        throw new AppError(403, 'PROFILE_BLOCKED', 'This profile is unavailable');
      }
    }

    if (!isSelf && !isStaff) {
      if (player.profile_visibility === 'private') {
        throw new AppError(403, 'PROFILE_PRIVATE', 'This player profile is set to private');
      }
      if (player.profile_visibility === 'community' && !viewer) {
        throw new AppError(
          401,
          'AUTH_REQUIRED',
          'Sign in to view community-visible player profiles',
        );
      }
    }

    const canSeeClips = isSelf || isStaff || (player.show_clips && player.portfolio_opt_in);
    const canSeeGameIds = isSelf || isStaff || player.show_game_ids;
    const canSeeAvailability = isSelf || isStaff || player.show_availability;

    const gameAccounts = canSeeGameIds
      ? (
          await db.query(
            `SELECT pga.id, pga.game_id, g.title AS game_title, pga.platform,
                    pga.in_game_handle, pga.verification_status
             FROM player_game_accounts pga
             JOIN games g ON g.id = pga.game_id
             WHERE pga.user_id = $1`,
            [targetId],
          )
        ).rows
      : [];

    const verifiedResults = (
      await db.query(
        `SELECT pr.id, pr.tournament_id, t.title AS tournament_title, g.title AS game_title,
                pr.placement, pr.verified_entries_count, pr.event_points::float AS event_points, pr.finalized_at
         FROM player_results pr
         JOIN tournaments t ON t.id = pr.tournament_id
         JOIN games g ON g.id = pr.game_id
         WHERE pr.user_id = $1 AND pr.is_finalized = TRUE AND pr.is_disqualified = FALSE
         ORDER BY pr.finalized_at DESC`,
        [targetId],
      )
    ).rows;

    return {
      player: {
        id: player.id,
        displayName: player.display_name,
        regionCode: player.region_code,
        bio: player.bio,
        primaryRole: player.primary_role,
        skillBand: player.skill_band,
        availabilityStatus: canSeeAvailability ? player.availability_status : null,
        preferredLanguages: player.preferred_languages,
        clipLinks: canSeeClips ? player.clip_links : [],
        achievements: player.achievements,
        portfolioOptIn: player.portfolio_opt_in,
        scoutingDiscoverable: player.scouting_discoverable,
        gameAccounts,
        verifiedResults,
      },
    };
  });
}
