# Gemini evidence handoff to Watchtower

Keep discovery and source-specific extraction with Gemini. Submit one JSON Lines row per authoritative observation. Every row has dataset, source_url, source_record_id, entity_key, observed_at (UTC or offset ISO 8601), reuse ("review_required" or "approved_internal"), and fields. Dataset names and accepted structured fields are defined in gemini_ingest.py.

Entity keys for legal entities use the Florida document ID, prefixed with FL:. Licensing, procurement and property identifiers remain separate source record IDs. Provide an existing FL: key only when the registry match is independently supported. Otherwise use REVIEW: followed by a source-local identifier. Unresolved observations stay in the review queue, and the importer does not infer legal identity from contact fields. Use state/city and role-sized evidence. Omit personal addresses, phone numbers, contacts, officer data and raw page dumps.

Import into a protected local history file first. This stage hashes normalized observations, deduplicates replay and retains a later independent observation. Dataset discovery, bulk download, and publication permission are separate steps. No dataset ownership or usage authorization is inferred from a URL.

```sh
python3 gemini_ingest.py gemini-delivery.jsonl private-evidence.sqlite
```

No Florida source discovery was repeated for this handoff.
