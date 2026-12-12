import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { GameSummary } from '@khelsetu/shared';
import { Spacing } from '@/constants/theme';
import { getGameAvailabilityPresentation } from '@/lib/presentation';
import { ActionButton, Card, StatusPill, useAppTheme } from './ui/primitives';

export function GameCard({
  game,
  onInspectTournaments,
}: {
  game: GameSummary;
  onInspectTournaments?: () => void;
}) {
  const theme = useAppTheme();
  const availability = getGameAvailabilityPresentation(game.availabilityState);

  return (
    <Card>
      <View style={styles.topRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: theme.text }]}>{game.title}</Text>
          <Text style={[styles.meta, { color: theme.textSecondary }]}>
            {game.publisher} · {game.platform.toUpperCase()} · {game.regionCode}
          </Text>
        </View>
        <StatusPill label={availability.label} tone={availability.tone} />
      </View>

      {game.isDemoData ? <StatusPill label="DEMO SANDBOX" tone="info" /> : null}

      {game.policySummary ? (
        <View style={styles.policyBox}>
          <Text style={[styles.policyLine, { color: theme.textSecondary }]}>
            Tier: {game.policySummary.tournamentLicenseTier}
          </Text>
          <Text style={[styles.policyLine, { color: theme.textSecondary }]}>
            API: {game.policySummary.apiApproval}
          </Text>
          <Text style={[styles.policyLine, { color: theme.textSecondary }]}>
            Status note: {game.policySummary.restrictions}
          </Text>
        </View>
      ) : null}

      {/* Never show a tournament join button for a game not approved for the user's region */}
      {availability.canShowJoinButton && game.canJoin && onInspectTournaments ? (
        <ActionButton
          label="View Approved Tournaments"
          onPress={onInspectTournaments}
          accessibilityHint={`Open approved tournaments for ${game.title}`}
        />
      ) : (
        <Text style={[styles.blockedNote, { color: theme.textMuted }]}>
          Tournament registration & community hosting locked until regional review is Approved.
        </Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
  },
  meta: {
    fontSize: 13,
    marginTop: 2,
  },
  policyBox: {
    gap: 3,
    marginTop: 4,
  },
  policyLine: {
    fontSize: 12,
    lineHeight: 17,
  },
  blockedNote: {
    fontSize: 12,
    fontStyle: 'italic',
    marginTop: 4,
  },
});
