import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import type { TournamentSummary } from '@khelsetu/shared';
import { Spacing } from '@/constants/theme';
import { TournamentCard } from '@/components/TournamentCard';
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

export default function HomeScreen() {
  const theme = useAppTheme();
  const { me, isOffline, lastSyncAt, pendingActions, refreshMe } = useAuth();
  const [tournaments, setTournaments] = useState<TournamentSummary[]>([]);
  const [notifications, setNotifications] = useState<
    { id: string; title: string; body: string; created_at: string; deep_link: string | null }[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dataUpdatedAt, setDataUpdatedAt] = useState<string | null>(null);
  const [dataOffline, setDataOffline] = useState(false);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const tRes = await apiClient.getTournaments({ region: me?.user.region_code ?? 'IN' });
      setTournaments(tRes.data.tournaments);
      setDataUpdatedAt(tRes.updatedAt);
      setDataOffline(tRes.fromCache);

      if (me) {
        const nRes = await apiClient.getNotifications();
        setNotifications(nRes.data.notifications.slice(0, 3));
      } else {
        setNotifications([]);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load tournament feed');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [me]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([refreshMe(), loadData()]);
  }, [loadData, refreshMe]);

  const activeTournaments = tournaments.filter((t) =>
    ['registration_open', 'check_in', 'live', 'results_pending'].includes(t.status),
  );

  return (
    <ScreenContainer
      refreshing={refreshing}
      onRefresh={onRefresh}
      isOffline={isOffline || dataOffline}
      lastUpdatedAt={dataUpdatedAt ?? lastSyncAt}
      pendingCount={pendingActions.length}
    >
      <Card>
        <View style={styles.heroHeader}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.brand, { color: theme.accent }]}>KHELSETU · INDIA ESPORTS</Text>
            <Text style={[styles.heroTitle, { color: theme.text }]}>
              {me ? `Namaste, ${me.user.display_name}` : 'Verified Skill. Fair Brackets.'}
            </Text>
            <Text style={[styles.heroSubtitle, { color: theme.textSecondary }]}>
              {me
                ? `Role: ${me.user.role.toUpperCase()} · Region: ${me.user.region_code} · Skill: ${me.user.skill_band}`
                : 'Discover India mobile & PC brackets, build your player passport, and compete fairly.'}
            </Text>
          </View>
          <StatusPill label="Android & iOS" tone="info" />
        </View>

        {!me ? (
          <ActionButton
            label="Sign In / Create Player Account"
            onPress={() => router.push('/auth')}
          />
        ) : (
          <View style={styles.quickRow}>
            <View style={{ flex: 1 }}>
              <ActionButton
                label="Browse Games"
                variant="secondary"
                onPress={() => router.push('/games')}
              />
            </View>
            <View style={{ flex: 1 }}>
              <ActionButton
                label="Host League"
                variant="secondary"
                onPress={() => router.push('/host-league')}
              />
            </View>
          </View>
        )}
      </Card>

      {me && notifications.length > 0 ? (
        <>
          <SectionHeader
            title="Recent Alerts"
            subtitle={`${me.unreadNotificationsCount} unread`}
            actionLabel="All Alerts"
            onAction={() => router.push('/notifications')}
          />
          {notifications.map((n) => (
            <Card key={n.id}>
              <Text style={[styles.alertTitle, { color: theme.text }]}>{n.title}</Text>
              <Text style={[styles.alertBody, { color: theme.textSecondary }]}>{n.body}</Text>
              <Text style={[styles.alertTime, { color: theme.textMuted }]}>
                {formatIstDateTime(n.created_at)}
              </Text>
            </Card>
          ))}
        </>
      ) : null}

      <SectionHeader
        title="Upcoming & Live Tournaments"
        subtitle="Only publisher/region-approved games permit registration"
        actionLabel="Explore All"
        onAction={() => router.push('/(tabs)/compete')}
      />

      {loading ? (
        <EmptyRetryState
          title="Loading India tournaments..."
          message="Fetching verified brackets and host ratings"
          loading
        />
      ) : error ? (
        <EmptyRetryState title="Connection Issue" message={error} onRetry={loadData} />
      ) : activeTournaments.length === 0 ? (
        <EmptyRetryState
          title="No active brackets right now"
          message="Check back soon or inspect approved games in the catalog."
          onRetry={loadData}
        />
      ) : (
        activeTournaments.slice(0, 5).map((t) => (
          <TournamentCard
            key={t.id}
            tournament={t}
            onOpen={() => router.push(`/tournament/${t.id}`)}
          />
        ))
      )}

      <SectionHeader
        title="Quick Access"
        subtitle="Explore approved titles, host applications, and community rankings"
      />
      <Card>
        <View style={styles.quickCol}>
          <ActionButton
            label="India Games Catalog (Mobile, PC & Console)"
            variant="secondary"
            onPress={() => router.push('/games')}
          />
          <ActionButton
            label="Host Center (Apply & Manage Events)"
            variant="secondary"
            onPress={() => router.push('/host-center')}
          />
          <ActionButton
            label="Host League Rankings"
            variant="secondary"
            onPress={() => router.push('/host-league')}
          />
        </View>
      </Card>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  heroHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  brand: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  heroTitle: {
    fontSize: 22,
    fontWeight: '900',
    marginTop: 4,
  },
  heroSubtitle: {
    fontSize: 14,
    lineHeight: 20,
    marginTop: 4,
  },
  quickRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  quickCol: {
    gap: Spacing.sm,
  },
  alertTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  alertBody: {
    fontSize: 13,
  },
  alertTime: {
    fontSize: 11,
  },
});
