export type UserRole = 'player' | 'host' | 'moderator' | 'admin';

export type GameAvailabilityState =
  | 'Candidate'
  | 'Under review'
  | 'Available'
  | 'Unavailable';

export type GamePlatform = 'mobile' | 'pc' | 'console' | 'cross_platform';

export type GameAccountVerificationStatus =
  | 'self_reported'
  | 'pending'
  | 'publisher_verified'
  | 'manually_reviewed'
  | 'rejected';

export type TournamentState =
  | 'draft'
  | 'published'
  | 'registration_open'
  | 'registration_closed'
  | 'check_in'
  | 'live'
  | 'results_pending'
  | 'completed'
  | 'cancelled'
  | 'abandoned';

export type PrizeStatus =
  | 'planned'
  | 'secured'
  | 'eligible'
  | 'paid_externally'
  | 'failed'
  | 'under_review';

export type SkillBand = 'beginner' | 'intermediate' | 'advanced' | 'pro';
export type ProfileVisibility = 'public' | 'community' | 'private';

export interface GameSummary {
  id: string;
  slug: string;
  title: string;
  publisher: string;
  platform: GamePlatform;
  category: 'Mobile Games' | 'PC Games' | 'Console/Cross-Platform Games';
  availabilityState: GameAvailabilityState;
  regionCode: string;
  isDemoData: boolean;
  canHost: boolean;
  canJoin: boolean;
  policySummary: {
    apiApproval: string;
    tournamentLicenseTier: string;
    prizeSponsorLimits: string;
    allowedTerritory: string;
    requiredDisclaimer: string;
    reviewDate: string;
    expiryDate: string | null;
    restrictions: string;
    evidenceLink: string;
  } | null;
  modes: GameModeSummary[];
}

export interface GameModeSummary {
  id: string;
  slug: string;
  name: string;
  format: 'solo' | 'team';
  teamSize: number;
  maxSubstitutes: number;
  latestConfigVersionId: string | null;
}

export interface TournamentSummary {
  id: string;
  title: string;
  gameId: string;
  gameTitle: string;
  gameAvailabilityState: GameAvailabilityState;
  modeId: string;
  modeName: string;
  platform: GamePlatform;
  regionCode: string;
  season: string;
  format: 'solo' | 'team';
  bracketFormat: 'single_elimination';
  status: TournamentState;
  skillBand: SkillBand | 'open';
  capacity: number;
  registeredCount: number;
  checkedInCount: number;
  startsAt: string;
  registrationDeadline: string;
  checkInOpensAt: string;
  checkInClosesAt: string;
  timezone: string;
  hostId: string;
  hostName: string;
  hostRankStatus: 'provisional' | 'established';
  hostReputationScore: number;
  prizeStatus: PrizeStatus | 'none';
  prizeSummary: string | null;
  rulesSummary: string;
  isDemoData: boolean;
  updatedAt: string;
}

export interface BracketMatchNode {
  id: string;
  tournamentId: string;
  roundNumber: number;
  matchNumber: number;
  entryAId: string | null;
  entryAName: string | null;
  entryBId: string | null;
  entryBName: string | null;
  winnerEntryId: string | null;
  status: 'pending' | 'ready' | 'bye' | 'disputed' | 'confirmed';
  nextMatchId: string | null;
  nextSlot: 'a' | 'b' | null;
  scheduledAt: string | null;
  roomCode: string | null;
  isFrozen: boolean;
}

export interface PlayerLeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  regionCode: string;
  gameId: string;
  modeId: string;
  platform: GamePlatform;
  season: string;
  seasonScore: number;
  verifiedEventsCount: number;
  verifiedMatchesCount: number;
  countedEventsCount: number;
  formulaVersion: string;
}

export interface HostLeagueEntry {
  rank: number | null;
  hostId: string;
  organizationName: string;
  gameId: string;
  regionCode: string;
  season: string;
  status: 'provisional' | 'established';
  compositeScore: number;
  components: {
    reliability: number;
    fairOperations: number;
    participantSatisfaction: number;
    participantSatisfactionSmoothed: number;
    repeatParticipation: number;
    policySafety: number;
  };
  sampleSize: {
    completedEvents: number;
    uniqueCheckedInParticipants: number;
    validRatings: number;
  };
  lastChangeReason: string | null;
  formulaVersion: string;
}
