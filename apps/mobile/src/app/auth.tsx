import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { router } from 'expo-router';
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

export default function AuthScreen() {
  const theme = useAppTheme();
  const { signIn, signUp, announce } = useAuth();
  const [mode, setMode] = useState<'signin' | 'signup' | 'recover'>('signin');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [ageYears, setAgeYears] = useState('20');
  const [guardianConsent, setGuardianConsent] = useState(false);

  const [recoveryToken, setRecoveryToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [recoveryRequested, setRecoveryRequested] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSignIn = async () => {
    setErrorMsg(null);
    setLoading(true);
    try {
      await signIn(email.trim(), password);
      announce('Signed in successfully');
      router.back();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSignUp = async () => {
    setErrorMsg(null);
    const parsedAge = Number(ageYears);
    if (!Number.isInteger(parsedAge) || parsedAge < 13 || parsedAge > 120) {
      setErrorMsg('Minimum age is 13. Enter a valid age.');
      return;
    }
    if (parsedAge < 18 && !guardianConsent) {
      setErrorMsg('Parent/guardian consent confirmation is required for players aged 13–17.');
      return;
    }
    setLoading(true);
    try {
      await signUp({
        email: email.trim(),
        password,
        displayName: displayName.trim(),
        regionCode: 'IN',
        ageYears: parsedAge,
        guardianConsentConfirmed: parsedAge >= 18 ? true : guardianConsent,
      });
      announce('Account created');
      router.back();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign up failed');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestRecovery = async () => {
    setErrorMsg(null);
    setLoading(true);
    try {
      const res = await apiClient.request<{
        ok: boolean;
        message: string;
        devRecoveryToken?: string;
      }>('/api/v1/auth/recovery/request', {
        method: 'POST',
        body: { email: email.trim() },
      });
      setRecoveryRequested(true);
      if (res.devRecoveryToken) {
        setRecoveryToken(res.devRecoveryToken);
      }
      Alert.alert('Recovery Queued', res.message);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Recovery request failed');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmRecovery = async () => {
    setErrorMsg(null);
    setLoading(true);
    try {
      await apiClient.request('/api/v1/auth/recovery/confirm', {
        method: 'POST',
        body: { token: recoveryToken.trim(), newPassword },
      });
      Alert.alert('Password Reset', 'You can now sign in with your new password.');
      setMode('signin');
      setPassword(newPassword);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not reset password');
    } finally {
      setLoading(false);
    }
  };

  const quickDemoLogin = async (demoEmail: string) => {
    setErrorMsg(null);
    setLoading(true);
    try {
      await signIn(demoEmail, 'DemoPass#2026');
      announce(`Signed in as demo account ${demoEmail}`);
      router.back();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Demo login failed — is the API running?');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScreenContainer>
      <View style={styles.segmentRow}>
        {[
          { id: 'signin', label: 'Sign In' },
          { id: 'signup', label: 'Sign Up' },
          { id: 'recover', label: 'Recover' },
        ].map((tab) => {
          const active = mode === tab.id;
          return (
            <Pressable
              key={tab.id}
              onPress={() => {
                setMode(tab.id as typeof mode);
                setErrorMsg(null);
              }}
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
                }}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {errorMsg ? (
        <Card style={{ backgroundColor: theme.dangerBg, borderColor: theme.danger }}>
          <Text style={{ color: theme.danger, fontWeight: '700' }}>{errorMsg}</Text>
        </Card>
      ) : null}

      <Card>
        <FormField
          label="Email"
          placeholder="you@example.in"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
        />

        {mode === 'signup' ? (
          <>
            <FormField
              label="Player Display Name"
              placeholder="e.g. Aarav_IN"
              value={displayName}
              onChangeText={setDisplayName}
            />
            <FormField
              label="Age (Minimum 13)"
              value={ageYears}
              onChangeText={setAgeYears}
              keyboardType="number-pad"
              helper="We collect minimum data only. Players aged 13–17 require guardian consent."
            />
            {Number(ageYears) < 18 ? (
              <View style={styles.switchRow}>
                <Text style={{ color: theme.text, flex: 1, fontSize: 13 }}>
                  Parent/guardian consent confirmed for minor account
                </Text>
                <Switch value={guardianConsent} onValueChange={setGuardianConsent} />
              </View>
            ) : null}
          </>
        ) : null}

        {mode !== 'recover' ? (
          <FormField
            label="Password"
            placeholder="Minimum 8 characters"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
          />
        ) : null}

        {mode === 'signin' ? (
          <ActionButton label="Sign In" loading={loading} onPress={handleSignIn} />
        ) : mode === 'signup' ? (
          <ActionButton label="Create India Player Account" loading={loading} onPress={handleSignUp} />
        ) : (
          <>
            <ActionButton
              label="Send Recovery Token"
              loading={loading}
              onPress={handleRequestRecovery}
            />
            {recoveryRequested ? (
              <>
                <FormField
                  label="Recovery Token"
                  value={recoveryToken}
                  onChangeText={setRecoveryToken}
                  autoCapitalize="none"
                />
                <FormField
                  label="New Password"
                  value={newPassword}
                  onChangeText={setNewPassword}
                  secureTextEntry
                />
                <ActionButton
                  label="Confirm Password Reset"
                  loading={loading}
                  onPress={handleConfirmRecovery}
                />
              </>
            ) : null}
          </>
        )}
      </Card>

      {__DEV__ ? (
        <Card>
          <SectionHeader
            title="Demo Pilot Accounts"
            subtitle="Local dev/pilot testing only (explicitly labelled demo data)"
          />
          <StatusPill label="DEV / PILOT SANDBOX ONLY" tone="warning" />
          <View style={styles.demoStack}>
            <ActionButton
              label="Sign In as Player (player1@khelsetu.demo)"
              variant="secondary"
              onPress={() => quickDemoLogin('player1@khelsetu.demo')}
            />
            <ActionButton
              label="Sign In as Host (host1@khelsetu.demo)"
              variant="secondary"
              onPress={() => quickDemoLogin('host1@khelsetu.demo')}
            />
            <ActionButton
              label="Sign In as Moderator (mod@khelsetu.demo)"
              variant="secondary"
              onPress={() => quickDemoLogin('mod@khelsetu.demo')}
            />
            <ActionButton
              label="Sign In as Ops Admin (admin@khelsetu.demo)"
              variant="secondary"
              onPress={() => quickDemoLogin('admin@khelsetu.demo')}
            />
          </View>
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
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  demoStack: {
    gap: Spacing.sm,
  },
});
