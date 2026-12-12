import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { router } from 'expo-router';
import type { GameSummary } from '@khelsetu/shared';
import { MIN_TOUCH_TARGET, Radii, Spacing } from '@/constants/theme';
import {
  ActionButton,
  Card,
  FormField,
  ScreenContainer,
  SectionHeader,
  StatusPill,
  useAppTheme,
} from '@/components/ui/primitives';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function ProfileScreen() {
  const theme = useAppTheme();
  const { me, isOffline, lastSyncAt, pendingActions, refreshMe, signOut } = useAuth();

  // Game account link state
  const [games, setGames] = useState<GameSummary[]>([]);
  const [editingHandle, setEditingHandle] = useState(false);
  const [handleGameId, setHandleGameId] = useState('');
  const [inGameHandle, setInGameHandle] = useState('');
  const [inGameUid, setInGameUid] = useState('');

  // Profile & portfolio editor state
  const [editingProfile, setEditingProfile] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [primaryRole, setPrimaryRole] = useState('');
  const [skillBand, setSkillBand] = useState<'beginner' | 'intermediate' | 'advanced' | 'pro'>('intermediate');
  const [availabilityStatus, setAvailabilityStatus] = useState<'looking_for_team' | 'open_to_scrims' | 'busy'>('open_to_scrims');
  const [languagesText, setLanguagesText] = useState('English, Hindi');
  const [clipsText, setClipsText] = useState('');
  const [portfolioOptIn, setPortfolioOptIn] = useState(false);

  const [saving, setSaving] = useState(false);
  const isStaff = me?.user.role === 'admin' || me?.user.role === 'moderator';

  const regionCode = me?.user.region_code ?? 'IN';

  useEffect(() => {
    apiClient
      .getGames(regionCode)
      .then((res) => {
        setGames(res.data.games);
        if (res.data.games[0]) {
          setHandleGameId((prev) => prev || res.data.games[0].id);
        }
      })
      .catch(() => {});
  }, [regionCode]);

  const toggleEditProfile = () => {
    if (!editingProfile && me) {
      setDisplayName(me.user.display_name);
      setBio(me.user.bio ?? '');
      setPrimaryRole(me.user.primary_role ?? 'Flex');
      setSkillBand(me.user.skill_band);
      setAvailabilityStatus(me.user.availability_status);
      setLanguagesText((me.user.preferred_languages ?? []).join(', '));
      setClipsText((me.user.clip_links ?? []).join('\n'));
      setPortfolioOptIn(Boolean(me.user.portfolio_opt_in));
    }
    setEditingProfile((v) => !v);
  };

  const handleSaveProfile = async () => {
    if (displayName.trim().length < 2) {
      Alert.alert('Display Name Required', 'Enter at least 2 characters.');
      return;
    }
    const preferredLanguages = languagesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 5);
    const clipLinks = clipsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 5);

    setSaving(true);
    try {
      await apiClient.request('/api/v1/me/profile', {
        method: 'PATCH',
        body: {
          displayName: displayName.trim(),
          bio: bio.trim(),
          primaryRole: primaryRole.trim() || 'Flex',
          skillBand,
          availabilityStatus,
          preferredLanguages,
          clipLinks,
          portfolioOptIn,
        },
      });
      setEditingProfile(false);
      await refreshMe();
    } catch (err) {
      Alert.alert('Could Not Update Profile', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveGameAccount = async () => {
    if (!inGameHandle.trim()) {
      Alert.alert('Handle Required', 'Enter your in-game handle.');
      return;
    }
    const selectedGame = games.find((g) => g.id === handleGameId);
    if (!selectedGame) {
      Alert.alert('Game Required', 'Select a game first.');
      return;
    }
    setSaving(true);
    try {
      await apiClient.request('/api/v1/me/game-accounts', {
        method: 'POST',
        body: {
          gameId: selectedGame.id,
          platform: selectedGame.platform,
          inGameHandle: inGameHandle.trim(),
          inGameUid: inGameUid.trim() || undefined,
        },
      });
      setInGameHandle('');
      setInGameUid('');
      setEditingHandle(false);
      await refreshMe();
    } catch (err) {
      Alert.alert('Could Not Save', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenContainer
      onRefresh={refreshMe}
      isOffline={isOffline}
      lastUpdatedAt={lastSyncAt}
      pendingCount={pendingActions.length}
    >
      {!me ? (
        <Card>
          <SectionHeader
            title="Player Passport"
            subtitle="Sign in to access your profile, teams, and tournaments"
          />
          <ActionButton label="Sign In / Sign Up" onPress={() => router.push('/auth')} />
        </Card>
      ) : (
        <>
          <Card>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.name, { color: theme.text }]}>{me.user.display_name}</Text>
                <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                  {me.user.email} · {me.user.region_code}
                </Text>
              </View>
              <StatusPill label={me.user.role.toUpperCase()} tone="info" />
            </View>
            <View style={styles.pillRow}>
              <StatusPill label={`Role: ${me.user.primary_role}`} tone="neutral" />
              <StatusPill label={`Skill: ${me.user.skill_band}`} tone="neutral" />
              <StatusPill label={`Visibility: ${me.user.profile_visibility}`} tone="info" />
              {me.user.portfolio_opt_in ? (
                <StatusPill label="Portfolio Opt-In" tone="success" />
              ) : null}
            </View>
            {me.user.bio ? (
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{me.user.bio}</Text>
            ) : null}
            {me.user.preferred_languages?.length ? (
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                Languages: {me.user.preferred_languages.join(', ')} · Availability: {me.user.availability_status}
              </Text>
            ) : null}
            {me.user.clip_links?.length ? (
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                Clips ({me.user.clip_links.length}): {me.user.clip_links.join(' · ')}
              </Text>
            ) : null}
            <ActionButton
              label={editingProfile ? 'Cancel Edit' : 'Edit Passport & Portfolio'}
              variant="secondary"
              onPress={toggleEditProfile}
            />
          </Card>

          {editingProfile ? (
            <Card>
              <SectionHeader title="Edit Player Passport" />
              <FormField label="Display Name" value={displayName} onChangeText={setDisplayName} />
              <FormField label="Primary Role" placeholder="e.g. IGL, Fragger, Flex" value={primaryRole} onChangeText={setPrimaryRole} />
              <FormField label="Bio" placeholder="Playstyle & team experience" value={bio} onChangeText={setBio} multiline />
              <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>Skill Band</Text>
              <View style={styles.rowGap}>
                {(['beginner', 'intermediate', 'advanced', 'pro'] as const).map((band) => (
                  <Pressable
                    key={band}
                    onPress={() => setSkillBand(band)}
                    style={[
                      styles.chipBtn,
                      {
                        backgroundColor: skillBand === band ? theme.accent : theme.surfaceElevated,
                        borderColor: theme.border,
                      },
                    ]}
                  >
                    <Text style={{ color: skillBand === band ? theme.accentForeground : theme.text, fontWeight: '700', fontSize: 12 }}>
                      {band}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>Availability</Text>
              <View style={styles.rowGap}>
                {(['looking_for_team', 'open_to_scrims', 'busy'] as const).map((av) => (
                  <Pressable
                    key={av}
                    onPress={() => setAvailabilityStatus(av)}
                    style={[
                      styles.chipBtn,
                      {
                        backgroundColor: availabilityStatus === av ? theme.accent : theme.surfaceElevated,
                        borderColor: theme.border,
                      },
                    ]}
                  >
                    <Text style={{ color: availabilityStatus === av ? theme.accentForeground : theme.text, fontWeight: '700', fontSize: 11 }}>
                      {av.replaceAll('_', ' ')}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <FormField
                label="Languages (comma-separated)"
                placeholder="English, Hindi, Tamil"
                value={languagesText}
                onChangeText={setLanguagesText}
              />
              <FormField
                label="Clip URLs (one per line, optional)"
                placeholder="https://example.com/clip1"
                value={clipsText}
                onChangeText={setClipsText}
                multiline
                autoCapitalize="none"
              />
              <View style={styles.switchRow}>
                <Text style={{ color: theme.text, flex: 1, fontSize: 13 }}>
                  Opt-in public verified portfolio (clips & tournament achievements)
                </Text>
                <Switch value={portfolioOptIn} onValueChange={setPortfolioOptIn} />
              </View>
              <ActionButton label="Save Passport" loading={saving} onPress={handleSaveProfile} />
            </Card>
          ) : null}

          <SectionHeader
            title="Game Accounts"
            subtitle="Verification status is server-controlled"
            actionLabel={editingHandle ? 'Cancel' : 'Link Handle'}
            onAction={() => setEditingHandle((v) => !v)}
          />

          {editingHandle ? (
            <Card>
              <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>Select Game</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
                {games.map((g) => {
                  const active = handleGameId === g.id;
                  return (
                    <Pressable
                      key={g.id}
                      onPress={() => setHandleGameId(g.id)}
                      style={[
                        styles.chipBtn,
                        {
                          backgroundColor: active ? theme.accent : theme.surfaceElevated,
                          borderColor: theme.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: active ? theme.accentForeground : theme.text,
                          fontWeight: '700',
                          fontSize: 12,
                        }}
                      >
                        {g.title}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
              <FormField
                label="In-Game Handle"
                placeholder="Enter exact in-game name"
                value={inGameHandle}
                onChangeText={setInGameHandle}
              />
              <FormField
                label="In-Game UID (Optional)"
                placeholder="Numeric UID"
                value={inGameUid}
                onChangeText={setInGameUid}
              />
              <ActionButton
                label="Save Self-Reported Account"
                loading={saving}
                onPress={handleSaveGameAccount}
              />
            </Card>
          ) : null}

          {me.gameAccounts.length === 0 ? (
            <Card>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                No game accounts linked yet.
              </Text>
            </Card>
          ) : (
            me.gameAccounts.map((acc) => (
              <Card key={acc.id}>
                <View style={styles.rowBetween}>
                  <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15 }}>
                    {acc.game_title}
                  </Text>
                  <StatusPill
                    label={acc.verification_status.replaceAll('_', ' ')}
                    tone={
                      acc.verification_status === 'publisher_verified' ||
                      acc.verification_status === 'manually_reviewed'
                        ? 'success'
                        : acc.verification_status === 'rejected'
                          ? 'danger'
                          : 'warning'
                    }
                  />
                </View>
                <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                  Handle: {acc.in_game_handle}
                  {acc.in_game_uid ? ` · UID: ${acc.in_game_uid}` : ''}
                </Text>
                {acc.review_note ? (
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>{acc.review_note}</Text>
                ) : null}
              </Card>
            ))
          )}

          <SectionHeader title="Verified Tournament Results" />
          {me.verifiedResults.length === 0 ? (
            <Card>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                Complete verified tournaments to build your official competitive record.
              </Text>
            </Card>
          ) : (
            me.verifiedResults.map((r) => (
              <Card key={r.id}>
                <View style={styles.rowBetween}>
                  <Text style={{ color: theme.text, fontWeight: '800', fontSize: 15, flex: 1 }}>
                    {r.tournament_title}
                  </Text>
                  <StatusPill label={`#${r.placement}`} tone="success" />
                </View>
                <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                  {r.game_title} · {r.event_points} pts ({r.verified_entries_count} verified entrants)
                </Text>
              </Card>
            ))
          )}
        </>
      )}

      <SectionHeader title="Platform Sections" />
      <Card>
        <View style={styles.menuStack}>
          <ActionButton
            label="Games Catalog (Mobile, PC & Console)"
            variant="secondary"
            onPress={() => router.push('/games')}
          />
          <ActionButton
            label="Host Center (Apply & Manage Events)"
            variant="secondary"
            onPress={() => router.push('/host-center')}
          />
          <ActionButton
            label="Host League (Organizer Rankings)"
            variant="secondary"
            onPress={() => router.push('/host-league')}
          />
          <ActionButton
            label={`Notifications${me && me.unreadNotificationsCount > 0 ? ` (${me.unreadNotificationsCount})` : ''}`}
            variant="secondary"
            onPress={() => router.push('/notifications')}
          />
          {me ? (
            <ActionButton
              label="Privacy, Data Export & Account Deletion"
              variant="secondary"
              onPress={() => router.push('/privacy')}
            />
          ) : null}
          {isStaff ? (
            <ActionButton
              label="Admin & Moderation (Staff Only)"
              variant="primary"
              onPress={() => router.push('/admin')}
            />
          ) : null}
          {me ? (
            <ActionButton label="Sign Out" variant="danger" onPress={signOut} />
          ) : null}
        </View>
      </Card>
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
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chipBtn: {
    minHeight: MIN_TOUCH_TARGET - 8,
    borderWidth: 1,
    borderRadius: Radii.full,
    paddingHorizontal: Spacing.md,
    justifyContent: 'center',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  name: {
    fontSize: 20,
    fontWeight: '900',
  },
  menuStack: {
    gap: Spacing.sm,
  },
});
