# Task 004 ? Canonical recovery custody checkpoint

## Verified source contracts
- Slice 1: `jobs.PICKUP_VERIFIED` records verified pickup evidence only. A later Active Load requires its own authoritative custody record. `job_pickup_evidence` binds job, scan, driver, timestamp and private pickup object.
- Legacy job_create_intake requires SCANNING and completes the underlying bounty. Separate legacy completion triggers can credit wallets and accrue driver payouts. Do not invoke this transition for canonical recovery receiving.
- Canonical job.intake_id points to intakes.id (UUID); job.passport_id points to passports.id (bigint); passport.intake_id must match the job intake. passports.manifest_id points to manifests.id (bigint), not the human-readable manifest code. manifests.passport_id is a separate originating-passport link, not lot membership.
- Existing Passport and manifest insert guards require an ACQUIRED intake. Physical receipt does not by itself establish acquisition or settlement authority.

## Local candidate
YARD_RECEIVING_CANDIDATE.sql records one private receiving receipt per job, collection and scan. It derives net pounds from gross less tare, binds verified pickup evidence and separately stored yard evidence, records Operator, scale ticket, material, grade and quote reference, and rejects conflicting replay. Unique ticket and evidence references conservatively prohibit reuse. It changes no existing job, scan, intake, passport, manifest or financial state. It is outside executable migrations and inaccessible to application roles.

## Remaining activation requirements
- Verify full staging schema, grants, actual photo bytes/hash provenance, independently reviewed scale ticket and buyer quote, permitted material/grade and safety holds. The fixture tests evidence row presence, not authenticity or independent physical measurement. Quote references are not verified rates.
- Verify funding and custody authority, then implement a separately approved idempotent intake transaction referencing receipt and canonical job; do not call legacy bounty-completing RPC. Confirm existing triggers, required columns and owner/resident linkage. No gross valuation from an unverified quote.
- Bind the same intake to one canonical Passport, then assign the existing Passport to a compatible manifest lot using bigint identity; test conflicts, repeated commands and historical records. Do not fabricate acquisition, inventory or manifest records.
- Preserve verified pickup and all evidence through cancellation, rejection, exceptions and rollback. Keep legacy routes isolated; reconcile browser grants and alternative completion paths before activation.
- Require full schema and independent-session tests, authorized staging photos and scale evidence, and founder approval before hosted activation. Settlement requires separately verified receiving weight, approved buyer quote and funding/reconciliation.

## Status
Local yard-receiving candidate and source lineage reconciliation tested. Intake, Passport, manifest, and Active Load custody transitions are not implemented or authorized in this candidate. Production Slice 1 still ends at `PICKUP_VERIFIED`.
