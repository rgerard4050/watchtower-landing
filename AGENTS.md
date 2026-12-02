# Watchtower Asset Recovery — AGENTS.md (v1.0)

## 1. Authority & Source of Truth
- **Founder** holds final approval over product direction, architecture, schemas, financial logic, and production releases.
- **Git** is the source of truth for approved engineering intent (`WATCHTOWER_BLUEPRINT.md`, `PRODUCT.md`, `docs/adr/`).
- **Live catalogs** (Supabase, Vercel, Stripe) establish deployed reality. Never assume Git matches production without verification.
- **No AI self-approval:** Implementation agents may propose and build on branches, never self-approve merges or deployments.

## 2. Strict Business Isolation
- Watchtower Asset Recovery (`rgerard4050/watchtower-landing`) is a protected product.
- **Never** mix routes, customer tables, pricing, checkout flows, webhooks, or auth logic with **Apex Gate & Access**, **Submittal/Construction Intelligence**, **Delay Brief**, **App Rescue**, **Website Repair**, **Watchtower Labs**, or **Morrow Core**.
- Any shared technical utility must cross an explicit, zero-business-logic interface approved by ADR.

## 3. Canonical Lifecycle & Release Boundary
- **Spine:** `Collection -> Scan -> Pickup Request -> Driver Job -> Verified Pickup -> Active Load -> Intake -> Asset Passport -> Marketplace -> Settlement`.
- **Ownership:** Collections = resident capture/staging | Jobs = operational dispatch & custody | Intakes = verified physical receipt | Passports = permanent asset identity | Manifests = commercial grouping | Marketplace = listings/offers | Settlement = authorized exchange.
- **Boundary:** Verified baseline ends at `PICKUP_VERIFIED`; Production Slice 1 completion target is `Verified Pickup -> Active Load` (governed by `ADR-0001`). Do not build competing lifecycles or post-Slice-1 settlement flows without approval.

## 4. Database, Environment & Financial Safeguards
- **Verified DB Refs:** Original (`eypovuxuddiqgncjdpkq`) and Staging (`mxfpeayghriqoctjzqlz`). Preserve all data, storage objects, and migration history. Never assume schemas are identical.
- **Fail-Closed Previews:** Preview deployments and experiments must NEVER bind to Original production DB credentials or live payment keys.
- **Nonpayable Pilot Lock:** AI estimates and client-side math are NEVER payment authorization. Never alter RLS, grants, RPCs, payouts, credits, minting, or billing behavior without explicit founder authorization.

## 5. Execution & Verification Contract
1. Inspect live code, diffs, and dependencies before proposing changes.
2. Propose the smallest safe change on a dedicated branch; never run destructive Git commands or unapproved framework migrations.
3. Label every claim rigorously: `VERIFIED` (directly observed with path/SHA/output), `DOCUMENTED` (prior notes), `UNVERIFIED` (assumed/inaccessible), `PROPOSED` (new), or `BLOCKED`.
4. Report passing builds separately from live deployment verification.
5. Verify **Desktop, Tablet, and Mobile** behavior independently, plus role authorization, invalid state transitions, and financial isolation.
