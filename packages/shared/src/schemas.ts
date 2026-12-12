import { z } from 'zod';

export const SignUpSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  displayName: z.string().min(2).max(50),
  regionCode: z.string().min(2).max(10).default('IN'),
  ageYears: z.number().int().min(13).max(120),
  guardianConsentConfirmed: z.boolean().default(false),
});

export const SignInSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const PasswordRecoveryRequestSchema = z.object({
  email: z.string().email(),
});

export const PasswordRecoveryConfirmSchema = z.object({
  token: z.string().min(12),
  newPassword: z.string().min(8).max(128),
});

export const UpdateProfileSchema = z.object({
  displayName: z.string().min(2).max(50).optional(),
  bio: z.string().max(400).optional(),
  primaryRole: z.string().max(40).optional(),
  skillBand: z.enum(['beginner', 'intermediate', 'advanced', 'pro']).optional(),
  availabilityStatus: z.enum(['looking_for_team', 'open_to_scrims', 'busy']).optional(),
  preferredLanguages: z.array(z.string().max(30)).max(5).optional(),
  clipLinks: z.array(z.string().url().max(300)).max(5).optional(),
  portfolioOptIn: z.boolean().optional(),
});

export const UpdatePrivacySchema = z.object({
  profileVisibility: z.enum(['public', 'community', 'private']).optional(),
  showClips: z.boolean().optional(),
  showGameIds: z.boolean().optional(),
  showAvailability: z.boolean().optional(),
  scoutingDiscoverable: z.boolean().optional(),
  nonEssentialNotifications: z.boolean().optional(),
  pushNotificationsEnabled: z.boolean().optional(),
});

export const UpsertGameAccountSchema = z.object({
  gameId: z.string().uuid(),
  platform: z.enum(['mobile', 'pc', 'console', 'cross_platform']),
  inGameHandle: z.string().min(2).max(60),
  inGameUid: z.string().max(60).optional(),
});

export const CreateTeamSchema = z.object({
  name: z.string().min(3).max(40),
  tag: z.string().min(2).max(6).toUpperCase(),
  gameId: z.string().uuid(),
  modeId: z.string().uuid(),
  regionCode: z.string().min(2).max(10).default('IN'),
  preferredLanguage: z.string().min(2).max(30).default('English/Hindi'),
  skillBand: z.enum(['beginner', 'intermediate', 'advanced', 'pro']).default('intermediate'),
  recruitingOpen: z.boolean().default(true),
});

export const InviteTeamMemberSchema = z.object({
  targetUserId: z.string().uuid(),
  role: z.enum(['manager', 'starter', 'substitute']).default('starter'),
});

export const HostApplicationSchema = z.object({
  organizationName: z.string().min(3).max(80),
  regionCode: z.string().min(2).max(10).default('IN'),
  experienceSummary: z.string().min(20).max(1000),
  contactChannel: z.string().min(3).max(120),
  acceptedHostRules: z.literal(true),
});

export const CreateTournamentSchema = z.object({
  title: z.string().min(5).max(100),
  gameId: z.string().uuid(),
  modeId: z.string().uuid(),
  gameConfigVersionId: z.string().uuid(),
  regionCode: z.string().min(2).max(10).default('IN'),
  season: z.string().min(3).max(30).default('2026-S1'),
  skillBand: z.enum(['beginner', 'intermediate', 'advanced', 'pro', 'open']).default('open'),
  capacity: z.number().int().min(4).max(128),
  startsAt: z.string().datetime(),
  registrationDeadline: z.string().datetime(),
  checkInOpensAt: z.string().datetime(),
  checkInClosesAt: z.string().datetime(),
  rulesSummary: z.string().min(10).max(2000),
  prizeCommitment: z
    .object({
      prizeSource: z.string().min(2).max(120),
      totalValueInrLabel: z.string().min(1).max(80),
      eligibilityTerms: z.string().min(5).max(500),
      teamSplitTerms: z.string().min(3).max(300),
      termsUrlOrNote: z.string().max(300).optional(),
    })
    .optional(),
});

export const RegisterTournamentSchema = z.object({
  teamId: z.string().uuid().optional(),
  rosterUserIds: z.array(z.string().uuid()).max(10).optional(),
});

export const SubmitMatchReportSchema = z.object({
  reportedWinnerEntryId: z.string().uuid(),
  scoreSummary: z.string().min(1).max(60),
  evidenceAssetIds: z.array(z.string().uuid()).max(4).default([]),
  notes: z.string().max(400).optional(),
});

export const CreateDisputeSchema = z.object({
  reason: z.string().min(10).max(500),
  evidenceAssetIds: z.array(z.string().uuid()).max(4).default([]),
});

export const ResolveDisputeSchema = z.object({
  winnerEntryId: z.string().uuid(),
  ruleApplied: z.string().min(3).max(200),
  decisionReason: z.string().min(10).max(1000),
  evidenceReference: z.string().min(2).max(500),
  appealDeadlineHours: z.number().int().min(1).max(168).default(48),
});

export const AppealDisputeSchema = z.object({
  reason: z.string().min(10).max(1000),
  evidenceReference: z.string().min(2).max(500).optional(),
});

export const AdminResolveAppealSchema = z.object({
  outcome: z.enum(['upheld_original', 'overturned']),
  winnerEntryId: z.string().uuid().optional(),
  ruleApplied: z.string().min(3).max(200),
  decisionReason: z.string().min(10).max(1000),
  evidenceReference: z.string().min(2).max(500),
});

export const SubmitHostFeedbackSchema = z.object({
  rating: z.number().int().min(1).max(5),
  fairnessScore: z.number().int().min(1).max(5),
  communicationScore: z.number().int().min(1).max(5),
  comment: z.string().max(400).optional(),
});

export const CreateModerationReportSchema = z.object({
  targetType: z.enum(['user', 'team', 'tournament', 'host', 'match', 'feedback']),
  targetId: z.string().uuid(),
  category: z.enum([
    'harassment',
    'cheating_suspicion',
    'fake_result',
    'prize_violation',
    'ineligible_account',
    'host_appeal',
    'other',
  ]),
  reason: z.string().min(10).max(1000),
});

export const AdminGamePolicyDecisionSchema = z.object({
  gameId: z.string().uuid(),
  regionCode: z.string().min(2).max(10).default('IN'),
  availabilityState: z.enum(['Candidate', 'Under review', 'Available', 'Unavailable']),
  publisher: z.string().min(2).max(100),
  apiApproval: z.string().min(2).max(100),
  tournamentLicenseTier: z.string().min(2).max(100),
  prizeSponsorLimits: z.string().min(2).max(300),
  brandingStreamingRules: z.string().min(2).max(300),
  allowedTerritory: z.string().min(2).max(100),
  evidenceLink: z.string().min(3).max(300),
  restrictions: z.string().min(2).max(500),
  expiryDate: z.string().datetime().nullable(),
  reason: z.string().min(5).max(500),
});

export const AdminHostApplicationDecisionSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  reason: z.string().min(5).max(500),
});

export const AdminSanctionRequestSchema = z.object({
  targetUserId: z.string().uuid(),
  actionType: z.enum(['warning', 'temporary_suspension', 'permanent_ban', 'ranking_reset']),
  reason: z.string().min(10).max(500),
  durationHours: z.number().int().min(1).max(8760).optional(),
});

export const AdminSecondApprovalSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  reason: z.string().min(5).max(500),
});
