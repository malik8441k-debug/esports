-- 001_initial_schema.sql
-- KhelSetu India-First Mobile Esports Platform
-- PostgreSQL source-of-truth schema (no wallets, no entry-fee balances, no payout processing).

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'host', 'moderator', 'admin')),
  region_code TEXT NOT NULL DEFAULT 'IN',
  age_years INTEGER NOT NULL CHECK (age_years >= 13 AND age_years <= 120),
  guardian_consent_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'suspended', 'banned', 'deleted')),
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. user_preferences
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  profile_visibility TEXT NOT NULL DEFAULT 'community' CHECK (profile_visibility IN ('public', 'community', 'private')),
  show_clips BOOLEAN NOT NULL DEFAULT TRUE,
  show_game_ids BOOLEAN NOT NULL DEFAULT TRUE,
  show_availability BOOLEAN NOT NULL DEFAULT TRUE,
  scouting_discoverable BOOLEAN NOT NULL DEFAULT FALSE,
  non_essential_notifications BOOLEAN NOT NULL DEFAULT TRUE,
  push_notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  push_token TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (blocker_user_id, blocked_user_id),
  CHECK (blocker_user_id <> blocked_user_id)
);

-- 3. player_profiles
CREATE TABLE IF NOT EXISTS player_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  primary_role TEXT NOT NULL DEFAULT 'Flex',
  skill_band TEXT NOT NULL DEFAULT 'beginner' CHECK (skill_band IN ('beginner', 'intermediate', 'advanced', 'pro')),
  availability_status TEXT NOT NULL DEFAULT 'open_to_scrims' CHECK (availability_status IN ('looking_for_team', 'open_to_scrims', 'busy')),
  preferred_languages JSONB NOT NULL DEFAULT '["English", "Hindi"]'::jsonb,
  clip_links JSONB NOT NULL DEFAULT '[]'::jsonb,
  achievements JSONB NOT NULL DEFAULT '[]'::jsonb,
  portfolio_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. games
CREATE TABLE IF NOT EXISTS games (
  id UUID PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  publisher TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('mobile', 'pc', 'console', 'cross_platform')),
  category TEXT NOT NULL CHECK (category IN ('Mobile Games', 'PC Games', 'Console/Cross-Platform Games')),
  is_demo_data BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. game_modes
CREATE TABLE IF NOT EXISTS game_modes (
  id UUID PRIMARY KEY,
  game_id UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('solo', 'team')),
  team_size INTEGER NOT NULL CHECK (team_size >= 1 AND team_size <= 10),
  max_substitutes INTEGER NOT NULL DEFAULT 0 CHECK (max_substitutes >= 0 AND max_substitutes <= 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (game_id, slug)
);

-- 6. game_policy_reviews
CREATE TABLE IF NOT EXISTS game_policy_reviews (
  id UUID PRIMARY KEY,
  game_id UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  region_code TEXT NOT NULL DEFAULT 'IN',
  availability_state TEXT NOT NULL CHECK (availability_state IN ('Candidate', 'Under review', 'Available', 'Unavailable')),
  publisher TEXT NOT NULL,
  api_approval TEXT NOT NULL,
  tournament_license_tier TEXT NOT NULL,
  prize_sponsor_limits TEXT NOT NULL,
  branding_streaming_rules TEXT NOT NULL,
  allowed_territory TEXT NOT NULL,
  required_disclaimer TEXT NOT NULL,
  evidence_link TEXT NOT NULL,
  reviewer_id UUID REFERENCES users(id),
  review_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expiry_date TIMESTAMPTZ,
  restrictions TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (game_id, region_code)
);

-- 7. game_config_versions
CREATE TABLE IF NOT EXISTS game_config_versions (
  id UUID PRIMARY KEY,
  game_id UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  mode_id UUID NOT NULL REFERENCES game_modes(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  platform TEXT NOT NULL CHECK (platform IN ('mobile', 'pc', 'console', 'cross_platform')),
  region_code TEXT NOT NULL DEFAULT 'IN',
  format TEXT NOT NULL CHECK (format IN ('solo', 'team')),
  roster_size INTEGER NOT NULL CHECK (roster_size >= 1),
  max_substitutes INTEGER NOT NULL DEFAULT 0,
  maps_or_settings JSONB NOT NULL,
  scoring_rules JSONB NOT NULL,
  tie_breaks JSONB NOT NULL,
  match_format TEXT NOT NULL,
  default_capacity INTEGER NOT NULL CHECK (default_capacity >= 4 AND default_capacity <= 128),
  eligibility_rules JSONB NOT NULL,
  no_show_policy TEXT NOT NULL,
  result_method TEXT NOT NULL,
  evidence_rules TEXT NOT NULL,
  dispute_deadline_minutes INTEGER NOT NULL DEFAULT 30,
  permitted_formats JSONB NOT NULL DEFAULT '["single_elimination"]'::jsonb,
  branding_rules TEXT NOT NULL,
  prize_restrictions TEXT NOT NULL,
  required_disclaimer TEXT NOT NULL,
  review_date TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (mode_id, region_code, version_number)
);

-- 8. player_game_accounts
CREATE TABLE IF NOT EXISTS player_game_accounts (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('mobile', 'pc', 'console', 'cross_platform')),
  in_game_handle TEXT NOT NULL,
  in_game_uid TEXT,
  verification_status TEXT NOT NULL DEFAULT 'self_reported' CHECK (
    verification_status IN ('self_reported', 'pending', 'publisher_verified', 'manually_reviewed', 'rejected')
  ),
  review_note TEXT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, game_id, platform)
);

-- 9. teams
CREATE TABLE IF NOT EXISTS teams (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  tag TEXT NOT NULL,
  game_id UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  mode_id UUID NOT NULL REFERENCES game_modes(id) ON DELETE CASCADE,
  region_code TEXT NOT NULL DEFAULT 'IN',
  preferred_language TEXT NOT NULL DEFAULT 'English/Hindi',
  skill_band TEXT NOT NULL DEFAULT 'intermediate' CHECK (skill_band IN ('beginner', 'intermediate', 'advanced', 'pro')),
  recruiting_open BOOLEAN NOT NULL DEFAULT TRUE,
  captain_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (game_id, region_code, name)
);

-- 10. team_memberships (preserves roster history via left_at)
CREATE TABLE IF NOT EXISTS team_memberships (
  id UUID PRIMARY KEY,
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('captain', 'manager', 'starter', 'substitute')),
  status TEXT NOT NULL CHECK (status IN ('invited', 'active', 'left', 'removed')),
  invited_by_user_id UUID REFERENCES users(id),
  joined_at TIMESTAMPTZ,
  left_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_team_membership
  ON team_memberships (team_id, user_id)
  WHERE status IN ('invited', 'active');

-- 11. host_profiles
CREATE TABLE IF NOT EXISTS host_profiles (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  organization_name TEXT NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  rank_status TEXT NOT NULL DEFAULT 'provisional' CHECK (rank_status IN ('provisional', 'established')),
  accepted_host_rules_at TIMESTAMPTZ NOT NULL,
  suspension_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. host_applications
CREATE TABLE IF NOT EXISTS host_applications (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_name TEXT NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  experience_summary TEXT NOT NULL,
  contact_channel TEXT NOT NULL,
  accepted_host_rules BOOLEAN NOT NULL CHECK (accepted_host_rules = TRUE),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewer_id UUID REFERENCES users(id),
  review_reason TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. tournaments
CREATE TABLE IF NOT EXISTS tournaments (
  id UUID PRIMARY KEY,
  title TEXT NOT NULL,
  game_id UUID NOT NULL REFERENCES games(id),
  mode_id UUID NOT NULL REFERENCES game_modes(id),
  game_config_version_id UUID NOT NULL REFERENCES game_config_versions(id),
  host_id UUID NOT NULL REFERENCES host_profiles(id),
  region_code TEXT NOT NULL DEFAULT 'IN',
  season TEXT NOT NULL DEFAULT '2026-S1',
  format TEXT NOT NULL CHECK (format IN ('solo', 'team')),
  bracket_format TEXT NOT NULL DEFAULT 'single_elimination' CHECK (bracket_format = 'single_elimination'),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN (
      'draft',
      'published',
      'registration_open',
      'registration_closed',
      'check_in',
      'live',
      'results_pending',
      'completed',
      'cancelled',
      'abandoned'
    )
  ),
  skill_band TEXT NOT NULL DEFAULT 'open' CHECK (skill_band IN ('beginner', 'intermediate', 'advanced', 'pro', 'open')),
  capacity INTEGER NOT NULL CHECK (capacity >= 4 AND capacity <= 128),
  starts_at TIMESTAMPTZ NOT NULL,
  registration_deadline TIMESTAMPTZ NOT NULL,
  check_in_opens_at TIMESTAMPTZ NOT NULL,
  check_in_closes_at TIMESTAMPTZ NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  rules_summary TEXT NOT NULL,
  rules_locked_at TIMESTAMPTZ,
  rule_revision INTEGER NOT NULL DEFAULT 1,
  is_demo_data BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. tournament_entries
CREATE TABLE IF NOT EXISTS tournament_entries (
  id UUID PRIMARY KEY,
  tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  entrant_type TEXT NOT NULL CHECK (entrant_type IN ('solo', 'team')),
  user_id UUID REFERENCES users(id),
  team_id UUID REFERENCES teams(id),
  display_name TEXT NOT NULL,
  seed INTEGER,
  status TEXT NOT NULL DEFAULT 'registered' CHECK (
    status IN ('registered', 'checked_in', 'withdrawn', 'disqualified', 'no_show')
  ),
  checked_in_at TIMESTAMPTZ,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tournament_solo_entry
  ON tournament_entries (tournament_id, user_id)
  WHERE user_id IS NOT NULL AND status <> 'withdrawn';

CREATE UNIQUE INDEX IF NOT EXISTS uq_tournament_team_entry
  ON tournament_entries (tournament_id, team_id)
  WHERE team_id IS NOT NULL AND status <> 'withdrawn';

-- 15. entry_members
CREATE TABLE IF NOT EXISTS entry_members (
  id UUID PRIMARY KEY,
  tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  entry_id UUID NOT NULL REFERENCES tournament_entries(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('solo', 'captain', 'starter', 'substitute')),
  checked_in BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tournament_id, user_id)
);

-- 16. bracket_matches
CREATE TABLE IF NOT EXISTS bracket_matches (
  id UUID PRIMARY KEY,
  tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL CHECK (round_number >= 1),
  match_number INTEGER NOT NULL CHECK (match_number >= 1),
  entry_a_id UUID REFERENCES tournament_entries(id),
  entry_b_id UUID REFERENCES tournament_entries(id),
  winner_entry_id UUID REFERENCES tournament_entries(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'bye', 'disputed', 'confirmed')),
  next_match_id UUID REFERENCES bracket_matches(id),
  next_slot TEXT CHECK (next_slot IN ('a', 'b')),
  scheduled_at TIMESTAMPTZ,
  room_code TEXT,
  is_frozen BOOLEAN NOT NULL DEFAULT FALSE,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tournament_id, round_number, match_number)
);

-- 17. evidence_assets
CREATE TABLE IF NOT EXISTS evidence_assets (
  id UUID PRIMARY KEY,
  uploader_user_id UUID NOT NULL REFERENCES users(id),
  tournament_id UUID REFERENCES tournaments(id) ON DELETE CASCADE,
  match_id UUID REFERENCES bracket_matches(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 10485760),
  scan_status TEXT NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending', 'clean', 'quarantined')),
  uploaded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 18. match_reports (stores each side's report separately; never silently overwrites)
CREATE TABLE IF NOT EXISTS match_reports (
  id UUID PRIMARY KEY,
  match_id UUID NOT NULL REFERENCES bracket_matches(id) ON DELETE CASCADE,
  tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  entry_id UUID NOT NULL REFERENCES tournament_entries(id),
  submitted_by_user_id UUID NOT NULL REFERENCES users(id),
  reported_winner_entry_id UUID NOT NULL REFERENCES tournament_entries(id),
  score_summary TEXT NOT NULL,
  evidence_asset_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, entry_id)
);

-- 19. disputes
CREATE TABLE IF NOT EXISTS disputes (
  id UUID PRIMARY KEY,
  tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  match_id UUID NOT NULL REFERENCES bracket_matches(id) ON DELETE CASCADE,
  opened_by_user_id UUID NOT NULL REFERENCES users(id),
  opened_by_entry_id UUID REFERENCES tournament_entries(id),
  reason TEXT NOT NULL,
  evidence_asset_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'under_review', 'resolved', 'appealed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 20. dispute_decisions
CREATE TABLE IF NOT EXISTS dispute_decisions (
  id UUID PRIMARY KEY,
  dispute_id UUID NOT NULL UNIQUE REFERENCES disputes(id) ON DELETE CASCADE,
  match_id UUID NOT NULL REFERENCES bracket_matches(id) ON DELETE CASCADE,
  winner_entry_id UUID NOT NULL REFERENCES tournament_entries(id),
  evidence_reference TEXT NOT NULL,
  rule_applied TEXT NOT NULL,
  decision_reason TEXT NOT NULL,
  moderator_id UUID NOT NULL REFERENCES users(id),
  appeal_deadline TIMESTAMPTZ NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 21. player_results (finalized tournament placements only)
CREATE TABLE IF NOT EXISTS player_results (
  id UUID PRIMARY KEY,
  tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  entry_id UUID NOT NULL REFERENCES tournament_entries(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id UUID NOT NULL REFERENCES games(id),
  mode_id UUID NOT NULL REFERENCES game_modes(id),
  platform TEXT NOT NULL,
  region_code TEXT NOT NULL,
  season TEXT NOT NULL,
  placement INTEGER NOT NULL CHECK (placement >= 1),
  verified_entries_count INTEGER NOT NULL CHECK (verified_entries_count >= 0),
  verified_matches_count INTEGER NOT NULL CHECK (verified_matches_count >= 0),
  event_points NUMERIC(10, 2) NOT NULL DEFAULT 0,
  formula_version TEXT NOT NULL,
  is_finalized BOOLEAN NOT NULL DEFAULT FALSE,
  is_disqualified BOOLEAN NOT NULL DEFAULT FALSE,
  finalized_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tournament_id, user_id)
);

-- 22. player_rating_snapshots
CREATE TABLE IF NOT EXISTS player_rating_snapshots (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id UUID NOT NULL REFERENCES games(id),
  mode_id UUID NOT NULL REFERENCES game_modes(id),
  platform TEXT NOT NULL,
  region_code TEXT NOT NULL,
  season TEXT NOT NULL,
  season_score NUMERIC(10, 2) NOT NULL DEFAULT 0,
  verified_events_count INTEGER NOT NULL DEFAULT 0,
  verified_matches_count INTEGER NOT NULL DEFAULT 0,
  counted_events_count INTEGER NOT NULL DEFAULT 0,
  formula_version TEXT NOT NULL,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, game_id, mode_id, platform, region_code, season)
);

-- 23. host_rating_snapshots
CREATE TABLE IF NOT EXISTS host_rating_snapshots (
  id UUID PRIMARY KEY,
  host_id UUID NOT NULL REFERENCES host_profiles(id) ON DELETE CASCADE,
  game_id UUID NOT NULL REFERENCES games(id),
  region_code TEXT NOT NULL,
  season TEXT NOT NULL,
  rank_status TEXT NOT NULL CHECK (rank_status IN ('provisional', 'established')),
  composite_score NUMERIC(6, 2) NOT NULL,
  reliability_score NUMERIC(6, 2) NOT NULL,
  fair_operations_score NUMERIC(6, 2) NOT NULL,
  raw_satisfaction_score NUMERIC(6, 2) NOT NULL,
  smoothed_satisfaction_score NUMERIC(6, 2) NOT NULL,
  repeat_participation_score NUMERIC(6, 2) NOT NULL,
  policy_safety_score NUMERIC(6, 2) NOT NULL,
  completed_events_count INTEGER NOT NULL DEFAULT 0,
  unique_checked_in_participants INTEGER NOT NULL DEFAULT 0,
  valid_ratings_count INTEGER NOT NULL DEFAULT 0,
  last_change_reason TEXT,
  formula_version TEXT NOT NULL,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (host_id, game_id, region_code, season)
);

-- 24. host_feedback (one valid rating per checked-in participant per completed event)
CREATE TABLE IF NOT EXISTS host_feedback (
  id UUID PRIMARY KEY,
  tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  host_id UUID NOT NULL REFERENCES host_profiles(id) ON DELETE CASCADE,
  reviewer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  fairness_score INTEGER NOT NULL CHECK (fairness_score >= 1 AND fairness_score <= 5),
  communication_score INTEGER NOT NULL CHECK (communication_score >= 1 AND communication_score <= 5),
  comment TEXT,
  is_eligible BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tournament_id, reviewer_user_id)
);

-- 25. learning_resources
CREATE TABLE IF NOT EXISTS learning_resources (
  id UUID PRIMARY KEY,
  game_id UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  content_body TEXT NOT NULL,
  creator_attribution TEXT NOT NULL,
  source_url TEXT,
  skill_band TEXT NOT NULL CHECK (skill_band IN ('beginner', 'intermediate', 'advanced', 'pro')),
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_reviewed_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 26. notifications
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (
    category IN ('registration', 'check_in', 'match', 'result_deadline', 'dispute', 'event_change', 'prize_status', 'system')
  ),
  is_essential BOOLEAN NOT NULL DEFAULT TRUE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  deep_link TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 27. prize_commitments (commitment & status reference ONLY — zero wallet/balance/payout fields)
CREATE TABLE IF NOT EXISTS prize_commitments (
  id UUID PRIMARY KEY,
  tournament_id UUID NOT NULL UNIQUE REFERENCES tournaments(id) ON DELETE CASCADE,
  prize_source TEXT NOT NULL,
  total_value_inr_label TEXT NOT NULL,
  eligibility_terms TEXT NOT NULL,
  team_split_terms TEXT NOT NULL,
  terms_note TEXT,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (
    status IN ('planned', 'secured', 'eligible', 'paid_externally', 'failed', 'under_review')
  ),
  updated_by_user_id UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 28. moderation_cases
CREATE TABLE IF NOT EXISTS moderation_cases (
  id UUID PRIMARY KEY,
  reporter_user_id UUID NOT NULL REFERENCES users(id),
  target_type TEXT NOT NULL CHECK (target_type IN ('user', 'team', 'tournament', 'host', 'match', 'feedback')),
  target_id UUID NOT NULL,
  category TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'investigating', 'resolved', 'dismissed', 'appealed')),
  assigned_moderator_id UUID REFERENCES users(id),
  resolution_note TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS two_person_approvals (
  id UUID PRIMARY KEY,
  action_type TEXT NOT NULL CHECK (action_type IN ('permanent_ban', 'ranking_reset', 'post_event_prize_correction')),
  target_type TEXT NOT NULL,
  target_id UUID NOT NULL,
  payload JSONB NOT NULL,
  initiator_user_id UUID NOT NULL REFERENCES users(id),
  initiator_reason TEXT NOT NULL,
  second_reviewer_id UUID REFERENCES users(id),
  second_review_reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending_second_approval' CHECK (status IN ('pending_second_approval', 'approved', 'rejected')),
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (second_reviewer_id IS NULL OR second_reviewer_id <> initiator_user_id)
);

-- 29. audit_log (append-only)
CREATE TABLE IF NOT EXISTS audit_log (
  id UUID PRIMARY KEY,
  actor_user_id UUID REFERENCES users(id),
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  reason TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 30. outbox_events
CREATE TABLE IF NOT EXISTS outbox_events (
  id UUID PRIMARY KEY,
  event_type TEXT NOT NULL,
  aggregate_type TEXT NOT NULL,
  aggregate_id TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'processed', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tournaments_discovery
  ON tournaments (region_code, game_id, status, starts_at);

CREATE INDEX IF NOT EXISTS idx_notifications_user
  ON notifications (user_id, read_at, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_outbox_pending
  ON outbox_events (status, created_at);

CREATE INDEX IF NOT EXISTS idx_audit_entity
  ON audit_log (entity_type, entity_id, created_at DESC);
