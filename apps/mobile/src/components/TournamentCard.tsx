import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { TournamentSummary } from '@khelsetu/shared';
import { Spacing } from '@/constants/theme';
import { formatIstDateTime } from '@/lib/offline';
import {
  canShowTournamentJoinAction,
  getOpenSlotsLabel,
  getPrizeStatusLabel,
  getTournamentStatusPresentation,
} from '@/lib/presentation';
import { ActionButton, Card, StatusPill, useAppTheme } from './ui/primitives';

export function TournamentCard({
  tournament,
  onOpen,
}: {
  tournament: TournamentSummary;
  onOpen: () => void;
}) {
  const theme = useAppTheme();
  const statusPill = getTournamentStatusPresentation(tournament.status);
  const prizePill = getPrizeStatusLabel(tournament.prizeStatus);
  const joinAllowed = canShowTournamentJoinAction(tournament);

  return (
    <Card>
      <View style={styles.rowBetween}>
        <Text style={[styles.gameName, { color: theme.accent }]}>
          {tournament.gameTitle} · {tournament.modeName}
        </Text>
        <StatusPill label={statusPill.label} tone={statusPill.tone} />
      </View>

      <Text style={[styles.title, { color: theme.text }]}>{tournament.title}</Text>

      <View style={styles.pillRow}>
        {tournament.isDemoData ? <StatusPill label="DEMO" tone="info" /> : null}
        <StatusPill label={tournament.format.toUpperCase()} tone="neutral" />
        <StatusPill label={`Skill: ${tournament.skillBand}`} tone="neutral" />
        <StatusPill label={prizePill.label} tone={prizePill.tone} />
      </View>

      <View style={styles.metaGrid}>
        <Text style={[styles.metaLine, { color: theme.textSecondary }]}>
          Starts: {formatIstDateTime(tournament.startsAt)}
        </Text>
        <Text style={[styles.metaLine, { color: theme.textSecondary }]}>
          {getOpenSlotsLabel(tournament)} · Host: {tournament.hostName} (
          {tournament.hostRankStatus === 'established' ? 'Est.' : 'Prov.'}{' '}
          {Math.round(tournament.hostReputationScore)}/100)
        </Text>
        {tournament.prizeSummary ? (
          <Text style={[styles.metaLine, { color: theme.textSecondary }]}>
            Commitment: {tournament.prizeSummary}
          </Text>
        ) : null}
      </View>

      <ActionButton
        label={joinAllowed ? 'Join / View Bracket' : 'View Event Details'}
        variant={joinAllowed ? 'primary' : 'secondary'}
        onPress={onOpen}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  gameName: {
    fontSize: 12,
    fontWeight: '800',
    flex: 1,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaGrid: {
    gap: 4,
    marginVertical: 2,
  },
  metaLine: {
    fontSize: 13,
    lineHeight: 18,
  },
});
