import AsyncStorage from '@react-native-async-storage/async-storage';

export interface CachedPayload<T> {
  data: T;
  updatedAt: string;
}

export interface PendingActionItem {
  id: string;
  label: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  createdAt: string;
}

const CACHE_PREFIX = 'khelsetu:cache:';
const PENDING_QUEUE_KEY = 'khelsetu:pending_actions:v1';

export async function cacheResponse<T>(key: string, data: T): Promise<CachedPayload<T>> {
  const payload: CachedPayload<T> = {
    data,
    updatedAt: new Date().toISOString(),
  };
  try {
    await AsyncStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify(payload));
  } catch {
    // Cache write errors must never crash primary UX
  }
  return payload;
}

export async function readCachedResponse<T>(key: string): Promise<CachedPayload<T> | null> {
  try {
    const raw = await AsyncStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    return JSON.parse(raw) as CachedPayload<T>;
  } catch {
    return null;
  }
}

export async function readPendingActions(): Promise<PendingActionItem[]> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingActionItem[]) : [];
  } catch {
    return [];
  }
}

export async function enqueuePendingAction(
  item: Omit<PendingActionItem, 'id' | 'createdAt'>,
): Promise<PendingActionItem> {
  const full: PendingActionItem = {
    ...item,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
  };
  const current = await readPendingActions();
  const next = [...current, full].slice(-25);
  try {
    await AsyncStorage.setItem(PENDING_QUEUE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues
  }
  return full;
}

export async function removePendingAction(id: string): Promise<void> {
  const current = await readPendingActions();
  const next = current.filter((a) => a.id !== id);
  try {
    await AsyncStorage.setItem(PENDING_QUEUE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage issues
  }
}

export function formatIstDateTime(iso: string | null | undefined): string {
  if (!iso) return 'TBD';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'TBD';
  try {
    return `${new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d)} IST`;
  } catch {
    return d.toISOString();
  }
}

export function formatLastUpdatedLabel(iso: string | null | undefined, fromCache = false): string {
  if (!iso) return 'Not yet synced';
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.max(0, Math.floor(diffMs / 60000));
  const ageText =
    mins < 1 ? 'just now' : mins < 60 ? `${mins}m ago` : `${Math.floor(mins / 60)}h ago`;
  return fromCache ? `Offline snapshot · Updated ${ageText}` : `Updated ${ageText}`;
}
