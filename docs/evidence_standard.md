# Watchtower Public Evidence Standard

A Watchtower record is not merely a scraped listing. It is a source-attributed candidate whose claims can be traced, corrected, and independently evaluated.

## Evidence contract
- **Deterministic identity:** Normalize identifiers and match by documented rules; ambiguous matches remain candidates, not verified merges. Preserve original source records and all distinct establishment/suite identities.
- **Custody and provenance:** Preserve original `source`, source reference, observation time, and immutable fact/event sequence. Publish `merged_from` and `review_seq` only when supported by actual identity-link and review rows; never invent them. An operator decision is not independent corroboration.
- **Rights:** Any imagery/media requires an explicit matching `rights.json` entry with `approved: true` and appropriate license/source evidence. Missing, false, or mismatched grants mean no media publication; media-free business facts remain eligible subject to their own source licenses.
- **Correction lineage:** Record correction and undo as separate attributable events; undo restores the prior value and reopens the corresponding issue when that is the intended issue workflow. Do not erase prior facts.
- **Public claims:** Distinguish `publisher_listed`, `corroborated`, `operator_reviewed`, and `unverified` at field level. An issue/signal is not proof of a business defect. Include dated evidence and links; redact private notes and unlicensed material.
- **Promotion:** Require deterministic source matching, explicit rights checks, reproducible tests, and a separate publication approval. Private observations and provisional links must never flow to the public renderer by default.

This document defines a proposed publication gate; it does not certify that every current code path already enforces it.
