import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Radii, Spacing } from '@/constants/theme';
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
import { formatIstDateTime } from '@/lib/offline';

interface GuideItem {
  id: string;
  game_id: string;
  game_title: string;
  title: string;
  summary: string;
  creator_attribution: string;
  skill_band: string;
  tags: string[];
  last_reviewed_at: string;
}

export default function LearnScreen() {
  const theme = useAppTheme();
  const [guides, setGuides] = useState<GuideItem[]>([]);
  const [skillBand, setSkillBand] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const res = await apiClient.getLearningResources({
        skillBand: skillBand || undefined,
        search: search.trim() || undefined,
      });
      setGuides(res.data.resources);
      setUpdatedAt(res.updatedAt);
      setIsOffline(res.fromCache);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load learning guides');
    } finally {
      setLoading(false);
    }
  }, [search, skillBand]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  return (
    <ScreenContainer
      refreshing={loading}
      onRefresh={load}
      isOffline={isOffline}
      lastUpdatedAt={updatedAt}
    >
      <SectionHeader
        title="Learn & Improve"
        subtitle="Curated India esports guides with source attribution & review dates"
      />

      <FormField
        label="Search Guides"
        placeholder="Search by title, map, or tactic..."
        value={search}
        onChangeText={setSearch}
      />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {[
          { id: '', label: 'All Levels' },
          { id: 'beginner', label: 'Beginner' },
          { id: 'intermediate', label: 'Intermediate' },
          { id: 'advanced', label: 'Advanced' },
        ].map((chip) => {
          const active = skillBand === chip.id;
          return (
            <Pressable
              key={chip.id || 'all'}
              onPress={() => setSkillBand(chip.id)}
              style={[
                styles.chip,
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

      {error ? (
        <EmptyRetryState title="Failed to load guides" message={error} onRetry={load} />
      ) : guides.length === 0 && !loading ? (
        <EmptyRetryState title="No matching guides" message="Try clearing filters." onRetry={load} />
      ) : (
        guides.map((g) => (
          <Card key={g.id}>
            <View style={styles.rowBetween}>
              <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '800', flex: 1 }}>
                {g.game_title}
              </Text>
              <StatusPill label={g.skill_band} tone="info" />
            </View>
            <Text style={[styles.title, { color: theme.text }]}>{g.title}</Text>
            <Text style={{ color: theme.textSecondary, fontSize: 14, lineHeight: 20 }}>
              {g.summary}
            </Text>
            <View style={styles.tagRow}>
              {g.tags.map((tag) => (
                <StatusPill key={tag} label={tag} tone="neutral" />
              ))}
            </View>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>
              Source: {g.creator_attribution} · Reviewed: {formatIstDateTime(g.last_reviewed_at)}
            </Text>
            <ActionButton
              label="Read Full Guide"
              variant="secondary"
              onPress={() => router.push(`/guide/${g.id}`)}
            />
          </Card>
        ))
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  chipRow: {
    gap: Spacing.sm,
    paddingVertical: 2,
  },
  chip: {
    minHeight: 40,
    borderRadius: Radii.full,
    borderWidth: 1,
    paddingHorizontal: Spacing.md,
    justifyContent: 'center',
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
});
