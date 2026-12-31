# Sentinel Commercial operations

Use [Business intake activation](BUSINESS_INTAKE_ACTIVATION.md) for the current API, environment and migration instructions. The following worker procedures apply to database-backed notification delivery.

## Operations

Schedule node server/commercial-worker.cjs every minute on an approved private Node 26 runner with outbound HTTPS. Allow six minutes per invocation for 25 jobs. Monitor nonzero exits, missing runs, oldest pending age and failed_at. Intake returns 202 on durable acceptance. A 200 indicates provider acceptance, including on a replay. Use receipt for correlation. Never log leads or credentials.

The worker claims each receipt up to six times with exponential leases of 1/2/4/8/16/32 minutes. A later sweep marks exhausted rows failed. Claims stop 23 hours after first attempt to stay inside Resend's 24-hour idempotency window. Duplicates match for 24 hours from creation. Failed rows remain for restricted manual review until disposition under an approved retention policy. Reconcile provider records by receipt before any manual recovery. Never blindly resend ambiguous outcomes.

Before production verify scheduler recovery and inbox delivery with separate authorization. To pause, disable intake routing and stop the scheduler. Preserve stored rows and reconcile outstanding leases before resuming.
