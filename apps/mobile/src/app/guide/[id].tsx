import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import {
  Card,
  EmptyRetryState,
  ScreenContainer,
  StatusPill,
  useAppTheme,
} from '@/components/ui/primitives';
import { apiClient } from '@/lib/api';
import { formatIstDateTime } from '@/lib/offline';

export default function GuideDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useAppTheme();
  const [guide, setGuide] = useState<{
    title: string;
    game_title: string;
    summary: string;
    content_body: string;
    creator_attribution: string;
    skill_band: string;
    tags: string[];
    last_reviewed_at: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiClient
      .getLearningResources()
      .then((res) => {
        const found = res.data.resources.find((r) => r.id === id) ?? null;
        setGuide(found);
      })
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <ScreenContainer>
        <EmptyRetryState title="Loading guide..." message="Fetching resource" loading />
      </ScreenContainer>
    );
  }

  if (!guide) {
    return (
      <ScreenContainer>
        <EmptyRetryState title="Guide Not Found" message="This learning guide could not be loaded." />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer>
      <Card>
        <Text style={{ color: theme.accent, fontWeight: '800', fontSize: 12 }}>
          {guide.game_title}
        </Text>
        <Text style={{ color: theme.text, fontWeight: '900', fontSize: 22 }}>{guide.title}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <StatusPill label={guide.skill_band} tone="info" />
          {guide.tags.map((t) => (
            <StatusPill key={t} label={t} tone="neutral" />
          ))}
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 12 }}>
          Source: {guide.creator_attribution} · Last reviewed: {formatIstDateTime(guide.last_reviewed_at)}
        </Text>
      </Card>

      <Card>
        <Text style={{ color: theme.textSecondary, fontSize: 15, lineHeight: 23 }}>
          {guide.summary}
        </Text>
        <Text style={{ color: theme.text, fontSize: 15, lineHeight: 24, marginTop: 8 }}>
          {guide.content_body}
        </Text>
      </Card>
    </ScreenContainer>
  );
}
