# KhelSetu Architecture

## System Overview

KhelSetu separates mobile client presentation (`apps/mobile`), shared deterministic domain logic (`packages/shared`), and server-enforced transactional authority (`apps/api` + PostgreSQL).

```
apps/mobile (Android & iOS · Expo Router + SecureStore + AsyncStorage Offline Cache)
       │ HTTPS / JSON + Bearer JWT + Signed Evidence Uploads
       ▼
apps/api (Fastify v5 · Zod Validation · Role & Policy Gates · Serializable Transactions)
       │
       ├──► PostgreSQL (Source of Truth: 30+ tables, append-only audit_log triggers)
       ├──► Object/Local Evidence Storage (HMAC-SHA256 signed URLs, max 10MB)
       └──► Outbox Worker (notification.dispatch + evidence.scan)
```

## Security & Trust Boundaries

1. **Client Never Authorizes Sensitive State**: The mobile bundle holds zero service-role keys, JWT secrets, or publisher API credentials. Verification statuses (`publisher_verified`, `manually_reviewed`), tournament result finalization, leaderboard snapshots, moderation cases, and prize commitment statuses are strictly server-controlled.
2. **Secure Token Storage**: Access and refresh JWT/opaque tokens are stored in `expo-secure-store` on iOS Keychain / Android Keystore, with automatic refresh rotation via `auth_sessions`.
3. **Transactional Integrity**:
   - Tournament registrations lock the tournament row (`SELECT ... FOR UPDATE`) to serialize capacity checks and prevent race-condition oversubscription.
   - Uniqueness indexes enforce single active solo/team entries and prevent duplicate `entry_members` or duplicate `match_reports` per side.
   - Published tournament rules lock (`rules_locked_at`); subsequent material changes require a `changeReason`, increment `rule_revision`, and notify registered entrants.
4. **Dispute & Ranking Isolation**:
   - Conflicting `match_reports` are stored separately (never overwritten), immediately set `bracket_matches.is_frozen = TRUE`, open a `disputes` row, and block tournament finalization until a `moderator` or `admin` records a `dispute_decisions` entry (`evidence_reference`, `rule_applied`, `decision_reason`, `moderator_id`, `appeal_deadline`, `decided_at`).
5. **Two-Person Staff Controls & Append-Only Audit Log**:
   - `permanent_ban`, `ranking_reset`, and `post_event_prize_correction` insert a `two_person_approvals` request enforcing `second_reviewer_id <> initiator_user_id` at both API and SQL `CHECK` constraint layers.
   - `002_audit_append_only.sql` installs PostgreSQL triggers prohibiting `UPDATE` or `DELETE` on `audit_log`.

## Competitive Separation & Formulas

- **Player Leaderboard (`packages/shared/src/rankings.ts`)**:
  - Segmented strictly by `(game_id, mode_id, platform, region_code, season)`.
  - Base points: `1st=100, 2nd=75, 3rd–4th=55, 5th–8th=35, 9th–16th=20, 17th+=10`.
  - Multiplier: `min(1.5, sqrt(verified_entries / 16))` with minimum `8` verified entrants required.
  - Season score: sum of top `5` finalized, non-disqualified event scores (`v1.0.0`).
- **Host League**:
  - Weights: Reliability `30%`, Fair Operations `25%`, Smoothed Participant Satisfaction `20%`, Repeat Participation `15%`, Policy & Safety `10%`. Followers, paid promotion, and sponsorship have `0%` weight.
  - Bayesian smoothing pulls small rating samples toward neutral `60/100` (`prior weight = 10`).
  - Hosts remain `provisional` until reaching `>= 3` completed events, `>= 30` unique checked-in participants, and `>= 10` valid participant ratings.

## Offline & Unreliable Network Support

- `apps/mobile/src/lib/offline.ts` caches `GET` payloads in `AsyncStorage` with `updatedAt` timestamps and queues check-in actions when offline.
- Screens display `Offline mode · Updated Xm ago` banners rather than presenting stale snapshots as live server state.
