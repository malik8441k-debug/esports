import React, { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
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
import { formatIstDateTime } from '@/lib/offline';

export default function TeamDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useAppTheme();
  const { me } = useAuth();
  const [team, setTeam] = useState<Record<string, unknown> | null>(null);
  const [activeRoster, setActiveRoster] = useState<Record<string, unknown>[]>([]);
  const [rosterHistory, setRosterHistory] = useState<Record<string, unknown>[]>([]);
  const [inviteUserId, setInviteUserId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setError(null);
      const res = await apiClient.request<{
        team: Record<string, unknown>;
        activeRoster: Record<string, unknown>[];
        rosterHistory: Record<string, unknown>[];
      }>(`/api/v1/teams/${id}`);
      setTeam(res.team);
      setActiveRoster(res.activeRoster);
      setRosterHistory(res.rosterHistory);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load team');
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

  const handleInvite = async () => {
    if (!inviteUserId.trim()) return;
    try {
      await apiClient.request(`/api/v1/teams/${id}/invite`, {
        method: 'POST',
        body: { targetUserId: inviteUserId.trim(), role: 'starter' },
      });
      setInviteUserId('');
      await load();
    } catch (err) {
      Alert.alert('Invite Error', err instanceof Error ? err.message : 'Retry');
    }
  };

  const handleLeave = async () => {
    try {
      await apiClient.request(`/api/v1/teams/${id}/leave`, { method: 'POST', body: {} });
      await load();
    } catch (err) {
      Alert.alert('Leave Team Error', err instanceof Error ? err.message : 'Retry');
    }
  };

  if (loading) {
    return (
      <ScreenContainer>
        <EmptyRetryState title="Loading team..." message="Fetching active roster & history" loading />
      </ScreenContainer>
    );
  }

  if (error || !team) {
    return (
      <ScreenContainer>
        <EmptyRetryState title="Team Unavailable" message={error ?? 'Not found'} onRetry={load} />
      </ScreenContainer>
    );
  }

  const isCaptain = me?.user.id === team.captain_user_id;
  const isMember = activeRoster.some((m) => m.user_id === me?.user.id && m.status === 'active');

  return (
    <ScreenContainer refreshing={loading} onRefresh={load}>
      <Card>
        <Text style={{ color: theme.accent, fontWeight: '800', fontSize: 12 }}>
          {String(team.game_title)} · {String(team.mode_name)}
        </Text>
        <Text style={{ color: theme.text, fontWeight: '900', fontSize: 22 }}>
          [{String(team.tag)}] {String(team.name)}
        </Text>
        <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
          Region: {String(team.region_code)} · Skill: {String(team.skill_band)} · Language: {String(team.preferred_language)}
        </Text>
      </Card>

      <SectionHeader title={`Active & Invited Roster (${activeRoster.length})`} />
      {activeRoster.map((m) => (
        <Card key={String(m.id)}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15 }}>
                {String(m.display_name)}
              </Text>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                {String(m.primary_role)} · {String(m.skill_band)}
              </Text>
            </View>
            <StatusPill
              label={`${String(m.role)} (${String(m.status)})`}
              tone={m.status === 'active' ? 'success' : 'warning'}
            />
          </View>
          <ActionButton
            label="View Player Passport"
            variant="secondary"
            onPress={() => router.push(`/player/${String(m.user_id)}`)}
          />
        </Card>
      ))}

      {isCaptain ? (
        <Card>
          <SectionHeader title="Invite Player by User ID" />
          <FormField
            label="Player UUID"
            placeholder="Paste player user ID"
            value={inviteUserId}
            onChangeText={setInviteUserId}
            autoCapitalize="none"
          />
          <ActionButton label="Send Team Invite" onPress={handleInvite} />
        </Card>
      ) : null}

      {isMember && !isCaptain ? (
        <ActionButton label="Leave Team" variant="danger" onPress={handleLeave} />
      ) : null}

      <SectionHeader title={`Roster History (${rosterHistory.length})`} subtitle="Preserved for tournament auditability" />
      {rosterHistory.length === 0 ? (
        <Card>
          <Text style={{ color: theme.textSecondary, fontSize: 13 }}>No past departures.</Text>
        </Card>
      ) : (
        rosterHistory.map((m) => (
          <Card key={String(m.id)}>
            <Text style={{ color: theme.text, fontWeight: '700' }}>
              {String(m.display_name)} ({String(m.role)})
            </Text>
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>
              Status: {String(m.status)} · Left: {formatIstDateTime(String(m.left_at))}
            </Text>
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
