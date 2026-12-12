import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
  useColorScheme,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  type AppPalette,
  Colors,
  MIN_TOUCH_TARGET,
  Radii,
  Spacing,
} from '@/constants/theme';
import type { BadgeTone } from '@/lib/presentation';
import { formatLastUpdatedLabel } from '@/lib/offline';

export function useAppTheme(): AppPalette {
  const scheme = useColorScheme();
  return scheme === 'light' ? Colors.light : Colors.dark;
}

export function ScreenContainer({
  children,
  refreshing,
  onRefresh,
  isOffline,
  lastUpdatedAt,
  pendingCount = 0,
  scrollable = true,
}: {
  children: React.ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  isOffline?: boolean;
  lastUpdatedAt?: string | null;
  pendingCount?: number;
  scrollable?: boolean;
}) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();

  const statusBanner =
    isOffline || pendingCount > 0 || lastUpdatedAt ? (
      <View
        style={[
          styles.syncBanner,
          {
            backgroundColor: isOffline ? theme.warningBg : theme.surfaceElevated,
            borderColor: theme.border,
          },
        ]}
        accessible
        accessibilityLiveRegion="polite"
      >
        <Text
          style={{
            color: isOffline ? theme.warning : theme.textSecondary,
            fontSize: 12,
            fontWeight: '600',
          }}
        >
          {isOffline
            ? `Offline mode · ${formatLastUpdatedLabel(lastUpdatedAt, true)}`
            : formatLastUpdatedLabel(lastUpdatedAt, false)}
          {pendingCount > 0 ? ` · ${pendingCount} pending sync` : ''}
        </Text>
      </View>
    ) : null;

  return (
    <View style={[styles.safe, { backgroundColor: theme.background, paddingTop: insets.top }]}>
      {scrollable ? (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={Boolean(refreshing)}
                onRefresh={onRefresh}
                tintColor={theme.accent}
              />
            ) : undefined
          }
        >
          {statusBanner}
          {children}
        </ScrollView>
      ) : (
        <View style={styles.scrollContent}>
          {statusBanner}
          {children}
        </View>
      )}
    </View>
  );
}

export function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
}) {
  const theme = useAppTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.surface,
          borderColor: theme.border,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function SectionHeader({
  title,
  subtitle,
  actionLabel,
  onAction,
}: {
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const theme = useAppTheme();
  return (
    <View style={styles.sectionHeader}>
      <View style={{ flex: 1 }}>
        <Text
          accessibilityRole="header"
          style={[styles.sectionTitle, { color: theme.text }]}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.sectionSubtitle, { color: theme.textSecondary }]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          style={styles.inlineLinkBtn}
        >
          <Text style={{ color: theme.accent, fontWeight: '700', fontSize: 14 }}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function StatusPill({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: BadgeTone;
}) {
  const theme = useAppTheme();
  const palette = {
    success: { bg: theme.successBg, fg: theme.success },
    warning: { bg: theme.warningBg, fg: theme.warning },
    danger: { bg: theme.dangerBg, fg: theme.danger },
    info: { bg: theme.infoBg, fg: theme.info },
    neutral: { bg: theme.neutralBg, fg: theme.textSecondary },
  }[tone];

  return (
    <View style={[styles.pill, { backgroundColor: palette.bg }]}>
      <Text style={[styles.pillText, { color: palette.fg }]}>{label}</Text>
    </View>
  );
}

export function ActionButton({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  disabled?: boolean;
  loading?: boolean;
  accessibilityHint?: string;
}) {
  const theme = useAppTheme();
  const isDisabled = disabled || loading;

  const bg =
    variant === 'primary'
      ? theme.accent
      : variant === 'danger'
        ? theme.danger
        : variant === 'secondary'
          ? theme.surfaceElevated
          : 'transparent';

  const fg =
    variant === 'primary'
      ? theme.accentForeground
      : variant === 'danger'
        ? '#FFFFFF'
        : variant === 'secondary'
          ? theme.text
          : theme.accent;

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: bg,
          borderColor: variant === 'secondary' ? theme.border : 'transparent',
          borderWidth: variant === 'secondary' ? 1 : 0,
          opacity: isDisabled ? 0.5 : pressed ? 0.85 : 1,
        },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function FormField({
  label,
  helper,
  ...props
}: TextInputProps & {
  label: string;
  helper?: string;
}) {
  const theme = useAppTheme();
  return (
    <View style={styles.fieldWrap}>
      <Text style={[styles.fieldLabel, { color: theme.text }]}>{label}</Text>
      <TextInput
        placeholderTextColor={theme.textMuted}
        accessibilityLabel={label}
        {...props}
        style={[
          styles.input,
          {
            backgroundColor: theme.surfaceElevated,
            borderColor: theme.border,
            color: theme.text,
          },
          props.style,
        ]}
      />
      {helper ? (
        <Text style={[styles.fieldHelper, { color: theme.textSecondary }]}>
          {helper}
        </Text>
      ) : null}
    </View>
  );
}

export function EmptyRetryState({
  title,
  message,
  loading = false,
  onRetry,
}: {
  title: string;
  message: string;
  loading?: boolean;
  onRetry?: () => void;
}) {
  const theme = useAppTheme();
  return (
    <Card style={styles.emptyCard}>
      {loading ? (
        <ActivityIndicator size="large" color={theme.accent} />
      ) : null}
      <Text style={[styles.emptyTitle, { color: theme.text }]}>{title}</Text>
      <Text style={[styles.emptyMsg, { color: theme.textSecondary }]}>
        {message}
      </Text>
      {onRetry && !loading ? (
        <View style={{ width: '100%', marginTop: Spacing.sm }}>
          <ActionButton label="Retry" variant="secondary" onPress={onRetry} />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  scrollContent: {
    padding: Spacing.lg,
    gap: Spacing.md,
    paddingBottom: 40,
  },
  syncBanner: {
    borderWidth: 1,
    borderRadius: Radii.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  card: {
    borderWidth: 1,
    borderRadius: Radii.lg,
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  sectionTitle: {
    fontSize: 19,
    fontWeight: '800',
  },
  sectionSubtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  inlineLinkBtn: {
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
    paddingHorizontal: Spacing.sm,
  },
  pill: {
    alignSelf: 'flex-start',
    borderRadius: Radii.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  button: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: Radii.md,
    paddingHorizontal: Spacing.lg,
    justifyContent: 'center',
    alignItems: 'center',
  },
  buttonText: {
    fontSize: 15,
    fontWeight: '700',
  },
  fieldWrap: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 14,
    fontWeight: '700',
  },
  input: {
    minHeight: MIN_TOUCH_TARGET,
    borderWidth: 1,
    borderRadius: Radii.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    fontSize: 15,
  },
  fieldHelper: {
    fontSize: 12,
  },
  emptyCard: {
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.xl,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyMsg: {
    fontSize: 14,
    textAlign: 'center',
  },
});
