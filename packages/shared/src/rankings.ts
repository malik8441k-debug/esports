export const PLAYER_LEADERBOARD_FORMULA_VERSION = 'v1.0.0';
export const PLAYER_MIN_VERIFIED_ENTRANTS = 8;
export const PLAYER_BEST_N_EVENTS = 5;

export const HOST_LEAGUE_FORMULA_VERSION = 'v1.0.0';
export const HOST_LEAGUE_WEIGHTS = {
  reliability: 0.3,
  fairOperations: 0.25,
  participantSatisfaction: 0.2,
  repeatParticipation: 0.15,
  policySafety: 0.1,
} as const;

export const HOST_ESTABLISHED_THRESHOLDS = {
  minCompletedEvents: 3,
  minUniqueCheckedInParticipants: 30,
  minValidRatings: 10,
} as const;

export const HOST_SATISFACTION_PRIOR_WEIGHT = 10;
export const HOST_SATISFACTION_NEUTRAL_SCORE = 60; // Equivalent to 3.0 / 5.0

export function getPlacementBasePoints(placement: number): number {
  if (!Number.isInteger(placement) || placement < 1) {
    throw new Error('Placement must be a positive integer');
  }
  if (placement === 1) return 100;
  if (placement === 2) return 75;
  if (placement <= 4) return 55;
  if (placement <= 8) return 35;
  if (placement <= 16) return 20;
  return 10;
}

export function getEventSizeMultiplier(verifiedEntries: number): number {
  if (verifiedEntries < PLAYER_MIN_VERIFIED_ENTRANTS) {
    return 0;
  }
  return Math.min(1.5, Math.sqrt(verifiedEntries / 16));
}

export function computeEventScore(params: {
  placement: number;
  verifiedEntries: number;
  isFinalized: boolean;
  isDisqualified: boolean;
  isFabricated?: boolean;
}): {
  eligible: boolean;
  basePoints: number;
  multiplier: number;
  eventScore: number;
  reason: string;
} {
  if (!params.isFinalized) {
    return {
      eligible: false,
      basePoints: 0,
      multiplier: 0,
      eventScore: 0,
      reason: 'Result is unresolved/not finalized',
    };
  }
  if (params.isDisqualified || params.isFabricated) {
    return {
      eligible: false,
      basePoints: 0,
      multiplier: 0,
      eventScore: 0,
      reason: 'Disqualified or fabricated results earn 0 points',
    };
  }
  if (params.verifiedEntries < PLAYER_MIN_VERIFIED_ENTRANTS) {
    return {
      eligible: false,
      basePoints: getPlacementBasePoints(params.placement),
      multiplier: 0,
      eventScore: 0,
      reason: `Event has ${params.verifiedEntries} verified entrants (minimum ${PLAYER_MIN_VERIFIED_ENTRANTS} required)`,
    };
  }

  const basePoints = getPlacementBasePoints(params.placement);
  const multiplier = getEventSizeMultiplier(params.verifiedEntries);
  const eventScore = Math.round(basePoints * multiplier * 100) / 100;

  return {
    eligible: true,
    basePoints,
    multiplier: Math.round(multiplier * 10000) / 10000,
    eventScore,
    reason: 'Verified finalized tournament placement',
  };
}

export function computePlayerSeasonScore(eventScores: number[]): {
  seasonScore: number;
  countedScores: number[];
  formulaVersion: string;
  explanation: string;
} {
  const valid = eventScores
    .filter((s) => Number.isFinite(s) && s > 0)
    .sort((a, b) => b - a);
  const countedScores = valid.slice(0, PLAYER_BEST_N_EVENTS);
  const seasonScore =
    Math.round(countedScores.reduce((acc, s) => acc + s, 0) * 100) / 100;

  return {
    seasonScore,
    countedScores,
    formulaVersion: PLAYER_LEADERBOARD_FORMULA_VERSION,
    explanation: `Sum of best ${PLAYER_BEST_N_EVENTS} verified event scores (base placement points × min(1.5, sqrt(verified_entries / 16)), min ${PLAYER_MIN_VERIFIED_ENTRANTS} verified entrants).`,
  };
}

export interface HostLeagueMetricsInput {
  reliabilityScore: number; // 0..100
  fairOperationsScore: number; // 0..100
  rawSatisfactionSum0to100: number; // sum of valid participant ratings mapped to 0..100
  validRatingsCount: number;
  repeatParticipationScore: number; // 0..100
  policySafetyScore: number; // 0..100
  completedEventsCount: number;
  uniqueCheckedInParticipants: number;
}

export function computeHostLeagueScore(input: HostLeagueMetricsInput): {
  status: 'provisional' | 'established';
  compositeScore: number;
  smoothedSatisfaction: number;
  rawSatisfactionAverage: number;
  formulaVersion: string;
  explanation: string;
} {
  const clamp = (val: number) => Math.max(0, Math.min(100, val));
  const reliability = clamp(input.reliabilityScore);
  const fairOps = clamp(input.fairOperationsScore);
  const repeat = clamp(input.repeatParticipationScore);
  const safety = clamp(input.policySafetyScore);

  const rawSatisfactionAverage =
    input.validRatingsCount > 0
      ? clamp(input.rawSatisfactionSum0to100 / input.validRatingsCount)
      : HOST_SATISFACTION_NEUTRAL_SCORE;

  // Bayesian smoothing pulls small rating samples toward neutral (60/100)
  const smoothedSatisfaction =
    (clamp(rawSatisfactionAverage) * input.validRatingsCount +
      HOST_SATISFACTION_PRIOR_WEIGHT * HOST_SATISFACTION_NEUTRAL_SCORE) /
    (input.validRatingsCount + HOST_SATISFACTION_PRIOR_WEIGHT);

  const compositeScore =
    Math.round(
      (reliability * HOST_LEAGUE_WEIGHTS.reliability +
        fairOps * HOST_LEAGUE_WEIGHTS.fairOperations +
        smoothedSatisfaction * HOST_LEAGUE_WEIGHTS.participantSatisfaction +
        repeat * HOST_LEAGUE_WEIGHTS.repeatParticipation +
        safety * HOST_LEAGUE_WEIGHTS.policySafety) *
        100,
    ) / 100;

  const isEstablished =
    input.completedEventsCount >=
      HOST_ESTABLISHED_THRESHOLDS.minCompletedEvents &&
    input.uniqueCheckedInParticipants >=
      HOST_ESTABLISHED_THRESHOLDS.minUniqueCheckedInParticipants &&
    input.validRatingsCount >= HOST_ESTABLISHED_THRESHOLDS.minValidRatings;

  return {
    status: isEstablished ? 'established' : 'provisional',
    compositeScore,
    smoothedSatisfaction: Math.round(smoothedSatisfaction * 100) / 100,
    rawSatisfactionAverage: Math.round(rawSatisfactionAverage * 100) / 100,
    formulaVersion: HOST_LEAGUE_FORMULA_VERSION,
    explanation:
      'Weighted score: Reliability 30%, Fair Ops 25%, Smoothed Satisfaction 20%, Repeat Participation 15%, Policy & Safety 10%. Followers, paid promotion, and sponsorship have 0% weight.',
  };
}
