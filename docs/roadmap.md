# KhelSetu Roadmap (Post-MVP)

## Phase 1: Limited Closed Pilot (Current MVP Ready)
- End-to-end single-elimination brackets with deterministic seeding, Round 1 byes, check-in, dual-side reporting, and dispute freezes on `KhelSetu Pilot Arena (Demo Sandbox)`.
- Host application & approval workflow, provisional Host League scoring with Bayesian satisfaction smoothing, and append-only audit log.
- In-app moderation, two-person staff approval gates, DPDP data export/deletion, and offline cache/retry support on Android & iOS.

## Phase 2: Publisher Integrations & Verified Accounts
- Legal & publisher sign-off for India candidate titles (starting with KRAFTON India / Riot Games / Chess.com where official APIs exist).
- Server-side OAuth / RSO / publisher account linking to move eligible accounts from `self_reported` to `publisher_verified`.
- Automated match result ingestion via approved publisher APIs where permitted, with manual screenshot fallback clearly labelled.

## Phase 3: Expanded Formats & Team Ecosystem
- Double-elimination, Swiss, and Battle Royale lobby-point tournament formats (enabled per `game_config_versions.permitted_formats` only after dedicated tests).
- Full push notification delivery via APNs / FCM (`EXPO_ACCESS_TOKEN` + device push token registration) and real-time match room chat with automated profanity/abuse filtering.
- Expanded teammate scouting, regional language matching (Hindi, Tamil, Telugu, Bengali, Marathi, Kannada, Malayalam), and opt-in verified scouting portfolios.

## Phase 4: Regulated Commercial & Prize Operations (Gated on Counsel Approval)
- Separate legal/compliance sign-off before enabling sponsor-funded prize tiers, TDS/PAN compliance workflows, or regulated payment aggregator integrations (if ever approved).
