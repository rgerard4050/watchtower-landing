# Architecture Inventory — 2026-11-22

Status labels: **VERIFIED** = inspected or tested now; **DOCUMENTED** = established repository decision; **UNVERIFIED** = requires environment or operational proof; **PROPOSED** = future work only.

## Canonical lifecycle

**DOCUMENTED:** Watchtower owns one canonical material lifecycle:

```text
scan_collections
→ scan_collection_items
→ scans
→ jobs
→ intakes
→ passports/manifests
→ marketplace/settlement
```

Production Slice 1 ends at `PICKUP_VERIFIED`. This status records verified pickup evidence, not an Active Load; any later custody state needs an authoritative record. Collection, bounty, and job remain distinct concepts. No new `bounties` root table is authorized.

## Resident and Driver

- **VERIFIED:** `api/resident.js` requires authenticated resident actions, explicit `acceptOffer === true`, evidence, and idempotent collection/pickup progression.
- **VERIFIED:** `api/driver.js` keeps Driver map-first, requires verified Driver privilege, signs private Resident evidence, uploads independent Driver evidence, and calls `job_verify_pickup` before returning the verified pickup result.
- **VERIFIED:** Driver API tests passed 3/3; scanner browser tests passed 8/8; Driver map browser test passed 1/1.
- **DOCUMENTED:** Yard, receiving, settlement, and payout behavior remain outside Slice 1.
- **VERIFIED:** Resident API tests passed 26/28. The two failures omit the newly required `acceptOffer` signal; source behavior is fail-closed, but the suite is not green.

Independent product evidence remains in the [original audit](https://github.com/rgerard4050/watchtower-landing/blob/1aa2b84c14d11810522a2fa274567f5969ee10a6/docs/recovery/2026-11-22/ARCHITECTURE_INVENTORY.md).

## Compass

- **VERIFIED:** `api/compass.py` is an authenticated operator assistant that reads canonical asset/job context and returns conservative disposition recommendations.
- **VERIFIED:** It does not execute the proposed `create_listing_from_job` tool. It can record a discovery hypothesis when configured.
- **VERIFIED:** Tests passed 5/5 using pinned dependencies.
- **RISK:** `api/compass.py` defaults `SUPABASE_URL` to the production project. Environment selection must fail closed before staging activation.
- **DOCUMENTED:** Compass supports operational decision quality; it is not customer acquisition or proof of demand.

## Marketplace and deployment packaging

- **VERIFIED:** Marketplace tests passed 13/14. The failing assertion expects 13 packaged JavaScript functions while current `.vercelignore` yields 12.
- **RISK:** Marketplace and some server helpers contain production Supabase defaults. They must not be activated in staging by accident.
- **VERIFIED:** Root production is older than the recovery preview. Local implementation, a READY preview, and production publication are separate states.
- **VERIFIED:** Root production deployment is reachable; the current recovery-branch previews are not production.
