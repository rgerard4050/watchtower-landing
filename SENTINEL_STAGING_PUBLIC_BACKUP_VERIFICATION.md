# Sentinel staging public backup verification

**FAIL at the scope gate. Backup and recovery verification blocked.**

## Verified preflight

- Supabase get_project returned mxfpeayghriqoctjzqlz, watchtower staging, ACTIVE_HEALTHY, us-east-2. Project database version 17.11.0.003. SQL server version 17.11.
- Supabase execute_sql returned a successful result inside a read-only transaction. Connector operations do not report shell exit codes.
- Expected 43 application-owned public tables. Observed 44 ordinary public tables, 44 with RLS enabled, 2646016 total relation bytes. No records were selected.
- The prior preflight reported 43 tables and no public.pilot_settlement_valuation_snapshots. That relation appears in this inventory. A complete prior name list was not available for comparison. The source of the change and migration status are unknown.
- Stop condition met. No table was silently excluded. The discrepancy is an inventory mismatch, not a PostgreSQL execution error.

## Exact read-only operations

Supabase get_project, id mxfpeayghriqoctjzqlz. Supabase execute_sql, project_id mxfpeayghriqoctjzqlz, query below.

```sql
BEGIN READ ONLY; SELECT json_build_object('server',current_setting('server_version'),'tables',array_agg(c.relname order by c.relname),'count',count(*),'bytes',sum(pg_total_relation_size(c.oid)),'rls',count(*) filter(where c.relrowsecurity),'kinds',array_agg(distinct c.relkind),'external_fk', (select array_agg(distinct n.nspname||'.'||r.relname) from pg_constraint k join pg_class r on r.oid=k.confrelid join pg_namespace n on n.oid=r.relnamespace where k.contype='f' and k.connamespace='public'::regnamespace and n.nspname<>'public')) AS scope FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind in ('r','p','f'); COMMIT;
```

## Live public table names

1. active_load_events
2. agent_factory_decisions
3. agent_factory_findings
4. agent_factory_runs
5. asset_value_attachments
6. asset_value_intakes
7. buyer_public_catalog_changes
8. buyer_public_catalog_snapshots
9. buyer_public_catalog_state
10. buyer_rate_import_batches
11. capability_demand_intakes
12. collection_evidence_events
13. commercial_material_inquiries
14. driver_active_load_item_evidence
15. driver_active_load_items
16. driver_active_loads
17. drivers
18. intake_materials
19. intakes
20. job_events
21. job_pickup_evidence
22. jobs
23. material_events
24. operator_asset_classification_corrections
25. operator_asset_recovery_plans
26. operator_collection_reviews
27. operators
28. passports
29. pilot_authorizations
30. pilot_nonpayable_settlements
31. pilot_settlement_valuation_snapshots
32. resident_asset_revaluation_audit
33. resident_capture_valuation_inputs
34. resident_operator_requests
35. resident_secondary_review_evidence_history
36. resident_secondary_reviews
37. resident_staging_verifications
38. residents
39. scan_capture_analyses
40. scan_collection_items
41. scan_collections
42. scan_offer_estimates_private
43. scans
44. x402_events

## Verification status

| Requirement | Result |
| --- | --- |
| Staging identity and live enumeration | PASS |
| Approved 43-table scope | FAIL, 44 observed |
| Client compatibility, disk space and backup-role full read visibility | BLOCKED, not checked after mismatch |
| New custom public-schema archive with --no-owner --no-privileges | BLOCKED, pg_dump not run, no exit code |
| File location, size, UTC creation time, SHA-256 | BLOCKED, no new backup file |
| pg_restore --list, definitions and table-data comparison, full offline decode | BLOCKED, no archive, no exit codes or coverage results |
| Archive integrity | UNKNOWN |
| Isolated restore readiness | UNPROVEN |

The approved scope excludes managed schemas including auth and storage, ownership and grants. Catalog inspection identified a foreign key dependency on auth.users. A public-only archive cannot recreate that managed dependency, its referenced rows, external roles or permissions. Other external dependencies have not been exhaustively verified. The previous failed dump was not used. No schema, permission, data, migration history or RLS changes were made.

## Corrective action

Confirm whether the current 44-table inventory is intended. If confirmed, authorize a fresh public-only backup including all 44 tables. Recheck the inventory, client, disk and full read permissions before dumping. No migrations authorized.
