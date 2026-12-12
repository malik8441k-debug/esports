# India Game Permissions & Compliance Fact Pack

> **Disclaimer**: This document is an engineering and operational fact pack for legal and compliance review—it is **not legal advice**. Before public launch, commercial operation, or sponsor-funded prizes, obtain written review from qualified Indian gaming/sports, privacy (DPDP), payments, IP, and tax advisers.

## 1. Publisher & Regional Approval Gate

Every title in `games` + `game_policy_reviews` carries a region-scoped state (`Candidate`, `Under review`, `Available`, `Unavailable`), `expiry_date`, `api_approval`, `tournament_license_tier`, `prize_sponsor_limits`, `branding_streaming_rules`, `allowed_territory`, `required_disclaimer`, `evidence_link`, `reviewer_id`, and `review_date`.

Both the API (`POST /api/v1/tournaments`, `POST /api/v1/tournaments/:id/register`) and Mobile UI (`GameCard`, `TournamentCard`) block hosting and registration unless `availability_state === 'Available'` and the review has not expired.

## 2. Seeded India Catalog Status (MVP)

| Title | Category | Publisher | MVP State | Reference / Next Gate |
| --- | --- | --- | --- | --- |
| **Battlegrounds Mobile India (BGMI)** | Mobile Games | KRAFTON India | `Candidate` | Google Play Arena 2026 & KRAFTON India Esports (`https://krafton.in/esports/`). Requires written publisher tournament license & API/lobby rules review before activation. |
| **Free Fire MAX** | Mobile Games | Garena | `Candidate` | Google Play Arena 2026 title. Requires Garena India community tournament & branding review. |
| **Moba Legends: 5v5!** | Mobile Games | Vizta Games | `Candidate` | Google Play Arena 2026 title. Requires publisher tournament terms & Indian entity compliance check. |
| **Real Cricket** | Mobile Games | Nautilus Mobile / KRAFTON India | `Candidate` | Google Play Arena 2026 title. Requires publisher tournament & prize terms sign-off. |
| **Chess.com** | Mobile Games | Chess.com | `Candidate` | Google Play Arena 2026 title. Public read-only API exists; commercial tournament API & anti-engine fair-play terms unapproved. |
| **EA SPORTS FC Mobile** | Mobile Games | Electronic Arts | `Candidate` | Google Play Arena 2026 title. Requires EA Community Tournament Guidelines & IP sign-off. |
| **VALORANT** | PC Games | Riot Games | `Under review` | Requires Riot Developer Portal RSO/Tournament API approval & non-affiliation disclaimer compliance. |
| **PUBG: BATTLEGROUNDS** | Console/Cross-Platform Games | KRAFTON | `Under review` | Pending PUBG API scope & KRAFTON community guidelines review for India. |
| **Apex Legends (Regional Hold Sample)** | Console/Cross-Platform Games | EA / Respawn | `Unavailable` | Disabled for India MVP. |
| **KhelSetu Pilot Arena (Demo Sandbox)** | Mobile Games | KhelSetu Internal Sandbox | `Available` (`isDemoData: true`) | Internal non-commercial sandbox for testing bracket, dispute, and ranking flows. |

## 3. Regulatory & Policy Pre-Release Review Checklist

Counsel must verify current requirements against official texts prior to public release:

1. **Online Gaming & Esports Recognition**:
   - Online Gaming Act (`https://www.indiacode.nic.in/bitstream/123456789/22148/1/a2025-32.pdf`)
   - MeitY Online Gaming Rules (`https://www.meity.gov.in/static/uploads/2026/04/7e0b02d37fd07f81fa48578a9996aa85.pdf`)
   - National Sports Governance Act (`https://www.indiacode.nic.in/bitstream/123456789/22045/1/2025-25.pdf`)
   - Applicable state-level gaming/skill-game restrictions across Indian states/UTs.
2. **Data Protection & Minors**:
   - Digital Personal Data Protection (DPDP) Rules (`https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf`)
   - Age verification, verifiable parental/guardian consent for users under 18 (MVP blocks signup `< 18` without guardian consent confirmation and collects minimum data), data export (`/api/v1/me/export`), and account deletion (`DELETE /api/v1/me`).
3. **Payments, Prizes & Tax**:
   - RBI Payment Aggregator Directions (`https://www.rbi.org.in/Scripts/NotificationUser.aspx/upload/notification/docs/Scripts/NotificationUser.aspx?Id=12896`).
   - MVP strictly prohibits deposits, paid entry fees, cash wallets, or payout processing; `prize_commitments` tracks non-custodial commitment metadata and external statuses only.
   - Organizer/sponsor-funded prizes remain subject to TDS/GST, KYC, and publisher prize caps before enabling any external prize events.
4. **App Store Policies**:
   - Google Play & Apple App Store review requirements for user-generated content moderation, reporting/blocking, account deletion in-app, and skill-based tournament disclosures.
