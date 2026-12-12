import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type {
  GameSummary,
  HostLeagueEntry,
  PlayerLeaderboardEntry,
  TournamentSummary,
  UserRole,
} from '@khelsetu/shared';
import { cacheResponse, readCachedResponse } from './offline';

const ACCESS_TOKEN_KEY = 'khelsetu_access_token';
const REFRESH_TOKEN_KEY = 'khelsetu_refresh_token';

export function resolveApiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (configured && configured.length > 0) {
    if (Platform.OS === 'android' && configured.includes('localhost')) {
      return configured.replace('localhost', '10.0.2.2');
    }
    return configured.replace(/\/$/, '');
  }
  return Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000';
}

export class ApiError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isNetworkError: boolean;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    isNetworkError = false,
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.isNetworkError = isNetworkError;
  }
}

export async function saveAuthTokens(accessToken: string, refreshToken: string): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_TOKEN_KEY, accessToken),
    SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken),
  ]);
}

export async function clearAuthTokens(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
    SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
  ]);
}

export async function getStoredAccessToken(): Promise<string | null> {
  return SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
}

export async function getStoredRefreshToken(): Promise<string | null> {
  return SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
}

async function rawRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    timeoutMs?: number;
    skipRefresh?: boolean;
  } = {},
): Promise<T> {
  const baseUrl = resolveApiBaseUrl();
  const token = await getStoredAccessToken();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 12000);

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timeout);
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Request timed out on slow network. Check your connection and retry.'
        : 'Cannot reach KhelSetu server. You appear to be offline.';
    throw new ApiError(0, 'NETWORK_ERROR', msg, true);
  }
  clearTimeout(timeout);

  if (response.status === 401 && !options.skipRefresh) {
    const refreshToken = await getStoredRefreshToken();
    if (refreshToken) {
      try {
        const refreshed = await rawRequest<{
          accessToken: string;
          refreshToken: string;
        }>('/api/v1/auth/refresh', {
          method: 'POST',
          body: { refreshToken },
          skipRefresh: true,
        });
        await saveAuthTokens(refreshed.accessToken, refreshed.refreshToken);
        return rawRequest<T>(path, { ...options, skipRefresh: true });
      } catch {
        await clearAuthTokens();
      }
    }
  }

  const text = await response.text();
  let json: unknown = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = {};
    }
  }

  if (!response.ok) {
    const errObj = (json as { error?: { code?: string; message?: string } }).error;
    throw new ApiError(
      response.status,
      errObj?.code ?? `HTTP_${response.status}`,
      errObj?.message ?? `Request failed (${response.status})`,
      false,
    );
  }

  return json as T;
}

export async function fetchWithOfflineCache<T>(
  cacheKey: string,
  path: string,
): Promise<{ data: T; fromCache: boolean; updatedAt: string }> {
  try {
    const fresh = await rawRequest<T>(path, { method: 'GET' });
    const cached = await cacheResponse(cacheKey, fresh);
    return { data: cached.data, fromCache: false, updatedAt: cached.updatedAt };
  } catch (err) {
    if (err instanceof ApiError && err.isNetworkError) {
      const fallback = await readCachedResponse<T>(cacheKey);
      if (fallback) {
        return { data: fallback.data, fromCache: true, updatedAt: fallback.updatedAt };
      }
    }
    throw err;
  }
}

export interface AuthSessionResponse {
  user: {
    id: string;
    email: string;
    role: UserRole;
    regionCode: string;
    displayName: string;
  };
  accessToken: string;
  refreshToken: string;
}

export interface MeResponse {
  user: {
    id: string;
    email: string;
    role: UserRole;
    region_code: string;
    age_years: number;
    guardian_consent_confirmed: boolean;
    account_status: string;
    display_name: string;
    bio: string;
    primary_role: string;
    skill_band: 'beginner' | 'intermediate' | 'advanced' | 'pro';
    availability_status: 'looking_for_team' | 'open_to_scrims' | 'busy';
    preferred_languages: string[];
    clip_links: string[];
    achievements: unknown[];
    portfolio_opt_in: boolean;
    profile_visibility: 'public' | 'community' | 'private';
    show_clips: boolean;
    show_game_ids: boolean;
    show_availability: boolean;
    scouting_discoverable: boolean;
    non_essential_notifications: boolean;
    push_notifications_enabled: boolean;
  };
  gameAccounts: {
    id: string;
    game_id: string;
    game_title: string;
    platform: string;
    in_game_handle: string;
    in_game_uid: string | null;
    verification_status:
      | 'self_reported'
      | 'pending'
      | 'publisher_verified'
      | 'manually_reviewed'
      | 'rejected';
    review_note: string | null;
  }[];
  verifiedResults: {
    id: string;
    tournament_id: string;
    tournament_title: string;
    game_title: string;
    placement: number;
    verified_entries_count: number;
    event_points: number;
    finalized_at: string | null;
  }[];
  unreadNotificationsCount: number;
  latestHostApplication: {
    id: string;
    organization_name: string;
    status: 'pending' | 'approved' | 'rejected';
    review_reason: string | null;
    created_at: string;
  } | null;
}

export const apiClient = {
  request: rawRequest,
  fetchCached: fetchWithOfflineCache,

  signIn: (email: string, password: string) =>
    rawRequest<AuthSessionResponse>('/api/v1/auth/signin', {
      method: 'POST',
      body: { email, password },
      skipRefresh: true,
    }),

  signUp: (payload: {
    email: string;
    password: string;
    displayName: string;
    regionCode: string;
    ageYears: number;
    guardianConsentConfirmed: boolean;
  }) =>
    rawRequest<AuthSessionResponse>('/api/v1/auth/signup', {
      method: 'POST',
      body: payload,
      skipRefresh: true,
    }),

  signOut: (refreshToken?: string | null) =>
    rawRequest<{ ok: boolean }>('/api/v1/auth/signout', {
      method: 'POST',
      body: refreshToken ? { refreshToken } : {},
    }),

  getMe: () => fetchWithOfflineCache<MeResponse>('me', '/api/v1/me'),

  getGames: (region = 'IN') =>
    fetchWithOfflineCache<{
      regionCode: string;
      games: GameSummary[];
      grouped: {
        mobile: GameSummary[];
        pc: GameSummary[];
        consoleCrossPlatform: GameSummary[];
      };
    }>(`games:${region}`, `/api/v1/games?region=${encodeURIComponent(region)}`),

  getTournaments: (params: Record<string, string | undefined> = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    const query = qs.toString();
    const path = `/api/v1/tournaments${query ? `?${query}` : ''}`;
    return fetchWithOfflineCache<{
      regionCode: string;
      tournaments: TournamentSummary[];
    }>(`tournaments:${query || 'all'}`, path);
  },

  getTournamentDetail: (id: string) =>
    fetchWithOfflineCache<{
      tournament: Record<string, unknown>;
      prizeCommitment: Record<string, unknown> | null;
      entries: Record<string, unknown>[];
      matches: Record<string, unknown>[];
      matchReports: Record<string, unknown>[];
      disputes: Record<string, unknown>[];
      myEntry: Record<string, unknown> | null;
    }>(`tournament:${id}`, `/api/v1/tournaments/${id}`),

  getPlayerLeaderboard: (params: Record<string, string | undefined> = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    const query = qs.toString();
    return fetchWithOfflineCache<{
      formulaVersion: string;
      explanation: string;
      entries: (PlayerLeaderboardEntry & { gameTitle: string; modeName: string })[];
    }>(`leaderboard:${query || 'all'}`, `/api/v1/leaderboards/players${query ? `?${query}` : ''}`);
  },

  getHostLeague: (params: Record<string, string | undefined> = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    const query = qs.toString();
    return fetchWithOfflineCache<{
      formulaVersion: string;
      weights: Record<string, number>;
      establishedThresholds: Record<string, number>;
      disclaimer: string;
      entries: (HostLeagueEntry & { gameTitle: string })[];
    }>(`hostleague:${query || 'all'}`, `/api/v1/hosts/league${query ? `?${query}` : ''}`);
  },

  getLearningResources: (params: Record<string, string | undefined> = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    const query = qs.toString();
    return fetchWithOfflineCache<{
      resources: {
        id: string;
        game_id: string;
        game_title: string;
        game_category: string;
        title: string;
        summary: string;
        content_body: string;
        creator_attribution: string;
        skill_band: string;
        tags: string[];
        last_reviewed_at: string;
      }[];
    }>(`learning:${query || 'all'}`, `/api/v1/learning${query ? `?${query}` : ''}`);
  },

  getNotifications: () =>
    fetchWithOfflineCache<{
      notifications: {
        id: string;
        category: string;
        is_essential: boolean;
        title: string;
        body: string;
        deep_link: string | null;
        read_at: string | null;
        created_at: string;
      }[];
      unreadCount: number;
    }>('notifications', '/api/v1/notifications'),
};
