import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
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
import { ApiError, apiClient } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

interface TeamRow {
  id: string;
  name: string;
  tag: string;
  game_title: string;
  mode_name: string;
  team_size: number;
  max_substitutes: number;
  region_code: string;
  preferred_language: string;
  skill_band: string;
  my_role?: string;
  my_membership_status?: string;
  active_member_count: number;
}

interface DiscoverPlayer {
  id: string;
  display_name: string;
  region_code: string;
  primary_role: string;
  skill_band: string;
  availability_status: string | null;
  preferred_languages: string[];
}

export default function TeamsScreen() {
  const theme = useAppTheme();
  const { me } = useAuth();
  const [view, setView] = useState<'my_teams' | 'discover' | 'create'>('my_teams');
  const [myTeams, setMyTeams] = useState<TeamRow[]>([]);
  const [allTeams, setAllTeams] = useState<TeamRow[]>([]);
  const [players, setPlayers] = useState<DiscoverPlayer[]>([]);
  const [games, setGames] = useState<GameSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create team form state (preserved across recoverable errors)
  const [teamName, setTeamName] = useState('');
  const [teamTag, setTeamTag] = useState('');
  const [selectedGameId, setSelectedGameId] = useState('');
  const [selectedModeId, setSelectedModeId] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Teammate filter
  const [roleFilter, setRoleFilter] = useState('');
  const [skillFilter, setSkillFilter] = useState('');
  const [languageFilter, setLanguageFilter] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState('');

  const load = useCallback(async () => {
    try {
      setError(null);
      const [gRes, allRes] = await Promise.all([
        apiClient.getGames(me?.user.region_code ?? 'IN'),
        apiClient.request<{ teams: TeamRow[] }>('/api/v1/teams'),
      ]);
      setGames(gRes.data.games);
      setAllTeams(allRes.teams);

      const teamGames = gRes.data.games.filter((g) => g.modes.some((m) => m.format === 'team'));
      if (teamGames[0]) {
        setSelectedGameId((prev) => prev || teamGames[0].id);
        const firstTeamMode = teamGames[0].modes.find((m) => m.format === 'team');
        if (firstTeamMode) {
          setSelectedModeId((prev) => prev || firstTeamMode.id);
        }
      }

      if (me) {
        const [mineRes, discRes] = await Promise.all([
          apiClient.request<{ teams: TeamRow[] }>('/api/v1/teams?mineOnly=true'),
          apiClient.request<{ players: DiscoverPlayer[] }>(
            `/api/v1/teams/discover/players?${new URLSearchParams({
              ...(roleFilter.trim() ? { role: roleFilter.trim() } : {}),
              ...(skillFilter.trim() ? { skillBand: skillFilter.trim().toLowerCase() } : {}),
              ...(languageFilter.trim() ? { language: languageFilter.trim() } : {}),
              ...(availabilityFilter.trim() ? { availability: availabilityFilter.trim() } : {}),
            }).toString()}`,
          ),
        ]);
        setMyTeams(mineRes.teams);
        setPlayers(discRes.players);
      } else {
        setMyTeams([]);
        setPlayers([]);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load teams');
    } finally {
      setLoading(false);
    }
  }, [availabilityFilter, languageFilter, me, roleFilter, skillFilter]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const handleRespondInvite = async (teamId: string, accept: boolean) => {
    try {
      await apiClient.request(`/api/v1/teams/${teamId}/respond`, {
        method: 'POST',
        body: { accept },
      });
      await load();
    } catch (err) {
      Alert.alert('Invite Error', err instanceof Error ? err.message : 'Could not update invite');
    }
  };

  const handleCreateTeam = async () => {
    if (!me) {
      router.push('/auth');
      return;
    }
    if (!selectedGameId || !selectedModeId) {
      Alert.alert('Select Game & Mode', 'Choose a game and team mode first.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiClient.request<{ team: { id: string } }>('/api/v1/teams', {
        method: 'POST',
        body: {
          name: teamName.trim(),
          tag: teamTag.trim().toUpperCase(),
          gameId: selectedGameId,
          modeId: selectedModeId,
          regionCode: me.user.region_code,
          skillBand: me.user.skill_band,
        },
      });
      setTeamName('');
      setTeamTag('');
      setView('my_teams');
      await load();
      router.push(`/team/${res.team.id}`);
    } catch (err) {
      Alert.alert('Could Not Create Team', err instanceof Error ? err.message : 'Try again');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedGame = games.find((g) => g.id === selectedGameId);
  const teamModes = selectedGame?.modes.filter((m) => m.format === 'team') ?? [];

  return (
    <ScreenContainer refreshing={loading} onRefresh={load}>
      <View style={styles.segmentRow}>
        {[
          { id: 'my_teams', label: 'Teams' },
          { id: 'discover', label: 'Find Players' },
          { id: 'create', label: 'Create' },
        ].map((tab) => {
          const active = view === tab.id;
          return (
            <Pressable
              key={tab.id}
              onPress={() => setView(tab.id as typeof view)}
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
                  fontSize: 13,
                }}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {error ? <EmptyRetryState title="Teams Unavailable" message={error} onRetry={load} /> : null}

      {view === 'my_teams' ? (
        <>
          {!me ? (
            <Card>
              <Text style={[styles.heading, { color: theme.text }]}>Sign in to manage rosters</Text>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                Create game-scoped teams, accept roster invites, and register for squad tournaments.
              </Text>
              <ActionButton label="Sign In" onPress={() => router.push('/auth')} />
            </Card>
          ) : (
            <>
              <SectionHeader title="My Teams & Invites" />
              {myTeams.length === 0 ? (
                <Card>
                  <Text style={{ color: theme.textSecondary, fontSize: 14 }}>
                    You are not on any roster yet. Create a team or browse recruiting teams below.
                  </Text>
                </Card>
              ) : (
                myTeams.map((t) => (
                  <Card key={t.id}>
                    <View style={styles.rowBetween}>
                      <Text style={[styles.heading, { color: theme.text }]}>
                        [{t.tag}] {t.name}
                      </Text>
                      <StatusPill
                        label={
                          t.my_membership_status === 'invited'
                            ? 'Invited'
                            : `Role: ${t.my_role ?? 'member'}`
                        }
                        tone={t.my_membership_status === 'invited' ? 'warning' : 'success'}
                      />
                    </View>
                    <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                      {t.game_title} · {t.mode_name} · {t.active_member_count}/{t.team_size + t.max_substitutes} players
                    </Text>
                    {t.my_membership_status === 'invited' ? (
                      <View style={styles.rowGap}>
                        <View style={{ flex: 1 }}>
                          <ActionButton
                            label="Accept Invite"
                            onPress={() => handleRespondInvite(t.id, true)}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <ActionButton
                            label="Decline"
                            variant="secondary"
                            onPress={() => handleRespondInvite(t.id, false)}
                          />
                        </View>
                      </View>
                    ) : (
                      <ActionButton
                        label="Open Roster & History"
                        variant="secondary"
                        onPress={() => router.push(`/team/${t.id}`)}
                      />
                    )}
                  </Card>
                ))
              )}
            </>
          )}

          <SectionHeader title="Recruiting Teams in India" />
          {allTeams.map((t) => (
            <Card key={t.id}>
              <Text style={[styles.heading, { color: theme.text }]}>
                [{t.tag}] {t.name}
              </Text>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                {t.game_title} · {t.mode_name} · Skill: {t.skill_band} · {t.preferred_language}
              </Text>
              <ActionButton
                label="View Roster"
                variant="secondary"
                onPress={() => router.push(`/team/${t.id}`)}
              />
            </Card>
          ))}
        </>
      ) : null}

      {view === 'discover' ? (
        <>
          <SectionHeader
            title="Teammate Discovery"
            subtitle="Only players who opt into scouting discoverability appear here"
          />
          {!me ? (
            <Card>
              <Text style={{ color: theme.textSecondary, fontSize: 14 }}>
                Sign in to search discoverable players by role, language, and skill band.
              </Text>
              <ActionButton label="Sign In" onPress={() => router.push('/auth')} />
            </Card>
          ) : (
            <>
              <Card>
                <FormField
                  label="Filter by Role"
                  placeholder="e.g. IGL, Fragger, Support"
                  value={roleFilter}
                  onChangeText={setRoleFilter}
                />
                <FormField
                  label="Filter by Skill Band"
                  placeholder="beginner, intermediate, advanced, pro"
                  value={skillFilter}
                  onChangeText={setSkillFilter}
                  autoCapitalize="none"
                />
                <FormField
                  label="Filter by Language"
                  placeholder="e.g. Hindi, English, Tamil"
                  value={languageFilter}
                  onChangeText={setLanguageFilter}
                />
                <FormField
                  label="Filter by Availability"
                  placeholder="looking_for_team or open_to_scrims"
                  value={availabilityFilter}
                  onChangeText={setAvailabilityFilter}
                  autoCapitalize="none"
                />
                <ActionButton label="Apply Filters" variant="secondary" onPress={load} />
              </Card>

              {players.length === 0 ? (
                <EmptyRetryState
                  title="No discoverable players matched"
                  message="Try broadening your role or skill filters."
                  onRetry={load}
                />
              ) : (
                players.map((p) => (
                  <Card key={p.id}>
                    <View style={styles.rowBetween}>
                      <Text style={[styles.heading, { color: theme.text }]}>{p.display_name}</Text>
                      <StatusPill label={p.skill_band} tone="info" />
                    </View>
                    <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                      Role: {p.primary_role} · Region: {p.region_code}
                      {p.availability_status ? ` · ${p.availability_status}` : ''}
                    </Text>
                    <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                      Languages: {p.preferred_languages.join(', ')}
                    </Text>
                    <ActionButton
                      label="Inspect Player Passport"
                      variant="secondary"
                      onPress={() => router.push(`/player/${p.id}`)}
                    />
                  </Card>
                ))
              )}
            </>
          )}
        </>
      ) : null}

      {view === 'create' ? (
        <Card>
          <SectionHeader
            title="Create Team"
            subtitle="Teams are scoped to a specific game & mode"
          />
          <FormField
            label="Team Name"
            placeholder="e.g. Pune Phantoms"
            value={teamName}
            onChangeText={setTeamName}
          />
          <FormField
            label="Team Tag (2-6 chars)"
            placeholder="e.g. PNP"
            value={teamTag}
            onChangeText={setTeamTag}
            autoCapitalize="characters"
            maxLength={6}
          />
          <Text style={[styles.label, { color: theme.text }]}>Select Game</Text>
          {games
            .filter((g) => g.modes.some((m) => m.format === 'team'))
            .map((g) => {
              const active = selectedGameId === g.id;
              return (
                <Pressable
                  key={g.id}
                  onPress={() => {
                    setSelectedGameId(g.id);
                    const firstMode = g.modes.find((m) => m.format === 'team');
                    setSelectedModeId(firstMode?.id ?? '');
                  }}
                  style={[
                    styles.selectRow,
                    {
                      backgroundColor: active ? theme.surfaceElevated : 'transparent',
                      borderColor: active ? theme.accent : theme.border,
                    },
                  ]}
                >
                  <Text style={{ color: theme.text, fontWeight: '700' }}>{g.title}</Text>
                  <StatusPill label={g.availabilityState} tone={g.availabilityState === 'Available' ? 'success' : 'neutral'} />
                </Pressable>
              );
            })}

          {teamModes.length > 0 ? (
            <>
              <Text style={[styles.label, { color: theme.text }]}>Select Team Mode</Text>
              {teamModes.map((m) => {
                const active = selectedModeId === m.id;
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => setSelectedModeId(m.id)}
                    style={[
                      styles.selectRow,
                      {
                        backgroundColor: active ? theme.surfaceElevated : 'transparent',
                        borderColor: active ? theme.accent : theme.border,
                      },
                    ]}
                  >
                    <Text style={{ color: theme.text, fontWeight: '700' }}>
                      {m.name} ({m.teamSize} starters + {m.maxSubstitutes} sub)
                    </Text>
                  </Pressable>
                );
              })}
            </>
          ) : null}

          <ActionButton
            label="Create Team"
            loading={submitting}
            onPress={handleCreateTeam}
          />
        </Card>
      ) : null}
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
  heading: {
    fontSize: 16,
    fontWeight: '800',
  },
  label: {
    fontSize: 14,
    fontWeight: '700',
    marginTop: 4,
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
