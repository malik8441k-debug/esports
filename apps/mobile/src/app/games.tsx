import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import type { GameSummary } from '@khelsetu/shared';
import { MIN_TOUCH_TARGET, Radii, Spacing } from '@/constants/theme';
import { GameCard } from '@/components/GameCard';
import {
  Card,
  EmptyRetryState,
  ScreenContainer,
  SectionHeader,
  useAppTheme,
} from '@/components/ui/primitives';
import { ApiError, apiClient } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function GamesCatalogScreen() {
  const theme = useAppTheme();
  const { me } = useAuth();
  const [category, setCategory] = useState<'mobile' | 'pc' | 'console'>('mobile');
  const [grouped, setGrouped] = useState<{
    mobile: GameSummary[];
    pc: GameSummary[];
    consoleCrossPlatform: GameSummary[];
  }>({ mobile: [], pc: [], consoleCrossPlatform: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);

  const regionCode = me?.user.region_code ?? 'IN';

  const load = useCallback(async () => {
    try {
      const res = await apiClient.getGames(regionCode);
      setError(null);
      setGrouped(res.data.grouped);
      setUpdatedAt(res.updatedAt);
      setIsOffline(res.fromCache);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load games catalog');
    } finally {
      setLoading(false);
    }
  }, [regionCode]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const list =
    category === 'mobile'
      ? grouped.mobile
      : category === 'pc'
        ? grouped.pc
        : grouped.consoleCrossPlatform;

  return (
    <ScreenContainer
      refreshing={loading}
      onRefresh={load}
      isOffline={isOffline}
      lastUpdatedAt={updatedAt}
    >
      <Card>
        <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15 }}>
          Publisher & Region Approval Gate (India)
        </Text>
        <Text style={{ color: theme.textSecondary, fontSize: 13, lineHeight: 19 }}>
          Candidate and Under Review titles reflect current India esports ecosystem titles (including Google Play Arena 2026 mobile candidates & KRAFTON India Esports). Join and host buttons remain locked until a title reaches Available status for India.
        </Text>
      </Card>

      <View style={styles.tabRow}>
        {[
          { id: 'mobile', label: `Mobile (${grouped.mobile.length})` },
          { id: 'pc', label: `PC (${grouped.pc.length})` },
          { id: 'console', label: `Console (${grouped.consoleCrossPlatform.length})` },
        ].map((t) => {
          const active = category === t.id;
          return (
            <Pressable
              key={t.id}
              onPress={() => setCategory(t.id as typeof category)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[
                styles.tabBtn,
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
                  fontSize: 13,
                }}
              >
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <SectionHeader
        title={
          category === 'mobile'
            ? 'Mobile Games'
            : category === 'pc'
              ? 'PC Games'
              : 'Console / Cross-Platform Games'
        }
      />

      {error ? (
        <EmptyRetryState title="Failed to load catalog" message={error} onRetry={load} />
      ) : list.length === 0 && !loading ? (
        <EmptyRetryState title="No games in this category" message="Pull to refresh." onRetry={load} />
      ) : (
        list.map((g) => (
          <GameCard
            key={g.id}
            game={g}
            onInspectTournaments={
              g.availabilityState === 'Available' && g.canJoin
                ? () => router.push('/(tabs)/compete')
                : undefined
            }
          />
        ))
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  tabRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  tabBtn: {
    flex: 1,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
