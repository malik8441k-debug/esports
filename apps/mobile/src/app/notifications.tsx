import React, { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Spacing } from '@/constants/theme';
import {
  ActionButton,
  Card,
  EmptyRetryState,
  ScreenContainer,
  SectionHeader,
  StatusPill,
  useAppTheme,
} from '@/components/ui/primitives';
import { ApiError, apiClient } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatIstDateTime } from '@/lib/offline';

export default function NotificationsScreen() {
  const theme = useAppTheme();
  const { me, refreshMe } = useAuth();
  const [items, setItems] = useState<
    {
      id: string;
      category: string;
      is_essential: boolean;
      title: string;
      body: string;
      deep_link: string | null;
      read_at: string | null;
      created_at: string;
    }[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);

  const load = useCallback(async () => {
    if (!me) {
      setLoading(false);
      return;
    }
    try {
      setError(null);
      const res = await apiClient.getNotifications();
      setItems(res.data.notifications);
      setUpdatedAt(res.updatedAt);
      setIsOffline(res.fromCache);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load notifications');
    } finally {
      setLoading(false);
    }
  }, [me]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const markAllRead = async () => {
    try {
      await apiClient.request('/api/v1/notifications/read-all', { method: 'POST', body: {} });
      await Promise.all([load(), refreshMe()]);
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Could not mark read');
    }
  };

  const openNotification = async (n: (typeof items)[number]) => {
    if (!n.read_at) {
      try {
        await apiClient.request(`/api/v1/notifications/${n.id}/read`, {
          method: 'PATCH',
          body: {},
        });
        await refreshMe();
      } catch {
        // Non-blocking
      }
    }
    if (n.deep_link?.startsWith('/tournament/')) {
      const tid = n.deep_link.replace('/tournament/', '');
      router.push(`/tournament/${tid}`);
    } else if (n.deep_link === '/host-center') {
      router.push('/host-center');
    } else {
      await load();
    }
  };

  if (!me) {
    return (
      <ScreenContainer>
        <EmptyRetryState
          title="Sign in for notifications"
          message="Receive check-in reminders, match rooms, dispute alerts, and prize updates."
        />
        <ActionButton label="Sign In" onPress={() => router.push('/auth')} />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer
      refreshing={loading}
      onRefresh={load}
      isOffline={isOffline}
      lastUpdatedAt={updatedAt}
    >
      <SectionHeader
        title="Notifications"
        subtitle={`${items.filter((i) => !i.read_at).length} unread`}
        actionLabel="Mark All Read"
        onAction={markAllRead}
      />

      {error ? (
        <EmptyRetryState title="Failed to load alerts" message={error} onRetry={load} />
      ) : items.length === 0 && !loading ? (
        <EmptyRetryState title="All caught up" message="No notifications yet." onRetry={load} />
      ) : (
        items.map((n) => (
          <Card key={n.id}>
            <View style={styles.rowBetween}>
              <StatusPill label={n.category.replace('_', ' ')} tone={n.read_at ? 'neutral' : 'info'} />
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                {formatIstDateTime(n.created_at)}
              </Text>
            </View>
            <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15 }}>{n.title}</Text>
            <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{n.body}</Text>
            <ActionButton
              label={n.deep_link ? 'Open & Mark Read' : 'Mark Read'}
              variant="secondary"
              onPress={() => openNotification(n)}
            />
          </Card>
        ))
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.sm,
  },
});
