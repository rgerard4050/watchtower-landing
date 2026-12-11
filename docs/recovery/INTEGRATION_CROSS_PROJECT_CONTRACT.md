# Cross-project integration contract

Status: preparation only. No cross-project write or schedule is authorized.

## Project roles

| Project | Authoritative role | Read contract | Write contract |
|---|---|---|---|
| Morrow | Canonical source or orchestration identity, to be confirmed from repository configuration | Stable project ID, environment ID, source revision | No write until owner and credential scope are supplied |
| EVE | Evidence, capture and provider-observation context | Capture ID, SHA-256, capture angle, Resident/Driver actor, timestamp | Append-only evidence receipts; never replace a prior object |
| Business Index | Recovered asset and Batch 03/business catalog facts | Business, batch, source, classification and provenance | No fallback or recreated Batch 03 data |
| Commercial Services | Operator quote, facility and authorized buyer/commercial offer context | Buyer ID, facility, trade grade, effective/expiry, authorization reference | Candidate-only imports; activation requires Operator and source authority |
| Pricing Intelligence | Normalized indicative/recovery pricing and buyer evidence | Material ID, grade, unit, source/effective window, fingerprint | No public catalog activation until publisher permission |
| Watchtower | Scan, collection, job, independent Resident/Driver evidence and approved release state | Private Supabase projections and role-gated RPCs | Persist only in the canonical staging environment under explicit authorization |

This repository does not contain sufficient Morrow/EVE/Business Index project configuration to claim that these systems are live integrations. This document defines the boundary and prevents accidental duplicate authority.

## Event envelope

Every cross-project event must use one immutable envelope:

```json
{
  "eventId": "uuid",
  "sourceProject": "Morrow | EVE | Business Index | Commercial Services | Pricing Intelligence",
  "sourceRevision": "commit, migration, batch or report identifier",
  "actorProject": "Morrow | EVE | Business Index | Commercial Services | Pricing Intelligence | Watchtower",
  "actorUserId": "uuid or service identity",
  "entityType": "capture | collection | item | job | evidence | quote | catalog | batch",
  "entityId": "existing canonical or external identifier",
  "eventType": "OBSERVED | EVIDENCE_ATTACHED | AUTHORIZED | CANDIDATE_IMPORTED | STATE_CHANGED",
  "occurredAt": "ISO-8601",
  "evidenceSha256": ["hex"],
  "authorizationReference": "document, permission or pilot-authorization identifier",
  "paymentMode": "nonpayable",
  "payload": {}
}
```

Rules:

- `PICKUP_VERIFIED` is the terminal release state for this candidate.
- `PICKUP_VERIFIED` does not imply Intake, Passport, Active Load, delivery or settlement.
- Active Load requires a distinct later `CUSTODY_TRANSFER_VERIFIED` event from an authorized custody actor.
- Public source prices remain candidates until operator activation and explicit publisher permission.
- Evidence hash and object path are required for image observations.
- Actor and source IDs must resolve to configured identities; aliases and demo strings are denied.

## Cross-project handoffs

### Morrow to Watchtower

Morrow may supply an external orchestration identifier only. Watchtower ownership and authorization remain in `resident_collections`, `jobs`, Auth and Operators/Drivers.

### EVE to Watchtower

EVE receives capture, hash, angle and identity metadata and may return provider observations. It cannot advance custody or publish an item. Repeated observations are append-only and preserve provider/model/attempt metadata.

### Business Index to Watchtower

Business Index supplies source business/batch facts. Batch 03 remains unresolved and is never reconstructed. Watchtower preserves a missing-data state instead of demo or synthetic fallback.

### Commercial Services to Pricing Intelligence

Commercial Services supplies evidence-bound operator quotes or buyer records. Pricing Intelligence may normalize and fingerprint candidates. Watchtower records activation separately.

### Pricing Intelligence to Operator/Resident

Pricing Intelligence can expose candidate and approved private rates. Residents receive only current approved/advisory projections. No public feed or paid source is active in this candidate.

## Idempotency and rollback

- Every command and ingestion retry uses an idempotency key.
- Exact duplicate evidence writes return the existing record only when bytes/hash/path agree.
- State transitions require the current entity version.
- All cross-project writes have a reversal contract that preserves append-only history.
- Rollback never deletes source evidence or recreates unresolved Business Index Batch 03 data.
