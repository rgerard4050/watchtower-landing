# ADR-0001: Portfolio Isolation, Fail-Closed Environments, and Slice 1 Boundary

- **Status:** PROPOSED (Pending Founder Approval)
- **Date:** 2026-12-02
- **Repository:** `rgerard4050/watchtower-landing` (`VERIFIED`)

## 1. Context
Watchtower Asset Recovery operates alongside sibling commercial ventures and R&D experiments. Without explicit boundaries, branches, routes, and database bindings risk leaking across businesses or destabilizing production recovery workflows.

## 2. Decisions

### A. Strict Business Isolation (Soil & Seeds)
- Watchtower Asset Recovery is a protected independent product.
- Zero shared customer tables, routes, checkout flows, pricing math, or financial state with **Apex Gate & Access**, **Submittal/Construction Intelligence**, **Delay Brief**, **App Rescue**, **Website Repair**, **Watchtower Labs**, or **Morrow Core**.
- Shared technical utilities follow the **Rule of Three** and require an explicit, zero-business-logic interface approved by ADR.
- Existing products keep their current stacks; no forced framework migrations.

### B. Environment & Financial Safeguards
- Verified Supabase projects: Original (`eypovuxuddiqgncjdpkq`) and Staging (`mxfpeayghriqoctjzqlz`).
- **Fail-Closed Previews:** Preview deployments and experiments must never bind to Original (`eypovuxuddiqgncjdpkq`) or live payment keys.
- Nonpayable pilot safeguards remain active (`DOCUMENTED`). AI estimates and client-side math never authorize payment.
- Git governs approved engineering intent; live Supabase, Vercel, and Stripe catalogs establish deployed reality.

### C. Canonical Spine & Slice 1 Boundary
- Canonical spine (`DOCUMENTED`): `Collection -> Scan -> Pickup Request -> Driver Job -> Verified Pickup -> Active Load -> Intake -> Asset Passport -> Marketplace -> Settlement`.
- Current baseline: `PICKUP_VERIFIED` (`DOCUMENTED`).
- Production Slice 1 completion target: `Verified Pickup -> Active Load` (`DOCUMENTED`; implementation `UNVERIFIED`).
- Post-Slice-1 settlement flows remain out of scope until explicitly approved.

## 3. Pre-Merge Gates
1. Verify `UNVERIFIED` Vercel bindings for **Production** and **`integration/watchtower-capability-expansion`**.
2. Keep branch **`recovery/submittal-pilot-2026-08-23`** strictly isolated from Watchtower `main`.
