---
id: {value: watchtower-asset-recovery, certainty: DOCUMENTED}
name: {value: Watchtower Asset Recovery, certainty: DOCUMENTED}
classification: {value: flagship_product, certainty: DOCUMENTED}
status: {value: pilot, certainty: DOCUMENTED}
purpose: {value: Physical asset recovery and commodity marketplace, certainty: DOCUMENTED}
commercial_offer: {value: Nonpayable pilot (recovered material margin model), certainty: DOCUMENTED}
repository: {value: rgerard4050/watchtower-landing, certainty: VERIFIED}
deployment:
  vercel: {value: watchtower-landing, certainty: VERIFIED}
  domain: {value: app.ocalaassetsecurity.com, certainty: DOCUMENTED}
  bindings_verified: {value: "Preview/Dev/pilot branches -> mxfpeayghriqoctjzqlz", certainty: VERIFIED}
  bindings_unverified: {value: "Production, integration/watchtower-capability-expansion", certainty: UNVERIFIED}
database:
  original: {value: eypovuxuddiqgncjdpkq, certainty: VERIFIED}
  staging: {value: mxfpeayghriqoctjzqlz, certainty: VERIFIED}
  canonical_target: {value: UNVERIFIED, certainty: UNVERIFIED}
payment_boundary:
  nonpayable_pilot_safeguards: {value: active, certainty: DOCUMENTED}
  ai_payment_authorization: {value: forbidden, certainty: DOCUMENTED}
  live_payment_wiring: {value: UNVERIFIED, certainty: UNVERIFIED}
release_boundary:
  baseline: {value: PICKUP_VERIFIED, certainty: DOCUMENTED}
  slice_1: {value: "Verified Pickup to Active Load", certainty: DOCUMENTED}
isolation_rule: {value: "No shared customer tables, routes, checkout flows, or pricing math with Apex Gate & Access, Submittal/Construction Intelligence, Delay Brief, App Rescue, Website Repair, Labs, or Morrow Core.", certainty: DOCUMENTED}
current_blocker: {value: "Verify Vercel Production and integration branch DB bindings; isolate recovery/submittal-pilot-2026-08-23 branch.", certainty: VERIFIED}
next_authorized_action: {value: "Verify remaining 2 Vercel env bindings before merging Phase 0 docs to main.", certainty: PROPOSED}
---

# Watchtower Asset Recovery

## Canonical Spine (DOCUMENTED)
Collection -> Scan -> Pickup Request -> Driver Job -> Verified Pickup -> Active Load -> Intake -> Asset Passport -> Marketplace -> Settlement.

## Financial Invariant
AI estimates are never payment authorization. Preserve nonpayable pilot safeguards and all existing financial records.
