import React, { useState } from 'react';
import { Alert, StyleSheet, Switch, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Spacing } from '@/constants/theme';
import {
  ActionButton,
  Card,
  ScreenContainer,
  SectionHeader,
  useAppTheme,
} from '@/components/ui/primitives';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function PrivacyControlsScreen() {
  const theme = useAppTheme();
  const { me, refreshMe, signOut } = useAuth();
  const [saving, setSaving] = useState(false);

  if (!me) {
    return (
      <ScreenContainer>
        <Card>
          <Text style={{ color: theme.textSecondary }}>Sign in to manage privacy and data controls.</Text>
          <ActionButton label="Sign In" onPress={() => router.push('/auth')} />
        </Card>
      </ScreenContainer>
    );
  }

  const updatePref = async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      await apiClient.request('/api/v1/me/privacy', {
        method: 'PATCH',
        body: patch,
      });
      await refreshMe();
    } catch (err) {
      Alert.alert('Update Failed', err instanceof Error ? err.message : 'Retry');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    try {
      const data = await apiClient.request<{ exportedAt: string; verifiedResults: unknown[] }>(
        '/api/v1/me/export',
      );
      Alert.alert(
        'Data Export Ready',
        `Generated DPDP export at ${data.exportedAt} (${data.verifiedResults.length} verified results included).`,
      );
    } catch (err) {
      Alert.alert('Export Error', err instanceof Error ? err.message : 'Retry');
    }
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      'Delete Account?',
      'This anonymizes your profile, deletes linked game IDs, and revokes all active sessions.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Account',
          style: 'destructive',
          onPress: async () => {
            try {
              await apiClient.request('/api/v1/me', { method: 'DELETE' });
              await signOut();
              router.replace('/(tabs)');
            } catch (err) {
              Alert.alert('Delete Failed', err instanceof Error ? err.message : 'Retry');
            }
          },
        },
      ],
    );
  };

  return (
    <ScreenContainer>
      <SectionHeader title="Profile Visibility" />
      <Card>
        <View style={styles.rowGap}>
          {(['public', 'community', 'private'] as const).map((vis) => (
            <View key={vis} style={{ flex: 1 }}>
              <ActionButton
                label={vis}
                variant={me.user.profile_visibility === vis ? 'primary' : 'secondary'}
                disabled={saving}
                onPress={() => updatePref({ profileVisibility: vis })}
              />
            </View>
          ))}
        </View>
      </Card>

      <SectionHeader title="Passport & Notification Controls" />
      <Card>
        <View style={styles.toggleRow}>
          <Text style={{ color: theme.text, flex: 1 }}>Show Game IDs / Handles</Text>
          <Switch
            value={me.user.show_game_ids}
            onValueChange={(v) => updatePref({ showGameIds: v })}
          />
        </View>
        <View style={styles.toggleRow}>
          <Text style={{ color: theme.text, flex: 1 }}>Show Clips Portfolio</Text>
          <Switch
            value={me.user.show_clips}
            onValueChange={(v) => updatePref({ showClips: v })}
          />
        </View>
        <View style={styles.toggleRow}>
          <Text style={{ color: theme.text, flex: 1 }}>Show Availability</Text>
          <Switch
            value={me.user.show_availability}
            onValueChange={(v) => updatePref({ showAvailability: v })}
          />
        </View>
        <View style={styles.toggleRow}>
          <Text style={{ color: theme.text, flex: 1 }}>Discoverable in Teammate Scouting</Text>
          <Switch
            value={me.user.scouting_discoverable}
            onValueChange={(v) => updatePref({ scoutingDiscoverable: v })}
          />
        </View>
        <View style={styles.toggleRow}>
          <Text style={{ color: theme.text, flex: 1 }}>Non-Essential Alerts</Text>
          <Switch
            value={me.user.non_essential_notifications}
            onValueChange={(v) => updatePref({ nonEssentialNotifications: v })}
          />
        </View>
      </Card>

      <SectionHeader title="DPDP Rights: Export & Deletion" />
      <Card>
        <ActionButton label="Export My Personal Data (JSON)" variant="secondary" onPress={handleExport} />
        <ActionButton label="Delete My Account" variant="danger" onPress={handleDeleteAccount} />
      </Card>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  rowGap: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
});
