import React, { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Spacing } from '@/constants/theme';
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
import { apiClient } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function PlayerDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useAppTheme();
  const { me } = useAuth();
  const [player, setPlayer] = useState<{
    id: string;
    displayName: string;
    regionCode: string;
    bio: string;
    primaryRole: string;
    skillBand: string;
    availabilityStatus: string | null;
    preferredLanguages: string[];
    clipLinks: string[];
    achievements: string[];
    portfolioOptIn: boolean;
    gameAccounts: {
      id: string;
      game_title: string;
      in_game_handle: string;
      verification_status: string;
    }[];
    verifiedResults: {
      id: string;
      tournament_title: string;
      game_title: string;
      placement: number;
      event_points: number;
    }[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setError(null);
      const res = await apiClient.request<{ player: typeof player }>(`/api/v1/players/${id}`);
      setPlayer(res.player);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to view player passport');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const handleBlock = async () => {
    try {
      await apiClient.request(`/api/v1/users/${id}/block`, {
        method: 'POST',
        body: { reason: 'Blocked from player passport' },
      });
      Alert.alert('User Blocked', 'This user can no longer interact with your scouting profile.');
    } catch (err) {
      Alert.alert('Block Failed', err instanceof Error ? err.message : 'Retry');
    }
  };

  const handleReport = async () => {
    if (reportReason.trim().length < 10) {
      Alert.alert('Reason Required', 'Describe the issue (minimum 10 characters).');
      return;
    }
    try {
      await apiClient.request('/api/v1/reports', {
        method: 'POST',
        body: {
          targetType: 'user',
          targetId: id,
          category: 'other',
          reason: reportReason.trim(),
        },
      });
      setReportReason('');
      Alert.alert('Report Submitted', 'Moderation staff will review this report.');
    } catch (err) {
      Alert.alert('Report Failed', err instanceof Error ? err.message : 'Retry');
    }
  };

  if (loading) {
    return (
      <ScreenContainer>
        <EmptyRetryState title="Loading passport..." message="Checking privacy settings" loading />
      </ScreenContainer>
    );
  }

  if (error || !player) {
    return (
      <ScreenContainer>
        <EmptyRetryState title="Passport Restricted" message={error ?? 'Not found'} onRetry={load} />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer refreshing={loading} onRefresh={load}>
      <Card>
        <Text style={{ color: theme.text, fontWeight: '900', fontSize: 22 }}>
          {player.displayName}
        </Text>
        <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
          Region: {player.regionCode} · Role: {player.primaryRole} · Skill: {player.skillBand}
        </Text>
        <View style={styles.pillRow}>
          {player.availabilityStatus ? (
            <StatusPill label={player.availabilityStatus.replaceAll('_', ' ')} tone="info" />
          ) : null}
          {player.portfolioOptIn ? (
            <StatusPill label="Opt-In Scouting Portfolio" tone="success" />
          ) : null}
        </View>
        {player.preferredLanguages?.length ? (
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>
            Languages: {player.preferredLanguages.join(', ')}
          </Text>
        ) : null}
        {player.bio ? (
          <Text style={{ color: theme.textSecondary, fontSize: 14, marginTop: 4 }}>{player.bio}</Text>
        ) : null}
      </Card>

      {player.clipLinks?.length ? (
        <>
          <SectionHeader title="Gameplay Clips" />
          <Card>
            {player.clipLinks.map((clip) => (
              <Text key={clip} style={{ color: theme.accent, fontSize: 13 }}>
                {clip}
              </Text>
            ))}
          </Card>
        </>
      ) : null}

      <SectionHeader title="Game Accounts" />
      {player.gameAccounts.length === 0 ? (
        <Card>
          <Text style={{ color: theme.textMuted, fontSize: 13 }}>
            Hidden by player privacy preferences or none linked.
          </Text>
        </Card>
      ) : (
        player.gameAccounts.map((a) => (
          <Card key={a.id}>
            <View style={styles.rowBetween}>
              <Text style={{ color: theme.text, fontWeight: '800' }}>{a.game_title}</Text>
              <StatusPill label={a.verification_status.replaceAll('_', ' ')} tone="info" />
            </View>
            <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{a.in_game_handle}</Text>
          </Card>
        ))
      )}

      <SectionHeader title="Verified Results" />
      {player.verifiedResults.length === 0 ? (
        <Card>
          <Text style={{ color: theme.textMuted, fontSize: 13 }}>No finalized results yet.</Text>
        </Card>
      ) : (
        player.verifiedResults.map((r) => (
          <Card key={r.id}>
            <Text style={{ color: theme.text, fontWeight: '800' }}>
              #{r.placement} · {r.tournament_title}
            </Text>
            <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
              {r.game_title} · {r.event_points} pts
            </Text>
          </Card>
        ))
      )}

      {me && me.user.id !== id ? (
        <Card>
          <SectionHeader title="Safety Controls" />
          <FormField
            label="Report User"
            placeholder="Describe harassment or rule violation..."
            value={reportReason}
            onChangeText={setReportReason}
          />
          <ActionButton label="Submit Moderation Report" variant="secondary" onPress={handleReport} />
          <ActionButton label="Block Player" variant="danger" onPress={handleBlock} />
        </Card>
      ) : null}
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
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
});
