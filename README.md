# KhelSetu — India-First Mobile Esports Platform (Android & iOS)

KhelSetu is a mobile-first Android and iOS esports competition platform for players and community tournament organizers in India. Built as a React Native (Expo SDK 58 + Expo Router + TypeScript) mobile application backed by a Fastify + PostgreSQL API (`pg` or embedded `PGlite` for local dev) and a shared domain package (`@khelsetu/shared`).

> **Scope & Compliance Notice**
> - **Mobile-only**: Built exclusively for **Android and iOS** (`platforms: ["ios", "android"]`). No public website, web app, or admin website is built.
> - **Non-custodial MVP**: Displays prize commitments and statuses (`planned`, `secured`, `eligible`, `paid_externally`, `failed`, `under_review`) only. It does **not** accept deposits, collect entry fees, hold funds, maintain cash wallets, or process payouts.
> - **Demo & Sandbox Marking**: Seeded demo accounts, teams, standings, and the `KhelSetu Pilot Arena (Demo Sandbox)` title are explicitly labelled `[DEMO]` / `isDemoData: true` for pilot verification. Seeded real-world India titles are marked `Candidate`, `Under review`, or `Unavailable` until publisher and legal review completes.

## Workspace Structure

- `apps/mobile` — Expo SDK 58 React Native app (iOS & Android) with 5 native bottom tabs (**Home**, **Compete**, **Teams**, **Learn**, **Profile**) and stack/modal screens (**Games Catalog**, **Tournament Arena & Bracket**, **Host Center**, **Host League**, **Notifications**, **Privacy & Data Controls**, **Admin & Moderation**).
- `apps/api` — Fastify v5 + Zod + PostgreSQL (`pg` / `@electric-sql/pglite`) REST API, migrations, seed data, signed evidence upload handler, and outbox worker.
- `packages/shared` — Shared TypeScript types, Zod validation schemas, deterministic single-elimination bracket generator (with Round 1 byes), and player/host ranking math.
- `docs/` — Architecture, India game permissions & legal fact pack, and post-MVP roadmap.

## Quick Start (Local Development)

1. Copy `.env.example` to `.env` if customizing ports or PostgreSQL connection strings (local dev defaults to embedded PGlite in `./data/pglite` when `DATABASE_URL` is empty):
   ```bash
   cp .env.example .env
   ```
2. Install dependencies (if not already installed):
   ```bash
   npm install
   ```
3. Run database migrations and seed the India catalog & demo pilot dataset:
   ```bash
   npm run db:migrate
   npm run db:seed
   ```
4. Start the API server (`http://localhost:4000`):
   ```bash
   npm run dev:api
   ```
5. In another terminal, start the Expo mobile dev server for Android emulator or iOS simulator:
   ```bash
   npm run dev:mobile
   ```
6. Run the outbox worker (notification dispatch & evidence scan):
   ```bash
   npm --workspace=@khelsetu/api run worker:outbox
   ```

## Verification Commands

- Typecheck all workspaces:
  ```bash
  npm run typecheck
  ```
- Lint mobile app:
  ```bash
  npm --workspace=mobile run lint
  ```
- Run all unit and end-to-end integration tests:
  ```bash
  npm test
  ```

## Demo Accounts (Local Dev / Pilot Sandbox Only)

Password for all seeded demo accounts: `DemoPass#2026`

- Player: `player1@khelsetu.demo` .. `player8@khelsetu.demo`
- Approved Provisional Host: `host1@khelsetu.demo`
- Moderator: `mod@khelsetu.demo`
- Ops Admin: `admin@khelsetu.demo`
