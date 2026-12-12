import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { router } from 'expo-router';
import type { GameSummary } from '@khelsetu/shared';
import { MIN_TOUCH_TARGET, Radii, Spacing } from '@/constants/theme';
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

export default function HostCenterScreen() {
  const theme = useAppTheme();
  const { me, refreshMe } = useAuth();

  const [hostData, setHostData] = useState<{
    hostProfile: Record<string, unknown> | null;
    applications: Record<string, unknown>[];
    events: Record<string, unknown>[];
  } | null>(null);
  const [approvedGames, setApprovedGames] = useState<GameSummary[]>([]);
  const [loading, setLoading] = useState(true);

  // Host application form
  const [orgName, setOrgName] = useState('');
  const [experience, setExperience] = useState('');
  const [contact, setContact] = useState('');
  const [acceptedRules, setAcceptedRules] = useState(false);

  // Create tournament form
  const [title, setTitle] = useState('');
  const [selectedGameId, setSelectedGameId] = useState('');
  const [selectedModeId, setSelectedModeId] = useState('');
  const [selectedConfigId, setSelectedConfigId] = useState('');
  const [capacity, setCapacity] = useState('16');
  const [rulesSummary, setRulesSummary] = useState(
    'Single elimination Bo3. Check-in mandatory 30 minutes prior. Submit screenshots on dispute.',
  );
  const [prizeLabel, setPrizeLabel] = useState('INR 0 (Non-monetary recognition badge)');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    try {
      const gRes = await apiClient.getGames(me?.user.region_code ?? 'IN');
      const approved = gRes.data.games.filter((g) => g.availabilityState === 'Available' && g.canHost);
      setApprovedGames(approved);
      if (approved[0]) {
        const m = approved[0].modes.find((x) => x.latestConfigVersionId);
        setSelectedGameId((prev) => prev || approved[0].id);
        if (m) {
          setSelectedModeId((prev) => prev || m.id);
          setSelectedConfigId((prev) => prev || m.latestConfigVersionId || '');
        }
      }

      if (me) {
        const hRes = await apiClient.request<{
          hostProfile: Record<string, unknown> | null;
          applications: Record<string, unknown>[];
          events: Record<string, unknown>[];
        }>('/api/v1/hosts/me');
        setHostData(hRes);
      }
    } catch {
      // Handled by empty state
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

  const handleApplyHost = async () => {
    if (!acceptedRules) {
      Alert.alert('Accept Host Rules', 'You must accept the fair-play & non-custodial host rules.');
      return;
    }
    setSubmitting(true);
    try {
      await apiClient.request('/api/v1/hosts/apply', {
        method: 'POST',
        body: {
          organizationName: orgName.trim(),
          regionCode: me?.user.region_code ?? 'IN',
          experienceSummary: experience.trim(),
          contactChannel: contact.trim(),
          acceptedHostRules: true,
        },
      });
      Alert.alert('Application Submitted', 'Staff review is required before hosting.');
      await Promise.all([load(), refreshMe()]);
    } catch (err) {
      Alert.alert('Application Error', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateEvent = async () => {
    if (!selectedGameId || !selectedModeId || !selectedConfigId) {
      Alert.alert('Select Approved Game', 'Only Available games with config versions can host events.');
      return;
    }
    setSubmitting(true);
    try {
      const now = Date.now();
      const res = await apiClient.request<{ tournament: { id: string } }>('/api/v1/tournaments', {
        method: 'POST',
        body: {
          title: title.trim(),
          gameId: selectedGameId,
          modeId: selectedModeId,
          gameConfigVersionId: selectedConfigId,
          regionCode: me?.user.region_code ?? 'IN',
          season: '2026-S1',
          skillBand: 'open',
          capacity: Number(capacity) || 16,
          registrationDeadline: new Date(now + 24 * 3600 * 1000).toISOString(),
          checkInOpensAt: new Date(now + 30 * 3600 * 1000).toISOString(),
          checkInClosesAt: new Date(now + 31.5 * 3600 * 1000).toISOString(),
          startsAt: new Date(now + 32 * 3600 * 1000).toISOString(),
          rulesSummary: rulesSummary.trim(),
          prizeCommitment: {
            prizeSource: 'Organizer Commitment (Non-Custodial Display Only)',
            totalValueInrLabel: prizeLabel.trim() || 'INR 0',
            eligibilityTerms: 'Must complete check-in and all scheduled matches.',
            teamSplitTerms: '100% winner or equal split among active starters.',
          },
        },
      });
      setTitle('');
      await load();
      router.push(`/tournament/${res.tournament.id}`);
    } catch (err) {
      Alert.alert('Create Event Error', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSubmitting(false);
    }
  };

  if (!me) {
    return (
      <ScreenContainer>
        <EmptyRetryState
          title="Sign in to access Host Center"
          message="Any eligible player can apply to become a verified community tournament host."
        />
        <ActionButton label="Sign In" onPress={() => router.push('/auth')} />
      </ScreenContainer>
    );
  }

  const hostProfile = hostData?.hostProfile;
  const currentGame = approvedGames.find((g) => g.id === selectedGameId);

  return (
    <ScreenContainer refreshing={loading} onRefresh={load}>
      {!hostProfile ? (
        <Card>
          <SectionHeader
            title="Apply to Host Tournaments"
            subtitle="Approved hosts start as Provisional in Host League"
          />
          {hostData?.applications[0] ? (
            <StatusPill
              label={`Latest Application: ${String(hostData.applications[0].status).toUpperCase()}`}
              tone={hostData.applications[0].status === 'rejected' ? 'danger' : 'warning'}
            />
          ) : null}
          <FormField
            label="Organization / Community Name"
            placeholder="e.g. Bengaluru Arena Collective"
            value={orgName}
            onChangeText={setOrgName}
          />
          <FormField
            label="Hosting Experience"
            placeholder="Describe brackets organized, rulebooks, and fair-play process (min 20 chars)"
            value={experience}
            onChangeText={setExperience}
            multiline
          />
          <FormField
            label="Contact Email or Discord"
            placeholder="ops@example.in"
            value={contact}
            onChangeText={setContact}
          />
          <View style={styles.switchRow}>
            <Text style={{ color: theme.text, flex: 1, fontSize: 13 }}>
              I accept KhelSetu Host Rules (no entry fees, no wallets, transparent disputes)
            </Text>
            <Switch value={acceptedRules} onValueChange={setAcceptedRules} />
          </View>
          <ActionButton label="Submit Host Application" loading={submitting} onPress={handleApplyHost} />
        </Card>
      ) : (
        <>
          <Card>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontWeight: '900', fontSize: 18 }}>
                  {String(hostProfile.organization_name)}
                </Text>
                <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                  Region: {String(hostProfile.region_code)} · Approved Host
                </Text>
              </View>
              <StatusPill
                label={String(hostProfile.rank_status).toUpperCase()}
                tone={hostProfile.rank_status === 'established' ? 'success' : 'info'}
              />
            </View>
          </Card>

          <Card>
            <SectionHeader
              title="Create Event from Approved Template"
              subtitle="Only region-approved Available games can be hosted"
            />
            <FormField
              label="Tournament Title"
              placeholder="e.g. Sunday India Pilot Cup"
              value={title}
              onChangeText={setTitle}
            />
            <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>
              Approved Games ({approvedGames.length})
            </Text>
            {approvedGames.map((g) => (
              <Pressable
                key={g.id}
                onPress={() => {
                  setSelectedGameId(g.id);
                  const m = g.modes.find((x) => x.latestConfigVersionId);
                  setSelectedModeId(m?.id ?? '');
                  setSelectedConfigId(m?.latestConfigVersionId ?? '');
                }}
                style={[
                  styles.selectRow,
                  {
                    borderColor: selectedGameId === g.id ? theme.accent : theme.border,
                    backgroundColor: selectedGameId === g.id ? theme.surfaceElevated : 'transparent',
                  },
                ]}
              >
                <Text style={{ color: theme.text, fontWeight: '700' }}>{g.title}</Text>
                <StatusPill label={g.availabilityState} tone="success" />
              </Pressable>
            ))}

            {currentGame ? (
              <>
                <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>Mode</Text>
                {currentGame.modes
                  .filter((m) => m.latestConfigVersionId)
                  .map((m) => (
                    <Pressable
                      key={m.id}
                      onPress={() => {
                        setSelectedModeId(m.id);
                        setSelectedConfigId(m.latestConfigVersionId ?? '');
                      }}
                      style={[
                        styles.selectRow,
                        {
                          borderColor: selectedModeId === m.id ? theme.accent : theme.border,
                          backgroundColor: selectedModeId === m.id ? theme.surfaceElevated : 'transparent',
                        },
                      ]}
                    >
                      <Text style={{ color: theme.text, fontWeight: '700' }}>
                        {m.name} ({m.format})
                      </Text>
                    </Pressable>
                  ))}
              </>
            ) : null}

            <FormField
              label="Capacity (4–128)"
              value={capacity}
              onChangeText={setCapacity}
              keyboardType="number-pad"
            />
            <FormField
              label="Rules Summary"
              value={rulesSummary}
              onChangeText={setRulesSummary}
              multiline
            />
            <FormField
              label="Prize Commitment Display (Non-Custodial)"
              value={prizeLabel}
              onChangeText={setPrizeLabel}
              helper="Displays commitment status only; KhelSetu never holds entry money or payouts."
            />
            <ActionButton
              label="Create Draft Event"
              loading={submitting}
              onPress={handleCreateEvent}
            />
          </Card>

          <SectionHeader title={`Your Events (${hostData?.events.length ?? 0})`} />
          {hostData?.events.map((ev) => (
            <Card key={String(ev.id)}>
              <View style={styles.rowBetween}>
                <Text style={{ color: theme.text, fontWeight: '800', fontSize: 16, flex: 1 }}>
                  {String(ev.title)}
                </Text>
                <StatusPill label={String(ev.status)} tone="info" />
              </View>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                {String(ev.game_title)} · {String(ev.registered_count)}/{String(ev.capacity)} registered ·{' '}
                {formatIstDateTime(String(ev.starts_at))}
              </Text>
              <ActionButton
                label="Manage Event & Bracket"
                variant="secondary"
                onPress={() => router.push(`/tournament/${String(ev.id)}`)}
              />
            </Card>
          ))}
        </>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  selectRow: {
    minHeight: MIN_TOUCH_TARGET,
    borderWidth: 1,
    borderRadius: Radii.md,
    paddingHorizontal: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
