import { describe, expect, it } from 'vitest';
import {
  buildDeterministicSeedOrder,
  computeEventScore,
  computeHostLeagueScore,
  computePlayerSeasonScore,
  generateSingleEliminationBracket,
  getPlacementBasePoints,
} from '../src/index.js';

describe('bracket generation & deterministic byes', () => {
  it('builds standard deterministic seed pairings', () => {
    expect(buildDeterministicSeedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(buildDeterministicSeedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it('generates Round 1 byes for non-power-of-two entrants (5 entrants -> size 8)', () => {
    const entrants = [1, 2, 3, 4, 5].map((seed) => ({
      entryId: `entry-${seed}`,
      displayName: `Player ${seed}`,
      seed,
      registeredAt: `2026-06-01T10:0${seed}:00.000Z`,
    }));

    const bracket = generateSingleEliminationBracket(entrants);
    expect(bracket.bracketSize).toBe(8);
    expect(bracket.totalRounds).toBe(3);
    expect(bracket.matches).toHaveLength(7);

    const round1 = bracket.matches.filter((m) => m.roundNumber === 1);
    const byes = round1.filter((m) => m.status === 'bye');
    const ready = round1.filter((m) => m.status === 'ready');
    expect(byes).toHaveLength(3);
    expect(ready).toHaveLength(1);

    // Top 3 seeds receive the 3 Round 1 byes and auto-advance to Round 2
    const byeWinners = byes.map((m) => m.winnerEntryId).sort();
    expect(byeWinners).toEqual(['entry-1', 'entry-2', 'entry-3']);

    // Seeds 4 & 5 play in Round 1
    expect([ready[0].entryAId, ready[0].entryBId].sort()).toEqual(['entry-4', 'entry-5']);
  });
});

describe('player leaderboard scoring', () => {
  it('awards exact MVP base placement points', () => {
    expect(getPlacementBasePoints(1)).toBe(100);
    expect(getPlacementBasePoints(2)).toBe(75);
    expect(getPlacementBasePoints(3)).toBe(55);
    expect(getPlacementBasePoints(4)).toBe(55);
    expect(getPlacementBasePoints(5)).toBe(35);
    expect(getPlacementBasePoints(8)).toBe(35);
    expect(getPlacementBasePoints(9)).toBe(20);
    expect(getPlacementBasePoints(16)).toBe(20);
    expect(getPlacementBasePoints(17)).toBe(10);
  });

  it('excludes events with < 8 verified entrants and unresolved/disqualified results', () => {
    expect(
      computeEventScore({
        placement: 1,
        verifiedEntries: 7,
        isFinalized: true,
        isDisqualified: false,
      }).eventScore,
    ).toBe(0);

    expect(
      computeEventScore({
        placement: 1,
        verifiedEntries: 16,
        isFinalized: false,
        isDisqualified: false,
      }).eventScore,
    ).toBe(0);

    expect(
      computeEventScore({
        placement: 1,
        verifiedEntries: 16,
        isFinalized: true,
        isDisqualified: true,
      }).eventScore,
    ).toBe(0);

    // 16 entrants => multiplier sqrt(16/16) = 1.0 => 100 pts
    expect(
      computeEventScore({
        placement: 1,
        verifiedEntries: 16,
        isFinalized: true,
        isDisqualified: false,
      }).eventScore,
    ).toBe(100);

    // 64 entrants => multiplier capped at 1.5 => 150 pts
    expect(
      computeEventScore({
        placement: 1,
        verifiedEntries: 64,
        isFinalized: true,
        isDisqualified: false,
      }).eventScore,
    ).toBe(150);
  });

  it('sums only best 5 verified event scores for season ranking', () => {
    const res = computePlayerSeasonScore([10, 50, 100, 75, 20, 150, 35]);
    expect(res.countedScores).toEqual([150, 100, 75, 50, 35]);
    expect(res.seasonScore).toBe(410);
  });
});

describe('host league scoring & smoothing', () => {
  it('stays provisional below thresholds and smooths small satisfaction samples toward neutral 60', () => {
    const provisional = computeHostLeagueScore({
      reliabilityScore: 100,
      fairOperationsScore: 100,
      rawSatisfactionSum0to100: 100, // single 5-star review (100)
      validRatingsCount: 1,
      repeatParticipationScore: 80,
      policySafetyScore: 100,
      completedEventsCount: 1,
      uniqueCheckedInParticipants: 10,
    });

    expect(provisional.status).toBe('provisional');
    // (100 * 1 + 60 * 10) / 11 = 63.64
    expect(provisional.smoothedSatisfaction).toBeCloseTo(63.64, 2);
  });

  it('becomes established once >= 3 events, >= 30 unique checked-in participants, and >= 10 ratings', () => {
    const established = computeHostLeagueScore({
      reliabilityScore: 95,
      fairOperationsScore: 90,
      rawSatisfactionSum0to100: 900,
      validRatingsCount: 10,
      repeatParticipationScore: 80,
      policySafetyScore: 100,
      completedEventsCount: 3,
      uniqueCheckedInParticipants: 30,
    });

    expect(established.status).toBe('established');
    expect(established.compositeScore).toBeGreaterThan(80);
  });
});
