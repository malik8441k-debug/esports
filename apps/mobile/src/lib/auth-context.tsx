import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import {
  ApiError,
  type MeResponse,
  apiClient,
  clearAuthTokens,
  getStoredAccessToken,
  getStoredRefreshToken,
  saveAuthTokens,
} from './api';
import {
  type PendingActionItem,
  readPendingActions,
  removePendingAction,
} from './offline';

interface AuthContextValue {
  me: MeResponse | null;
  isLoading: boolean;
  isOffline: boolean;
  lastSyncAt: string | null;
  reduceMotion: boolean;
  pendingActions: PendingActionItem[];
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (payload: {
    email: string;
    password: string;
    displayName: string;
    regionCode: string;
    ageYears: number;
    guardianConsentConfirmed: boolean;
  }) => Promise<void>;
  signOut: () => Promise<void>;
  refreshMe: () => Promise<void>;
  flushPendingActions: () => Promise<number>;
  announce: (message: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [pendingActions, setPendingActions] = useState<PendingActionItem[]>([]);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduceMotion)
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => sub.remove();
  }, []);

  const refreshPendingList = useCallback(async () => {
    const items = await readPendingActions();
    setPendingActions(items);
  }, []);

  const flushPendingActions = useCallback(async () => {
    const queue = await readPendingActions();
    let synced = 0;
    for (const item of queue) {
      try {
        await apiClient.request(item.path, {
          method: item.method,
          body: item.body,
        });
        await removePendingAction(item.id);
        synced += 1;
      } catch (err) {
        if (err instanceof ApiError && err.isNetworkError) {
          break;
        }
        // Drop invalid/stale queued actions that fail validation/conflict
        await removePendingAction(item.id);
      }
    }
    await refreshPendingList();
    return synced;
  }, [refreshPendingList]);

  const refreshMe = useCallback(async () => {
    await refreshPendingList();
    const token = await getStoredAccessToken();
    if (!token) {
      setMe(null);
      setIsLoading(false);
      return;
    }

    try {
      const res = await apiClient.getMe();
      setMe(res.data);
      setIsOffline(res.fromCache);
      setLastSyncAt(res.updatedAt);
      if (!res.fromCache) {
        await flushPendingActions();
      }
    } catch (err) {
      if (err instanceof ApiError && err.statusCode === 401) {
        await clearAuthTokens();
        setMe(null);
      } else if (err instanceof ApiError && err.isNetworkError) {
        setIsOffline(true);
      }
    } finally {
      setIsLoading(false);
    }
  }, [flushPendingActions, refreshPendingList]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void refreshMe();
    });
    return () => {
      active = false;
    };
  }, [refreshMe]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const res = await apiClient.signIn(email, password);
      await saveAuthTokens(res.accessToken, res.refreshToken);
      setIsOffline(false);
      await refreshMe();
    },
    [refreshMe],
  );

  const signUp = useCallback(
    async (payload: {
      email: string;
      password: string;
      displayName: string;
      regionCode: string;
      ageYears: number;
      guardianConsentConfirmed: boolean;
    }) => {
      const res = await apiClient.signUp(payload);
      await saveAuthTokens(res.accessToken, res.refreshToken);
      setIsOffline(false);
      await refreshMe();
    },
    [refreshMe],
  );

  const signOut = useCallback(async () => {
    try {
      const refresh = await getStoredRefreshToken();
      await apiClient.signOut(refresh);
    } catch {
      // Best-effort server revoke even if offline
    } finally {
      await clearAuthTokens();
      setMe(null);
    }
  }, []);

  const announce = useCallback((message: string) => {
    AccessibilityInfo.announceForAccessibility(message);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        me,
        isLoading,
        isOffline,
        lastSyncAt,
        reduceMotion,
        pendingActions,
        signIn,
        signUp,
        signOut,
        refreshMe,
        flushPendingActions,
        announce,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
