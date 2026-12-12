import React, { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import type { HostLeagueEntry } from '@khelsetu/shared';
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

export default function HostLeagueScreen() {
  const theme = useAppTheme();
  const { me } = useAuth();
  const [entries, setEntries] = useState<(HostLeagueEntry & { gameTitle: string })[]>([]);
  const [disclaimer, setDisclaimer] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);

  const regionCode = me?.user.region_code ?? 'IN';

  const load = useCallback(async () => {
    try {
      const res = await apiClient.getHostLeague({ region: regionCode });
      setError(null);
      setEntries(res.data.entries);
      setDisclaimer(res.data.disclaimer);
      setUpdatedAt(res.updatedAt);
      setIsOffline(res.fromCache);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load Host League');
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

  const handleAppeal = async (hostId: string, orgName: string) => {
    if (!me) {
      Alert.alert('Sign In Required', 'Sign in to submit a Host League factual appeal.');
      return;
    }
    try {
      await apiClient.request('/api/v1/reports', {
        method: 'POST',
        body: {
          targetType: 'host',
          targetId: hostId,
          category: 'host_appeal',
          reason: `Factual score review appeal requested for ${orgName}.`,
        },
      });
      Alert.alert('Appeal Submitted', 'Moderation staff will review your factual records.');
    } catch (err) {
      Alert.alert('Appeal Error', err instanceof Error ? err.message : 'Retry');
    }
  };

  return (
    <ScreenContainer
      refreshing={loading}
      onRefresh={load}
      isOffline={isOffline}
      lastUpdatedAt={updatedAt}
    >
      <SectionHeader
        title="Host League Rankings"
        subtitle="Established rank requires >= 3 completed events, >= 30 unique checked-in participants, >= 10 valid ratings"
      />
      <Card>
        <StatusPill label="Zero Weight for Followers / Sponsors" tone="success" />
        <Text style={{ color: theme.textSecondary, fontSize: 13, lineHeight: 19 }}>
          {disclaimer ||
            'Weights: Reliability 30%, Fair Ops 25%, Smoothed Satisfaction 20%, Repeat Participation 15%, Policy & Safety 10%.'}
        </Text>
      </Card>

      {error ? (
        <EmptyRetryState title="Failed to load Host League" message={error} onRetry={load} />
      ) : entries.length === 0 && !loading ? (
        <EmptyRetryState
          title="No Host League standings yet"
          message="Completed events with verified participants generate transparent host scores."
          onRetry={load}
        />
      ) : (
        entries.map((h) => (
          <Card key={`${h.hostId}-${h.gameId}`}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontWeight: '900', fontSize: 17 }}>
                  {h.rank ? `#${h.rank} ` : ''}
                  {h.organizationName}
                </Text>
                <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                  {h.gameTitle} · {h.regionCode} · {h.season}
                </Text>
              </View>
              <StatusPill
                label={h.status === 'established' ? 'Established' : 'Provisional'}
                tone={h.status === 'established' ? 'success' : 'warning'}
              />
            </View>

            <Text style={{ color: theme.accent, fontSize: 22, fontWeight: '900' }}>
              {h.compositeScore} / 100
            </Text>

            <View style={styles.breakdown}>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                Reliability (30%): {h.components.reliability} · Fair Ops (25%): {h.components.fairOperations}
              </Text>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                Smoothed Satisfaction (20%): {h.components.participantSatisfactionSmoothed} (Raw: {h.components.participantSatisfaction})
              </Text>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                Repeat Participation (15%): {h.components.repeatParticipation} · Policy & Safety (10%): {h.components.policySafety}
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 4 }}>
                Sample: {h.sampleSize.completedEvents} events · {h.sampleSize.uniqueCheckedInParticipants} unique checked-in · {h.sampleSize.validRatings} ratings
              </Text>
              {h.lastChangeReason ? (
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                  Last update: {h.lastChangeReason}
                </Text>
              ) : null}
            </View>

            <ActionButton
              label="Request Factual Score Review"
              variant="secondary"
              onPress={() => handleAppeal(h.hostId, h.organizationName)}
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
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  breakdown: {
    gap: 3,
  },
});
