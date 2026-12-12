import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import type { GameSummary, PlayerLeaderboardEntry, TournamentSummary } from '@khelsetu/shared';
import { MIN_TOUCH_TARGET, Radii, Spacing } from '@/constants/theme';
import { TournamentCard } from '@/components/TournamentCard';
import {
  ActionButton,
  Card,
  EmptyRetryState,
  FormField,
  ScreenContainer,
  SectionHeader,
  StatusPill,
  useAppTheme,
} from '@/components/ui/primitives';
import { ApiError, apiClient } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function CompeteScreen() {
  const theme = useAppTheme();
  const { me } = useAuth();
  const [segment, setSegment] = useState<'tournaments' | 'rankings'>('tournaments');
  const [games, setGames] = useState<GameSummary[]>([]);
  const [selectedGameId, setSelectedGameId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [tournaments, setTournaments] = useState<TournamentSummary[]>([]);
  const [leaderboard, setLeaderboard] = useState<
    (PlayerLeaderboardEntry & { gameTitle: string; modeName: string })[]
  >([]);
  const [formulaExplanation, setFormulaExplanation] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);

  const regionCode = me?.user.region_code ?? 'IN';

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    try {
      const [gRes, tRes, lRes] = await Promise.all([
        apiClient.getGames(regionCode),
        apiClient.getTournaments({
          region: regionCode,
          gameId: selectedGameId || undefined,
          status: statusFilter || undefined,
          search: debouncedSearch.trim() || undefined,
        }),
        apiClient.getPlayerLeaderboard({
          region: regionCode,
          gameId: selectedGameId || undefined,
        }),
      ]);
      setError(null);
      setGames(gRes.data.games);
      setTournaments(tRes.data.tournaments);
      setLeaderboard(lRes.data.entries);
      setFormulaExplanation(lRes.data.explanation);
      setUpdatedAt(tRes.updatedAt);
      setIsOffline(tRes.fromCache);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load competitions');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, regionCode, selectedGameId, statusFilter]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const approvedGames = games.filter((g) => g.availabilityState === 'Available');

  return (
    <ScreenContainer
      refreshing={loading}
      onRefresh={load}
      isOffline={isOffline}
      lastUpdatedAt={updatedAt}
    >
      <View style={styles.segmentRow}>
        {(['tournaments', 'rankings'] as const).map((tab) => {
          const active = segment === tab;
          return (
            <Pressable
              key={tab}
              onPress={() => setSegment(tab)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[
                styles.segmentBtn,
                {
                  backgroundColor: active ? theme.accent : theme.surface,
                  borderColor: theme.border,
                },
              ]}
            >
              <Text
                style={{
                  color: active ? theme.accentForeground : theme.text,
                  fontWeight: '800',
                  fontSize: 14,
                }}
              >
                {tab === 'tournaments' ? 'Tournaments' : 'Player Rankings'}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {segment === 'tournaments' ? (
        <>
          <FormField
            label="Search Events"
            placeholder="Search by tournament or game..."
            value={search}
            onChangeText={setSearch}
          />

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            {[
              { id: '', label: 'All Statuses' },
              { id: 'registration_open', label: 'Reg Open' },
              { id: 'check_in', label: 'Check-In' },
              { id: 'live', label: 'Live' },
              { id: 'completed', label: 'Completed' },
            ].map((chip) => {
              const active = statusFilter === chip.id;
              return (
                <Pressable
                  key={chip.id || 'all'}
                  onPress={() => setStatusFilter(chip.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[
                    styles.filterChip,
                    {
                      backgroundColor: active ? theme.accent : theme.surface,
                      borderColor: theme.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: active ? theme.accentForeground : theme.text,
                      fontWeight: '700',
                      fontSize: 13,
                    }}
                  >
                    {chip.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            <Pressable
              onPress={() => setSelectedGameId('')}
              style={[
                styles.filterChip,
                {
                  backgroundColor: selectedGameId === '' ? theme.surfaceElevated : theme.surface,
                  borderColor: theme.border,
                },
              ]}
            >
              <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>All Games</Text>
            </Pressable>
            {approvedGames.map((g) => (
              <Pressable
                key={g.id}
                onPress={() => setSelectedGameId(g.id)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: selectedGameId === g.id ? theme.surfaceElevated : theme.surface,
                    borderColor: theme.border,
                  },
                ]}
              >
                <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                  {g.title}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <SectionHeader
            title={`Brackets (${tournaments.length})`}
            actionLabel="All Games Status"
            onAction={() => router.push('/games')}
          />

          {error ? (
            <EmptyRetryState title="Failed to load tournaments" message={error} onRetry={load} />
          ) : tournaments.length === 0 && !loading ? (
            <EmptyRetryState
              title="No matching tournaments"
              message="Try clearing your filters or inspect the India Games Catalog."
              onRetry={() => {
                setStatusFilter('');
                setSelectedGameId('');
                setSearch('');
              }}
            />
          ) : (
            tournaments.map((t) => (
              <TournamentCard
                key={t.id}
                tournament={t}
                onOpen={() => router.push(`/tournament/${t.id}`)}
              />
            ))
          )}
        </>
      ) : (
        <>
          <SectionHeader
            title="Verified Player Leaderboard"
            subtitle="Separated by game, mode, platform, region, and season"
          />
          <Card>
            <StatusPill label="Merit-Only · Unresolved & DQ Excluded" tone="info" />
            <Text style={{ color: theme.textSecondary, fontSize: 13, lineHeight: 19 }}>
              {formulaExplanation ||
                'Best 5 verified events (min 8 verified entrants) × size multiplier.'}
            </Text>
          </Card>

          {leaderboard.length === 0 ? (
            <EmptyRetryState
              title="No verified standings yet"
              message="Standings appear after tournaments with >= 8 verified entrants finalize."
              onRetry={load}
            />
          ) : (
            leaderboard.map((entry) => (
              <Card key={`${entry.userId}-${entry.gameId}-${entry.modeId}`}>
                <View style={styles.rankRow}>
                  <View style={[styles.rankBadge, { backgroundColor: theme.surfaceElevated }]}>
                    <Text style={[styles.rankText, { color: theme.accent }]}>#{entry.rank}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.playerName, { color: theme.text }]}>
                      {entry.displayName}
                    </Text>
                    <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                      {entry.gameTitle} · {entry.modeName} ({entry.platform.toUpperCase()}) · {entry.regionCode}
                    </Text>
                    <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 2 }}>
                      Verified Events: {entry.verifiedEventsCount} · Matches: {entry.verifiedMatchesCount}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[styles.scoreVal, { color: theme.success }]}>
                      {entry.seasonScore}
                    </Text>
                    <Text style={{ color: theme.textMuted, fontSize: 11 }}>pts</Text>
                  </View>
                </View>
                <ActionButton
                  label="View Player Passport"
                  variant="secondary"
                  onPress={() => router.push(`/player/${entry.userId}`)}
                />
              </Card>
            ))
          )}
        </>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  segmentRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  segmentBtn: {
    flex: 1,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipRow: {
    gap: Spacing.sm,
    paddingVertical: 2,
  },
  filterChip: {
    minHeight: 40,
    borderRadius: Radii.full,
    borderWidth: 1,
    paddingHorizontal: Spacing.md,
    justifyContent: 'center',
  },
  rankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  rankBadge: {
    width: 44,
    height: 44,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankText: {
    fontSize: 16,
    fontWeight: '900',
  },
  playerName: {
    fontSize: 16,
    fontWeight: '800',
  },
  scoreVal: {
    fontSize: 20,
    fontWeight: '900',
  },
});
