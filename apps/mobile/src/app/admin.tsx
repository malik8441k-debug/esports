import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import type { GameAvailabilityState, GameSummary, PrizeStatus } from '@khelsetu/shared';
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

type AdminTab =
  | 'overview'
  | 'hosts'
  | 'games'
  | 'events'
  | 'disputes'
  | 'cases'
  | 'sanctions'
  | 'approvals'
  | 'rankings'
  | 'audit';

function computePolicyExpiryIso(): string {
  return new Date(Date.now() + 180 * 24 * 3600 * 1000).toISOString();
}

export default function AdminModerationScreen() {
  const theme = useAppTheme();
  const { me } = useAuth();
  const isStaff = me?.user.role === 'admin' || me?.user.role === 'moderator';
  const isAdmin = me?.user.role === 'admin';

  const [tab, setTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<{
    health: Record<string, unknown>;
    queues: Record<string, number>;
  } | null>(null);
  const [hostApps, setHostApps] = useState<Record<string, unknown>[]>([]);
  const [games, setGames] = useState<GameSummary[]>([]);
  const [events, setEvents] = useState<Record<string, unknown>[]>([]);
  const [disputes, setDisputes] = useState<Record<string, unknown>[]>([]);
  const [cases, setCases] = useState<Record<string, unknown>[]>([]);
  const [players, setPlayers] = useState<Record<string, unknown>[]>([]);
  const [approvals, setApprovals] = useState<Record<string, unknown>[]>([]);
  const [rankingAudit, setRankingAudit] = useState<{
    playerSnapshots: Record<string, unknown>[];
    hostSnapshots: Record<string, unknown>[];
    recentResults: Record<string, unknown>[];
  } | null>(null);
  const [auditEntries, setAuditEntries] = useState<Record<string, unknown>[]>([]);

  const [staffReason, setStaffReason] = useState('');
  const [ruleApplied, setRuleApplied] = useState('Rule 4.2: Verified match scoreboard proof');
  const [evidenceRef, setEvidenceRef] = useState('Staff review of match_reports');
  const [selectedSanctionUserId, setSelectedSanctionUserId] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!isStaff) {
      setLoading(false);
      return;
    }
    try {
      const [ov, ha, gm, ev, dp, mc, pl, ap, ra, al] = await Promise.all([
        apiClient.request<{ health: Record<string, unknown>; queues: Record<string, number> }>(
          '/api/v1/admin/overview',
        ),
        apiClient.request<{ applications: Record<string, unknown>[] }>(
          '/api/v1/admin/host-applications',
        ),
        apiClient.getGames('IN'),
        apiClient.request<{ events: Record<string, unknown>[] }>('/api/v1/admin/events'),
        apiClient.request<{ disputes: Record<string, unknown>[] }>('/api/v1/admin/disputes'),
        apiClient.request<{ cases: Record<string, unknown>[] }>('/api/v1/admin/moderation-cases'),
        apiClient.request<{ players: Record<string, unknown>[] }>('/api/v1/admin/players'),
        apiClient.request<{ approvals: Record<string, unknown>[] }>(
          '/api/v1/admin/two-person-approvals',
        ),
        apiClient.request<{
          playerSnapshots: Record<string, unknown>[];
          hostSnapshots: Record<string, unknown>[];
          recentResults: Record<string, unknown>[];
        }>('/api/v1/admin/ranking-audit'),
        apiClient.request<{ entries: Record<string, unknown>[] }>('/api/v1/admin/audit-log'),
      ]);
      setOverview(ov);
      setHostApps(ha.applications);
      setGames(gm.data.games);
      setEvents(ev.events);
      setDisputes(dp.disputes);
      setCases(mc.cases);
      setPlayers(pl.players);
      if (pl.players[0]) {
        setSelectedSanctionUserId((prev) => prev || String(pl.players[0].id));
      }
      setApprovals(ap.approvals);
      setRankingAudit(ra);
      setAuditEntries(al.entries);
    } catch {
      // Handled by UI state
    } finally {
      setLoading(false);
    }
  }, [isStaff]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  if (!isStaff) {
    return (
      <ScreenContainer>
        <EmptyRetryState
          title="Restricted Staff Area"
          message="Admin & Moderation tools are restricted to approved moderator and admin accounts."
        />
      </ScreenContainer>
    );
  }

  const requireReason = (minLen = 5): string | null => {
    const r = staffReason.trim();
    if (r.length < minLen) {
      Alert.alert(
        'Staff Reason Required',
        `Enter a reason (minimum ${minLen} characters) in the box above before acting.`,
      );
      return null;
    }
    return r;
  };

  const decideHostApp = async (appId: string, status: 'approved' | 'rejected') => {
    const reason = requireReason(5);
    if (!reason) return;
    try {
      await apiClient.request(`/api/v1/admin/host-applications/${appId}/decide`, {
        method: 'POST',
        body: { status, reason },
      });
      setStaffReason('');
      await load();
    } catch (err) {
      Alert.alert('Action Error', err instanceof Error ? err.message : 'Retry');
    }
  };

  const updateGamePolicy = async (game: GameSummary, nextState: GameAvailabilityState) => {
    const reason = requireReason(5);
    if (!reason) return;
    try {
      await apiClient.request('/api/v1/admin/games/policy-review', {
        method: 'POST',
        body: {
          gameId: game.id,
          regionCode: 'IN',
          availabilityState: nextState,
          publisher: game.publisher,
          apiApproval: game.policySummary?.apiApproval || 'Admin review updated',
          tournamentLicenseTier: game.policySummary?.tournamentLicenseTier || `${nextState} in IN`,
          prizeSponsorLimits: game.policySummary?.prizeSponsorLimits || 'Non-custodial MVP only',
          brandingStreamingRules: 'Publisher community guidelines apply',
          allowedTerritory: 'IN',
          evidenceLink: game.policySummary?.evidenceLink || 'internal://admin-review',
          restrictions: reason,
          expiryDate: nextState === 'Available' ? computePolicyExpiryIso() : null,
          reason,
        },
      });
      setStaffReason('');
      await load();
    } catch (err) {
      Alert.alert('Policy Update Error', err instanceof Error ? err.message : 'Retry');
    }
  };

  const updatePrizeStatus = async (tournamentId: string, status: PrizeStatus) => {
    const reason = requireReason(5);
    if (!reason) return;
    try {
      const res = await apiClient.request<{ requiresSecondReviewer: boolean }>(
        `/api/v1/admin/prizes/${tournamentId}/status`,
        {
          method: 'POST',
          body: { status, reason },
        },
      );
      setStaffReason('');
      if (res.requiresSecondReviewer) {
        Alert.alert(
          '2nd Reviewer Required',
          'Post-event prize corrections require approval by a second staff member in the 2-Person tab.',
        );
      }
      await load();
    } catch (err) {
      Alert.alert('Prize Status Error', err instanceof Error ? err.message : 'Retry');
    }
  };

  const resolveDispute = async (disputeId: string, winnerEntryId: string) => {
    const decisionReason = requireReason(10);
    if (!decisionReason) return;
    try {
      await apiClient.request(`/api/v1/disputes/${disputeId}/resolve`, {
        method: 'POST',
        body: {
          winnerEntryId,
          ruleApplied: ruleApplied.trim(),
          decisionReason,
          evidenceReference: evidenceRef.trim(),
          appealDeadlineHours: 48,
        },
      });
      setStaffReason('');
      await load();
    } catch (err) {
      Alert.alert('Resolve Error', err instanceof Error ? err.message : 'Retry');
    }
  };

  const decideAppeal = async (
    disputeId: string,
    outcome: 'upheld_original' | 'overturned',
    winnerEntryId?: string,
  ) => {
    const decisionReason = requireReason(10);
    if (!decisionReason) return;
    try {
      await apiClient.request(`/api/v1/admin/disputes/${disputeId}/appeal-decide`, {
        method: 'POST',
        body: {
          outcome,
          winnerEntryId,
          ruleApplied: ruleApplied.trim(),
          decisionReason,
          evidenceReference: evidenceRef.trim(),
        },
      });
      setStaffReason('');
      await load();
    } catch (err) {
      Alert.alert('Appeal Decision Error', err instanceof Error ? err.message : 'Retry');
    }
  };

  const issueSanction = async (
    actionType: 'warning' | 'temporary_suspension' | 'permanent_ban' | 'ranking_reset',
  ) => {
    if (!selectedSanctionUserId) {
      Alert.alert('Select Player', 'Choose a target account first.');
      return;
    }
    const reason = requireReason(10);
    if (!reason) return;
    try {
      const res = await apiClient.request<{ requiresSecondReviewer: boolean }>(
        '/api/v1/admin/sanctions',
        {
          method: 'POST',
          body: {
            targetUserId: selectedSanctionUserId,
            actionType,
            reason,
            ...(actionType === 'temporary_suspension' ? { durationHours: 72 } : {}),
          },
        },
      );
      setStaffReason('');
      Alert.alert(
        res.requiresSecondReviewer ? '2-Person Approval Queued' : 'Sanction Applied',
        res.requiresSecondReviewer
          ? 'Permanent bans and ranking resets require a second staff reviewer.'
          : `${actionType.replaceAll('_', ' ')} recorded in audit log.`,
      );
      await load();
    } catch (err) {
      Alert.alert('Sanction Error', err instanceof Error ? err.message : 'Retry');
    }
  };

  const reviewTwoPerson = async (approvalId: string, decision: 'approved' | 'rejected') => {
    const reason = requireReason(5);
    if (!reason) return;
    try {
      await apiClient.request(`/api/v1/admin/two-person-approvals/${approvalId}/review`, {
        method: 'POST',
        body: { decision, reason },
      });
      setStaffReason('');
      await load();
    } catch (err) {
      Alert.alert('Two-Person Rule', err instanceof Error ? err.message : 'Retry');
    }
  };

  const decideCase = async (caseId: string, status: 'resolved' | 'dismissed') => {
    const resolutionNote = requireReason(5);
    if (!resolutionNote) return;
    try {
      await apiClient.request(`/api/v1/admin/moderation-cases/${caseId}/decide`, {
        method: 'POST',
        body: { status, resolutionNote },
      });
      setStaffReason('');
      await load();
    } catch (err) {
      Alert.alert('Case Error', err instanceof Error ? err.message : 'Retry');
    }
  };

  return (
    <ScreenContainer refreshing={loading} onRefresh={load}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabRow}>
        {[
          { id: 'overview', label: 'Health' },
          { id: 'hosts', label: 'Host Apps' },
          { id: 'games', label: 'Game Approvals' },
          { id: 'events', label: 'Events & Prizes' },
          { id: 'disputes', label: 'Disputes & Appeals' },
          { id: 'cases', label: 'Reports' },
          { id: 'sanctions', label: 'Sanctions' },
          { id: 'approvals', label: '2-Person' },
          { id: 'rankings', label: 'Ranking Audit' },
          { id: 'audit', label: 'Audit Log' },
        ].map((item) => {
          const active = tab === item.id;
          return (
            <Pressable
              key={item.id}
              onPress={() => setTab(item.id as AdminTab)}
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
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <Card>
        <FormField
          label="Mandatory Staff Action Reason"
          placeholder="Every staff action requires an auditable reason (min 5-10 chars)..."
          value={staffReason}
          onChangeText={setStaffReason}
        />
      </Card>

      {tab === 'overview' && overview ? (
        <Card>
          <SectionHeader title="System Health & Queues" />
          <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
            DB Engine: {String(overview.health.dbKind)} · Outbox Pending:{' '}
            {String(overview.health.pendingOutboxEvents)} · Failed:{' '}
            {String(overview.health.failedOutboxEvents)}
          </Text>
          <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14, marginTop: 4 }}>
            Active Events: {overview.queues.activeEvents}
          </Text>
          <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>
            Pending Host Apps: {overview.queues.pendingHostApplications}
          </Text>
          <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>
            Open / Appealed Disputes: {overview.queues.openDisputes}
          </Text>
          <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>
            Open Moderation Reports: {overview.queues.openModerationCases}
          </Text>
          <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>
            Pending 2-Person Approvals: {overview.queues.pendingTwoPersonApprovals}
          </Text>
        </Card>
      ) : null}

      {tab === 'hosts'
        ? hostApps.map((a) => (
            <Card key={String(a.id)}>
              <View style={styles.rowBetween}>
                <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15, flex: 1 }}>
                  {String(a.organization_name)}
                </Text>
                <StatusPill
                  label={String(a.status).toUpperCase()}
                  tone={a.status === 'approved' ? 'success' : a.status === 'rejected' ? 'danger' : 'warning'}
                />
              </View>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                Applicant: {String(a.display_name)} ({String(a.email)})
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                {String(a.experience_summary)}
              </Text>
              {a.status === 'pending' ? (
                <View style={styles.rowGap}>
                  <View style={{ flex: 1 }}>
                    <ActionButton label="Approve" onPress={() => decideHostApp(String(a.id), 'approved')} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <ActionButton
                      label="Reject"
                      variant="danger"
                      onPress={() => decideHostApp(String(a.id), 'rejected')}
                    />
                  </View>
                </View>
              ) : null}
            </Card>
          ))
        : null}

      {tab === 'games' ? (
        <>
          <SectionHeader
            title="India Game Policy Approvals"
            subtitle={isAdmin ? 'Tap a state below after entering a reason above' : 'Admin role required to change game states'}
          />
          {games.map((g) => (
            <Card key={g.id}>
              <View style={styles.rowBetween}>
                <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15, flex: 1 }}>
                  {g.title}
                </Text>
                <StatusPill
                  label={g.availabilityState}
                  tone={g.availabilityState === 'Available' ? 'success' : g.availabilityState === 'Unavailable' ? 'danger' : 'warning'}
                />
              </View>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                {g.category} · {g.publisher} · {g.regionCode}
              </Text>
              {isAdmin ? (
                <View style={styles.rowWrap}>
                  {(['Candidate', 'Under review', 'Available', 'Unavailable'] as const).map((st) => (
                    <Pressable
                      key={st}
                      onPress={() => updateGamePolicy(g, st)}
                      style={[
                        styles.smallChip,
                        {
                          backgroundColor: g.availabilityState === st ? theme.accent : theme.surfaceElevated,
                          borderColor: theme.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: g.availabilityState === st ? theme.accentForeground : theme.text,
                          fontSize: 11,
                          fontWeight: '700',
                        }}
                      >
                        {st}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </Card>
          ))}
        </>
      ) : null}

      {tab === 'events' ? (
        <>
          <SectionHeader
            title="Active Events & Prize Records"
            subtitle="Completed event prize updates trigger 2-person approval"
          />
          {events.map((ev) => (
            <Card key={String(ev.id)}>
              <View style={styles.rowBetween}>
                <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15, flex: 1 }}>
                  {String(ev.title)}
                </Text>
                <StatusPill label={String(ev.status)} tone="info" />
              </View>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                {String(ev.game_title)} · Host: {String(ev.host_name)} · {String(ev.registered_count)}/{String(ev.capacity)} · Open disputes: {String(ev.open_disputes_count)}
              </Text>
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                Prize Status: {String(ev.prize_status)} {ev.prize_label ? `(${String(ev.prize_label)})` : ''}
              </Text>
              {ev.prize_status !== 'none' ? (
                <View style={styles.rowWrap}>
                  {(['secured', 'eligible', 'paid_externally', 'under_review', 'failed'] as const).map((ps) => (
                    <Pressable
                      key={ps}
                      onPress={() => updatePrizeStatus(String(ev.id), ps)}
                      style={[
                        styles.smallChip,
                        {
                          backgroundColor: ev.prize_status === ps ? theme.accent : theme.surfaceElevated,
                          borderColor: theme.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: ev.prize_status === ps ? theme.accentForeground : theme.text,
                          fontSize: 11,
                          fontWeight: '700',
                        }}
                      >
                        {ps.replaceAll('_', ' ')}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              <ActionButton
                label="Open Tournament Arena"
                variant="secondary"
                onPress={() => router.push(`/tournament/${String(ev.id)}`)}
              />
            </Card>
          ))}
        </>
      ) : null}

      {tab === 'disputes' ? (
        <>
          <Card>
            <FormField label="Rule Applied" value={ruleApplied} onChangeText={setRuleApplied} />
            <FormField label="Evidence Reference" value={evidenceRef} onChangeText={setEvidenceRef} />
          </Card>
          {disputes.map((d) => (
            <Card key={String(d.id)}>
              <View style={styles.rowBetween}>
                <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15, flex: 1 }}>
                  {String(d.tournament_title)} (R{String(d.round_number)} M{String(d.match_number)})
                </Text>
                <StatusPill
                  label={String(d.status).toUpperCase()}
                  tone={d.status === 'resolved' ? 'success' : d.status === 'appealed' ? 'warning' : 'danger'}
                />
              </View>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{String(d.reason)}</Text>
              {(d.status === 'open' || d.status === 'under_review') && d.entry_a_id && d.entry_b_id ? (
                <View style={styles.rowGap}>
                  <View style={{ flex: 1 }}>
                    <ActionButton
                      label={`Award ${String(d.entry_a_name)}`}
                      onPress={() => resolveDispute(String(d.id), String(d.entry_a_id))}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <ActionButton
                      label={`Award ${String(d.entry_b_name)}`}
                      variant="secondary"
                      onPress={() => resolveDispute(String(d.id), String(d.entry_b_id))}
                    />
                  </View>
                </View>
              ) : null}
              {d.status === 'appealed' && d.entry_a_id && d.entry_b_id ? (
                <View style={{ gap: Spacing.xs }}>
                  <ActionButton
                    label="Uphold Original Decision"
                    onPress={() => decideAppeal(String(d.id), 'upheld_original')}
                  />
                  <View style={styles.rowGap}>
                    <View style={{ flex: 1 }}>
                      <ActionButton
                        label={`Overturn -> ${String(d.entry_a_name)}`}
                        variant="secondary"
                        onPress={() => decideAppeal(String(d.id), 'overturned', String(d.entry_a_id))}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <ActionButton
                        label={`Overturn -> ${String(d.entry_b_name)}`}
                        variant="secondary"
                        onPress={() => decideAppeal(String(d.id), 'overturned', String(d.entry_b_id))}
                      />
                    </View>
                  </View>
                </View>
              ) : null}
            </Card>
          ))}
        </>
      ) : null}

      {tab === 'cases'
        ? cases.map((c) => (
            <Card key={String(c.id)}>
              <View style={styles.rowBetween}>
                <Text style={{ color: theme.text, fontWeight: '800', fontSize: 14 }}>
                  {String(c.category)} · {String(c.target_type)}
                </Text>
                <StatusPill label={String(c.status).toUpperCase()} tone="warning" />
              </View>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{String(c.reason)}</Text>
              {c.status === 'open' || c.status === 'appealed' ? (
                <View style={styles.rowGap}>
                  <View style={{ flex: 1 }}>
                    <ActionButton label="Resolve" onPress={() => decideCase(String(c.id), 'resolved')} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <ActionButton
                      label="Dismiss"
                      variant="secondary"
                      onPress={() => decideCase(String(c.id), 'dismissed')}
                    />
                  </View>
                </View>
              ) : null}
            </Card>
          ))
        : null}

      {tab === 'sanctions' ? (
        <Card>
          <SectionHeader
            title="Issue Account Sanction"
            subtitle="Permanent bans & ranking resets require 2-person approval"
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
            {players.map((p) => {
              const pid = String(p.id);
              const active = selectedSanctionUserId === pid;
              return (
                <Pressable
                  key={pid}
                  onPress={() => setSelectedSanctionUserId(pid)}
                  style={[
                    styles.smallChip,
                    {
                      backgroundColor: active ? theme.accent : theme.surfaceElevated,
                      borderColor: theme.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: active ? theme.accentForeground : theme.text,
                      fontSize: 12,
                      fontWeight: '700',
                    }}
                  >
                    {String(p.display_name)} ({String(p.account_status)})
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={{ gap: Spacing.sm, marginTop: Spacing.sm }}>
            <ActionButton label="Issue Warning" variant="secondary" onPress={() => issueSanction('warning')} />
            <ActionButton
              label="Temporary Suspension (72h)"
              variant="secondary"
              onPress={() => issueSanction('temporary_suspension')}
            />
            <ActionButton
              label="Request Ranking Reset (2-Person)"
              variant="danger"
              onPress={() => issueSanction('ranking_reset')}
            />
            <ActionButton
              label="Request Permanent Ban (2-Person)"
              variant="danger"
              onPress={() => issueSanction('permanent_ban')}
            />
          </View>
        </Card>
      ) : null}

      {tab === 'approvals'
        ? approvals.map((ap) => (
            <Card key={String(ap.id)}>
              <View style={styles.rowBetween}>
                <Text style={{ color: theme.text, fontWeight: '800', fontSize: 14 }}>
                  {String(ap.action_type)}
                </Text>
                <StatusPill label={String(ap.status)} tone="warning" />
              </View>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                Initiator: {String(ap.initiator_name)} · Reason: {String(ap.initiator_reason)}
              </Text>
              {ap.status === 'pending_second_approval' ? (
                <View style={styles.rowGap}>
                  <View style={{ flex: 1 }}>
                    <ActionButton
                      label="2nd Reviewer Approve"
                      onPress={() => reviewTwoPerson(String(ap.id), 'approved')}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <ActionButton
                      label="Reject"
                      variant="danger"
                      onPress={() => reviewTwoPerson(String(ap.id), 'rejected')}
                    />
                  </View>
                </View>
              ) : null}
            </Card>
          ))
        : null}

      {tab === 'rankings' && rankingAudit ? (
        <>
          <SectionHeader title={`Player Snapshots (${rankingAudit.playerSnapshots.length})`} />
          {rankingAudit.playerSnapshots.map((s) => (
            <Card key={String(s.id)}>
              <Text style={{ color: theme.text, fontWeight: '800', fontSize: 14 }}>
                {String(s.display_name)} · {String(s.season_score)} pts
              </Text>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                {String(s.game_title)} · {String(s.mode_name)} · Events: {String(s.verified_events_count)} · Formula: {String(s.formula_version)}
              </Text>
            </Card>
          ))}
          <SectionHeader title={`Host League Snapshots (${rankingAudit.hostSnapshots.length})`} />
          {rankingAudit.hostSnapshots.map((h) => (
            <Card key={String(h.id)}>
              <Text style={{ color: theme.text, fontWeight: '800', fontSize: 14 }}>
                {String(h.organization_name)} · {String(h.composite_score)}/100 ({String(h.rank_status)})
              </Text>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                {String(h.game_title)} · Events: {String(h.completed_events_count)} · Ratings: {String(h.valid_ratings_count)}
              </Text>
            </Card>
          ))}
        </>
      ) : null}

      {tab === 'audit'
        ? auditEntries.map((al) => (
            <Card key={String(al.id)}>
              <Text style={{ color: theme.accent, fontWeight: '800', fontSize: 13 }}>
                {String(al.action)} · {String(al.actor_role)}
              </Text>
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                {String(al.actor_name ?? 'System')} · {formatIstDateTime(String(al.created_at))}
              </Text>
              {al.reason ? (
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>Reason: {String(al.reason)}</Text>
              ) : null}
            </Card>
          ))
        : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  tabRow: {
    gap: Spacing.sm,
  },
  tabBtn: {
    minHeight: MIN_TOUCH_TARGET,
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
  rowGap: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  rowWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  smallChip: {
    minHeight: 36,
    borderWidth: 1,
    borderRadius: Radii.full,
    paddingHorizontal: Spacing.md,
    justifyContent: 'center',
  },
});
