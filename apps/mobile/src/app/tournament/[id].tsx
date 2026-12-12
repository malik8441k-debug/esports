import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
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
import { ApiError, apiClient } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { type UploadedEvidence, pickAndUploadEvidence } from '@/lib/evidence';
import { enqueuePendingAction, formatIstDateTime } from '@/lib/offline';
import {
  getPrizeStatusLabel,
  getTournamentStatusPresentation,
} from '@/lib/presentation';
import type { PrizeStatus, TournamentState } from '@khelsetu/shared';

interface MatchRow {
  id: string;
  round_number: number;
  match_number: number;
  entry_a_id: string | null;
  entry_a_name: string | null;
  entry_b_id: string | null;
  entry_b_name: string | null;
  winner_entry_id: string | null;
  status: 'pending' | 'ready' | 'bye' | 'disputed' | 'confirmed';
  room_code: string | null;
  scheduled_at: string | null;
  is_frozen: boolean;
}

interface EligibleTeam {
  id: string;
  name: string;
  tag: string;
  game_id: string;
  mode_id: string;
  my_role?: string;
  my_membership_status?: string;
  active_member_count: number;
  team_size: number;
}

export default function TournamentDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useAppTheme();
  const { me, announce, refreshMe } = useAuth();

  const [tournament, setTournament] = useState<Record<string, unknown> | null>(null);
  const [prize, setPrize] = useState<Record<string, unknown> | null>(null);
  const [entries, setEntries] = useState<Record<string, unknown>[]>([]);
  const [matches, setMatches] = useState<MatchRow[]>([]);
  const [reports, setReports] = useState<Record<string, unknown>[]>([]);
  const [disputes, setDisputes] = useState<Record<string, unknown>[]>([]);
  const [myEntry, setMyEntry] = useState<Record<string, unknown> | null>(null);
  const [eligibleTeams, setEligibleTeams] = useState<EligibleTeam[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState<string>('');
  const [selectedRound, setSelectedRound] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loadedAtMs, setLoadedAtMs] = useState(0);
  const [isOffline, setIsOffline] = useState(false);

  // Match report & dispute state (preserved on recoverable errors)
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [reportedWinnerId, setReportedWinnerId] = useState<string>('');
  const [scoreSummary, setScoreSummary] = useState('');
  const [reportNotes, setReportNotes] = useState('');
  const [disputeReason, setDisputeReason] = useState('');
  const [attachedEvidence, setAttachedEvidence] = useState<UploadedEvidence[]>([]);
  const [uploadingEvidence, setUploadingEvidence] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Per-match host room assignment state
  const [roomInputs, setRoomInputs] = useState<Record<string, string>>({});

  // Host rules edit state
  const [editingRules, setEditingRules] = useState(false);
  const [editRulesText, setEditRulesText] = useState('');
  const [editRulesReason, setEditRulesReason] = useState('');

  // Dispute appeal state
  const [appealReasons, setAppealReasons] = useState<Record<string, string>>({});

  // Post-event Host Feedback
  const [fbRating, setFbRating] = useState('5');
  const [fbFairness, setFbFairness] = useState('5');
  const [fbComment, setFbComment] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setError(null);
      const res = await apiClient.getTournamentDetail(id);
      const t = res.data.tournament;
      setTournament(t);
      setEditRulesText(String(t.rules_summary ?? ''));
      setPrize(res.data.prizeCommitment);
      setEntries(res.data.entries);
      const matchRows = res.data.matches as unknown as MatchRow[];
      setMatches(matchRows);
      setReports(res.data.matchReports);
      setDisputes(res.data.disputes);
      setMyEntry(res.data.myEntry);
      setUpdatedAt(res.updatedAt);
      setLoadedAtMs(Date.now());
      setIsOffline(res.fromCache);

      if (me && t.format === 'team' && t.status === 'registration_open' && !res.data.myEntry) {
        try {
          const teamRes = await apiClient.request<{ teams: EligibleTeam[] }>('/api/v1/teams?mineOnly=true');
          const matching = teamRes.teams.filter(
            (tm) =>
              tm.game_id === t.game_id &&
              tm.mode_id === t.mode_id &&
              tm.my_membership_status === 'active' &&
              (tm.my_role === 'captain' || tm.my_role === 'manager'),
          );
          setEligibleTeams(matching);
          if (matching[0]) {
            setSelectedTeamId((prev) => prev || matching[0].id);
          }
        } catch {
          setEligibleTeams([]);
        }
      } else {
        setEligibleTeams([]);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load tournament');
    } finally {
      setLoading(false);
    }
  }, [id, me]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const handleRegisterSolo = async () => {
    if (!me) {
      router.push('/auth');
      return;
    }
    setSubmitting(true);
    try {
      await apiClient.request(`/api/v1/tournaments/${id}/register`, {
        method: 'POST',
        body: {},
      });
      announce('Registered for tournament');
      await load();
    } catch (err) {
      Alert.alert('Registration Blocked', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterTeam = async () => {
    if (!me) {
      router.push('/auth');
      return;
    }
    if (!selectedTeamId) {
      Alert.alert('Select a Team', 'Choose an eligible team you captain or manage.');
      return;
    }
    setSubmitting(true);
    try {
      await apiClient.request(`/api/v1/tournaments/${id}/register`, {
        method: 'POST',
        body: { teamId: selectedTeamId },
      });
      announce('Team registered for tournament');
      await load();
    } catch (err) {
      Alert.alert('Team Registration Blocked', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckIn = async () => {
    setSubmitting(true);
    try {
      await apiClient.request(`/api/v1/tournaments/${id}/check-in`, {
        method: 'POST',
        body: {},
      });
      announce('Check-in confirmed');
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.isNetworkError) {
        await enqueuePendingAction({
          label: 'Tournament Check-In',
          method: 'POST',
          path: `/api/v1/tournaments/${id}/check-in`,
          body: {},
        });
        await refreshMe();
        Alert.alert('Queued Offline', 'Check-in saved to pending sync queue.');
      } else {
        Alert.alert('Check-In Error', err instanceof Error ? err.message : 'Retry');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransition = async (nextStatus: string, reason?: string) => {
    setSubmitting(true);
    try {
      await apiClient.request(`/api/v1/tournaments/${id}/transition`, {
        method: 'POST',
        body: { nextStatus, ...(reason ? { reason } : {}) },
      });
      announce(`Tournament status updated to ${nextStatus}`);
      await load();
    } catch (err) {
      Alert.alert('Transition Failed', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveRuleEdit = async () => {
    if (editRulesReason.trim().length < 5) {
      Alert.alert('Change Reason Required', 'Explain why rules changed so entrants can be notified.');
      return;
    }
    setSubmitting(true);
    try {
      await apiClient.request(`/api/v1/tournaments/${id}`, {
        method: 'PATCH',
        body: {
          rulesSummary: editRulesText.trim(),
          changeReason: editRulesReason.trim(),
        },
      });
      setEditingRules(false);
      setEditRulesReason('');
      announce('Tournament rules updated and entrants notified');
      await load();
    } catch (err) {
      Alert.alert('Update Failed', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFinalize = async () => {
    setSubmitting(true);
    try {
      await apiClient.request(`/api/v1/tournaments/${id}/finalize`, {
        method: 'POST',
        body: {},
      });
      announce('Final standings published');
      await load();
    } catch (err) {
      Alert.alert('Cannot Finalize', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAttachEvidence = async (matchId: string) => {
    setUploadingEvidence(true);
    try {
      const uploaded = await pickAndUploadEvidence({ tournamentId: id, matchId });
      if (uploaded) {
        setAttachedEvidence((prev) => [...prev.slice(-3), uploaded]);
        announce('Evidence screenshot uploaded');
      }
    } catch (err) {
      Alert.alert('Evidence Upload Failed', err instanceof Error ? err.message : 'Retry');
    } finally {
      setUploadingEvidence(false);
    }
  };

  const handleSubmitReport = async (matchId: string) => {
    if (!reportedWinnerId || !scoreSummary.trim()) {
      Alert.alert('Missing Fields', 'Select the winning side and enter a score summary.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiClient.request<{ resolution: string }>(`/api/v1/matches/${matchId}/report`, {
        method: 'POST',
        body: {
          reportedWinnerEntryId: reportedWinnerId,
          scoreSummary: scoreSummary.trim(),
          evidenceAssetIds: attachedEvidence.map((e) => e.assetId),
          notes: reportNotes.trim() || undefined,
        },
      });
      announce(`Match report submitted: ${res.resolution}`);
      setScoreSummary('');
      setReportNotes('');
      setAttachedEvidence([]);
      setActiveMatchId(null);
      await load();
    } catch (err) {
      Alert.alert('Report Error', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenDispute = async (matchId: string) => {
    if (disputeReason.trim().length < 10) {
      Alert.alert('Reason Required', 'Describe the dispute reason (minimum 10 characters).');
      return;
    }
    setSubmitting(true);
    try {
      await apiClient.request(`/api/v1/matches/${matchId}/dispute`, {
        method: 'POST',
        body: {
          reason: disputeReason.trim(),
          evidenceAssetIds: attachedEvidence.map((e) => e.assetId),
        },
      });
      announce('Dispute opened and bracket match frozen');
      setDisputeReason('');
      setAttachedEvidence([]);
      setActiveMatchId(null);
      await load();
    } catch (err) {
      Alert.alert('Dispute Failed', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAppealDispute = async (disputeId: string) => {
    const reason = (appealReasons[disputeId] ?? '').trim();
    if (reason.length < 10) {
      Alert.alert('Appeal Reason Required', 'Describe why the decision should be reviewed (min 10 chars).');
      return;
    }
    setSubmitting(true);
    try {
      await apiClient.request(`/api/v1/disputes/${disputeId}/appeal`, {
        method: 'POST',
        body: { reason },
      });
      setAppealReasons((prev) => ({ ...prev, [disputeId]: '' }));
      announce('Dispute appeal submitted for moderator review');
      await load();
    } catch (err) {
      Alert.alert('Appeal Failed', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignRoom = async (matchId: string) => {
    const code = (roomInputs[matchId] ?? '').trim();
    if (!code) return;
    try {
      await apiClient.request(`/api/v1/matches/${matchId}/room`, {
        method: 'POST',
        body: { roomCode: code },
      });
      setRoomInputs((prev) => ({ ...prev, [matchId]: '' }));
      await load();
    } catch (err) {
      Alert.alert('Room Assignment Failed', err instanceof Error ? err.message : 'Retry');
    }
  };

  const handleSubmitHostFeedback = async () => {
    setSubmitting(true);
    try {
      await apiClient.request(`/api/v1/tournaments/${id}/host-feedback`, {
        method: 'POST',
        body: {
          rating: Math.min(5, Math.max(1, Number(fbRating) || 5)),
          fairnessScore: Math.min(5, Math.max(1, Number(fbFairness) || 5)),
          communicationScore: Math.min(5, Math.max(1, Number(fbRating) || 5)),
          comment: fbComment.trim() || undefined,
        },
      });
      setFbComment('');
      Alert.alert('Thank You', 'Your verified host rating has updated the Host League.');
      await load();
    } catch (err) {
      Alert.alert('Feedback Error', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <ScreenContainer>
        <EmptyRetryState title="Loading tournament..." message="Fetching rules, bracket, and standings" loading />
      </ScreenContainer>
    );
  }

  if (error || !tournament) {
    return (
      <ScreenContainer>
        <EmptyRetryState
          title="Could Not Load Tournament"
          message={error ?? 'Tournament unavailable'}
          onRetry={load}
        />
      </ScreenContainer>
    );
  }

  const status = tournament.status as TournamentState;
  const statusPill = getTournamentStatusPresentation(status);
  const canJoinGame = Boolean(tournament.canJoinGame);
  const isHostOrAdmin =
    me && (me.user.id === tournament.host_user_id || me.user.role === 'admin');
  const rounds = [...new Set(matches.map((m) => m.round_number))].sort((a, b) => a - b);
  const roundMatches = matches.filter((m) => m.round_number === selectedRound);
  const myEntryId = myEntry?.id ? String(myEntry.id) : null;

  return (
    <ScreenContainer
      refreshing={loading}
      onRefresh={load}
      isOffline={isOffline}
      lastUpdatedAt={updatedAt}
    >
      <Card>
        <View style={styles.rowBetween}>
          <Text style={{ color: theme.accent, fontWeight: '800', fontSize: 12, flex: 1 }}>
            {String(tournament.game_title)} · {String(tournament.mode_name)}
          </Text>
          <StatusPill label={statusPill.label} tone={statusPill.tone} />
        </View>
        <Text style={[styles.title, { color: theme.text }]}>{String(tournament.title)}</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
          Starts: {formatIstDateTime(String(tournament.starts_at))} · {entries.length}/
          {String(tournament.capacity)} Entrants
        </Text>
        <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
          Host: {String(tournament.host_name)} ({String(tournament.host_rank_status)}{' '}
          {tournament.host_composite_score ? `${Math.round(Number(tournament.host_composite_score))}/100` : 'Unranked'})
        </Text>
        <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 4 }}>
          Rules (Rev #{String(tournament.rule_revision ?? 1)}): {String(tournament.rules_summary)}
        </Text>
        {tournament.required_disclaimer ? (
          <Text style={{ color: theme.textMuted, fontSize: 11, fontStyle: 'italic' }}>
            {String(tournament.required_disclaimer)}
          </Text>
        ) : null}
      </Card>

      {prize ? (
        <Card>
          <View style={styles.rowBetween}>
            <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15 }}>
              Prize Commitment (Non-Custodial)
            </Text>
            <StatusPill
              label={getPrizeStatusLabel(prize.status as PrizeStatus).label}
              tone={getPrizeStatusLabel(prize.status as PrizeStatus).tone}
            />
          </View>
          <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
            Source: {String(prize.prize_source)} · Value: {String(prize.total_value_inr_label)}
          </Text>
          <Text style={{ color: theme.textMuted, fontSize: 12 }}>
            Split: {String(prize.team_split_terms)} · Eligibility: {String(prize.eligibility_terms)}
          </Text>
        </Card>
      ) : null}

      {/* Player Participation Actions */}
      <Card>
        <SectionHeader title="Your Entry" />
        {!canJoinGame ? (
          <Text style={{ color: theme.danger, fontSize: 13 }}>
            Registration disabled: {String(tournament.game_title)} is currently{' '}
            {String(tournament.game_availability_state)} in {String(tournament.region_code)}.
          </Text>
        ) : myEntry ? (
          <>
            <View style={styles.rowBetween}>
              <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15 }}>
                {String(myEntry.display_name)} (Seed #{String(myEntry.seed ?? '-')})
              </Text>
              <StatusPill
                label={String(myEntry.status).toUpperCase()}
                tone={myEntry.status === 'checked_in' ? 'success' : 'warning'}
              />
            </View>
            {myEntry.status === 'registered' && status === 'check_in' ? (
              <ActionButton label="Check In Now" loading={submitting} onPress={handleCheckIn} />
            ) : null}
          </>
        ) : status === 'registration_open' && tournament.format === 'solo' ? (
          <ActionButton
            label="Register Solo Entry"
            loading={submitting}
            onPress={handleRegisterSolo}
          />
        ) : status === 'registration_open' ? (
          eligibleTeams.length > 0 ? (
            <View style={{ gap: Spacing.sm }}>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                Select an eligible team ({String(tournament.team_size)} starters required):
              </Text>
              {eligibleTeams.map((tm) => {
                const active = selectedTeamId === tm.id;
                return (
                  <Pressable
                    key={tm.id}
                    onPress={() => setSelectedTeamId(tm.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={[
                      styles.teamPickRow,
                      {
                        borderColor: active ? theme.accent : theme.border,
                        backgroundColor: active ? theme.surfaceElevated : 'transparent',
                      },
                    ]}
                  >
                    <Text style={{ color: theme.text, fontWeight: '700' }}>
                      [{tm.tag}] {tm.name}
                    </Text>
                    <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                      {tm.active_member_count}/{tm.team_size} active
                    </Text>
                  </Pressable>
                );
              })}
              <ActionButton
                label="Register Selected Team"
                loading={submitting}
                onPress={handleRegisterTeam}
              />
            </View>
          ) : (
            <View style={{ gap: Spacing.sm }}>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                You need an active team for {String(tournament.game_title)} ({String(tournament.mode_name)}) where you are Captain or Manager.
              </Text>
              <ActionButton
                label="Create / Manage Team"
                variant="secondary"
                onPress={() => router.push('/(tabs)/teams')}
              />
            </View>
          )
        ) : (
          <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
            Registration is not open (status: {status}).
          </Text>
        )}
      </Card>

      {/* Host Controls */}
      {isHostOrAdmin ? (
        <Card>
          <SectionHeader
            title="Host Event Controls"
            actionLabel={editingRules ? 'Close Edit' : 'Edit Rules'}
            onAction={() => setEditingRules((v) => !v)}
          />
          {editingRules ? (
            <View style={{ gap: Spacing.sm }}>
              <FormField
                label="Updated Rules Summary"
                value={editRulesText}
                onChangeText={setEditRulesText}
                multiline
              />
              <FormField
                label="Mandatory Change Reason (Notifies Entrants)"
                placeholder="Explain rule or schedule clarification..."
                value={editRulesReason}
                onChangeText={setEditRulesReason}
              />
              <ActionButton
                label="Publish Rule Revision"
                loading={submitting}
                onPress={handleSaveRuleEdit}
              />
            </View>
          ) : null}
          <View style={styles.hostControls}>
            {status === 'draft' ? (
              <ActionButton
                label="Publish & Open Registration"
                loading={submitting}
                onPress={() => handleTransition('registration_open')}
              />
            ) : null}
            {status === 'registration_open' ? (
              <ActionButton
                label="Open Check-In Window"
                loading={submitting}
                onPress={() => handleTransition('check_in')}
              />
            ) : null}
            {status === 'check_in' ? (
              <ActionButton
                label="Start Tournament & Seed Bracket"
                loading={submitting}
                onPress={() => handleTransition('live')}
              />
            ) : null}
            {status === 'live' || status === 'results_pending' ? (
              <ActionButton
                label="Finalize Verified Standings"
                loading={submitting}
                onPress={handleFinalize}
              />
            ) : null}
            {['draft', 'published', 'registration_open', 'registration_closed', 'check_in', 'live'].includes(
              status,
            ) ? (
              <ActionButton
                label="Cancel Event"
                variant="danger"
                loading={submitting}
                onPress={() =>
                  Alert.alert('Cancel Event?', 'Cancelling impacts Host League reliability.', [
                    { text: 'Keep Event', style: 'cancel' },
                    {
                      text: 'Cancel Event',
                      style: 'destructive',
                      onPress: () => handleTransition('cancelled', 'Cancelled by organizer'),
                    },
                  ])
                }
              />
            ) : null}
          </View>
        </Card>
      ) : null}

      {/* Small-Screen Bracket Viewer */}
      <SectionHeader
        title="Bracket & Matches"
        subtitle={matches.length === 0 ? 'Bracket generates when event goes live' : `${matches.length} matches`}
      />

      {rounds.length > 0 ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.roundRow}>
            {rounds.map((r) => {
              const active = selectedRound === r;
              return (
                <Pressable
                  key={r}
                  onPress={() => setSelectedRound(r)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  style={[
                    styles.roundPill,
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
                    }}
                  >
                    Round {r}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {roundMatches.map((m) => {
            const isMyMatch =
              myEntryId && (m.entry_a_id === myEntryId || m.entry_b_id === myEntryId);
            const matchReports = reports.filter((r) => r.match_id === m.id);
            const isExpanded = activeMatchId === m.id;

            return (
              <Card key={m.id}>
                <View style={styles.rowBetween}>
                  <Text style={{ color: theme.textSecondary, fontWeight: '700', fontSize: 12 }}>
                    Round {m.round_number} · Match #{m.match_number}
                  </Text>
                  <StatusPill
                    label={m.is_frozen ? 'DISPUTED · FROZEN' : m.status.toUpperCase()}
                    tone={
                      m.is_frozen
                        ? 'danger'
                        : m.status === 'confirmed'
                          ? 'success'
                          : m.status === 'ready'
                            ? 'info'
                            : 'neutral'
                    }
                  />
                </View>

                <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15 }}>
                  {m.entry_a_name ?? 'TBD'} vs {m.entry_b_name ?? 'BYE / TBD'}
                </Text>

                {m.room_code ? (
                  <Text style={{ color: theme.accent, fontWeight: '700', fontSize: 13 }}>
                    Match Room: {m.room_code}
                  </Text>
                ) : null}

                {m.winner_entry_id ? (
                  <Text style={{ color: theme.success, fontWeight: '700', fontSize: 13 }}>
                    Winner:{' '}
                    {m.winner_entry_id === m.entry_a_id ? m.entry_a_name : m.entry_b_name}
                  </Text>
                ) : null}

                {matchReports.length > 0 ? (
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                    Submitted reports ({matchReports.length}/2):{' '}
                    {matchReports.map((r) => String(r.score_summary)).join(' vs ')}
                  </Text>
                ) : null}

                {isHostOrAdmin && m.status === 'ready' ? (
                  <View style={styles.roomRow}>
                    <View style={{ flex: 1 }}>
                      <FormField
                        label="Assign Room Code"
                        placeholder="Lobby / Room ID"
                        value={roomInputs[m.id] ?? ''}
                        onChangeText={(txt) =>
                          setRoomInputs((prev) => ({ ...prev, [m.id]: txt }))
                        }
                      />
                    </View>
                    <ActionButton label="Set" variant="secondary" onPress={() => handleAssignRoom(m.id)} />
                  </View>
                ) : null}

                {isMyMatch && m.status === 'ready' && !m.is_frozen ? (
                  <ActionButton
                    label={isExpanded ? 'Hide Match Actions' : 'Report Result / Dispute'}
                    onPress={() => {
                      setAttachedEvidence([]);
                      setActiveMatchId(isExpanded ? null : m.id);
                    }}
                  />
                ) : null}

                {isExpanded ? (
                  <View style={styles.actionBox}>
                    <Text style={{ color: theme.text, fontWeight: '800', fontSize: 14 }}>
                      Select Match Winner
                    </Text>
                    <View style={styles.rowGap}>
                      {m.entry_a_id ? (
                        <View style={{ flex: 1 }}>
                          <ActionButton
                            label={m.entry_a_name ?? 'Side A'}
                            variant={reportedWinnerId === m.entry_a_id ? 'primary' : 'secondary'}
                            onPress={() => setReportedWinnerId(m.entry_a_id!)}
                          />
                        </View>
                      ) : null}
                      {m.entry_b_id ? (
                        <View style={{ flex: 1 }}>
                          <ActionButton
                            label={m.entry_b_name ?? 'Side B'}
                            variant={reportedWinnerId === m.entry_b_id ? 'primary' : 'secondary'}
                            onPress={() => setReportedWinnerId(m.entry_b_id!)}
                          />
                        </View>
                      ) : null}
                    </View>
                    <FormField
                      label="Score Summary"
                      placeholder="e.g. 2-1"
                      value={scoreSummary}
                      onChangeText={setScoreSummary}
                    />
                    <FormField
                      label="Notes (Optional)"
                      placeholder="Lobby notes or map score"
                      value={reportNotes}
                      onChangeText={setReportNotes}
                    />
                    <ActionButton
                      label={
                        attachedEvidence.length > 0
                          ? `Attach Screenshot (${attachedEvidence.length} attached)`
                          : 'Attach Scoreboard Screenshot (Optional)'
                      }
                      variant="secondary"
                      loading={uploadingEvidence}
                      onPress={() => handleAttachEvidence(m.id)}
                    />
                    {attachedEvidence.length > 0 ? (
                      <Text style={{ color: theme.success, fontSize: 12 }}>
                        Uploaded: {attachedEvidence.map((e) => e.label).join(', ')}
                      </Text>
                    ) : null}
                    <ActionButton
                      label="Submit Result Report"
                      loading={submitting}
                      onPress={() => handleSubmitReport(m.id)}
                    />
                    <FormField
                      label="Or Open Dispute"
                      placeholder="Describe issue (min 10 chars)..."
                      value={disputeReason}
                      onChangeText={setDisputeReason}
                    />
                    <ActionButton
                      label="Freeze Match & Open Dispute"
                      variant="danger"
                      loading={submitting}
                      onPress={() => handleOpenDispute(m.id)}
                    />
                  </View>
                ) : null}
              </Card>
            );
          })}
        </>
      ) : null}

      {disputes.length > 0 ? (
        <>
          <SectionHeader title={`Disputes (${disputes.length})`} />
          {disputes.map((d) => {
            const disputeId = String(d.id);
            const canAppeal =
              d.status === 'resolved' &&
              Boolean(d.appeal_deadline) &&
              loadedAtMs <= new Date(String(d.appeal_deadline)).getTime() &&
              Boolean(myEntryId);

            return (
              <Card key={disputeId}>
                <View style={styles.rowBetween}>
                  <Text style={{ color: theme.text, fontWeight: '800', fontSize: 14 }}>
                    Dispute #{disputeId.slice(0, 8)}
                  </Text>
                  <StatusPill
                    label={String(d.status).toUpperCase()}
                    tone={d.status === 'resolved' ? 'success' : d.status === 'appealed' ? 'warning' : 'danger'}
                  />
                </View>
                <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{String(d.reason)}</Text>
                {d.decision_reason ? (
                  <View style={{ gap: 2 }}>
                    <Text style={{ color: theme.success, fontSize: 12 }}>
                      Decision: {String(d.decision_reason)} · Rule: {String(d.rule_applied)}
                    </Text>
                    {d.appeal_deadline ? (
                      <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                        Appeal deadline: {formatIstDateTime(String(d.appeal_deadline))}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
                {canAppeal ? (
                  <View style={{ gap: Spacing.xs, marginTop: Spacing.xs }}>
                    <FormField
                      label="Appeal Decision (Before Deadline)"
                      placeholder="Explain new evidence or rule error (min 10 chars)..."
                      value={appealReasons[disputeId] ?? ''}
                      onChangeText={(txt) =>
                        setAppealReasons((prev) => ({ ...prev, [disputeId]: txt }))
                      }
                    />
                    <ActionButton
                      label="Submit Dispute Appeal"
                      variant="secondary"
                      loading={submitting}
                      onPress={() => handleAppealDispute(disputeId)}
                    />
                  </View>
                ) : null}
              </Card>
            );
          })}
        </>
      ) : null}

      {status === 'completed' && myEntry?.status === 'checked_in' ? (
        <Card>
          <SectionHeader
            title="Rate Event Host"
            subtitle="Only checked-in participants can submit 1 verified rating"
          />
          <FormField
            label="Overall Rating (1-5)"
            value={fbRating}
            onChangeText={setFbRating}
            keyboardType="number-pad"
          />
          <FormField
            label="Fairness Rating (1-5)"
            value={fbFairness}
            onChangeText={setFbFairness}
            keyboardType="number-pad"
          />
          <FormField
            label="Comment (Optional)"
            placeholder="Share constructive host feedback"
            value={fbComment}
            onChangeText={setFbComment}
          />
          <ActionButton
            label="Submit Host Rating"
            loading={submitting}
            onPress={handleSubmitHostFeedback}
          />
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
  rowGap: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  title: {
    fontSize: 20,
    fontWeight: '900',
  },
  hostControls: {
    gap: Spacing.sm,
  },
  roundRow: {
    gap: Spacing.sm,
  },
  roundPill: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: Radii.full,
    borderWidth: 1,
    paddingHorizontal: Spacing.lg,
    justifyContent: 'center',
  },
  roomRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.sm,
  },
  actionBox: {
    gap: Spacing.sm,
    marginTop: Spacing.sm,
    paddingTop: Spacing.sm,
  },
  teamPickRow: {
    minHeight: MIN_TOUCH_TARGET,
    borderWidth: 1,
    borderRadius: Radii.md,
    paddingHorizontal: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
