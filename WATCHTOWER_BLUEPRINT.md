# WATCHTOWER_BLUEPRINT.md

## 1. Scope & Isolation
Watchtower Asset Recovery is an independent flagship product.
Repository: `rgerard4050/watchtower-landing` (`VERIFIED`).

Strict isolation from:
- Apex Gate & Access
- Submittal/Construction Intelligence
- Delay Brief
- App Rescue
- Website Repair
- Watchtower Labs
- Morrow Core

Zero shared customer tables, business routes, checkout flows, pricing math, production credentials, or financial state.

## 2. Canonical Lifecycle Spine
`Collection -> Scan -> Pickup Request -> Driver Job -> Verified Pickup -> Active Load -> Intake -> Asset Passport -> Marketplace -> Settlement`

`DOCUMENTED` architectural target—not proof that every transition is implemented or deployed.

## 3. Domain Ownership

| Domain | Exclusive Responsibility |
|---|---|
| Collections | Resident capture, evidence, review, and staging. |
| Jobs | Operational execution, dispatch, pickup, and custody. |
| Intakes | Verified physical receipt, weight, and condition. |
| Passports | Permanent asset identity and provenance. |
| Manifests | Commercial material aggregation and shipment records. |
| Marketplace | Listings, buyers, offers, and commercial exchange. |
| Settlement | Authorized financial obligations and reconciliation. |

No competing workflows or duplicate state authorities. Intakes, Passports, and Manifests inherit authoritative upstream data.

## 4. Current Release Boundary
- Baseline: `PICKUP_VERIFIED` (`DOCUMENTED`).
- Production Slice 1 target: `Verified Pickup -> Active Load` (`DOCUMENTED`).
- Active Load implementation and deployment: `UNVERIFIED`.
- Post-Slice-1 settlement flows are out of scope until approved.

## 5. Financial & DB Invariants
- Nonpayable pilot safeguards remain active (`DOCUMENTED`).
- AI estimates and client-side math never authorize payment.
- Preserve existing financial records, evidence, and custody history.
- Supabase Original: `eypovuxuddiqgncjdpkq` (`VERIFIED`).
- Supabase Staging: `mxfpeayghriqoctjzqlz` (`VERIFIED`).
- Vercel bindings `VERIFIED`: Preview, Development, and pilot branches -> `mxfpeayghriqoctjzqlz`.
- Vercel bindings `UNVERIFIED`: Production and `integration/watchtower-capability-expansion`.
- **Fail-Closed Previews:** Previews and experiments must never bind to Original (`eypovuxuddiqgncjdpkq`) or live payment keys.
- Final database consolidation target: `UNVERIFIED`.
- Repository migration directory (`supabase/migrations/`): `UNVERIFIED` until inspected on `main`. Live DB catalogs and migrations govern deployed schema reality, not this document.
- No destructive changes, financial mutations, permission changes, or production deployments without founder authorization.
