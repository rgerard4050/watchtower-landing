# Sentinel Commercial activation

Use the watchtower staging project after verifying its reference independently. Never use the public business page's project for staging. Check that sentinel_private.inquiries and public.commercial_intake(text,jsonb) are absent before running server/commercial-intake.sql once as migration owner. Keep sentinel_private outside exposed schemas. Verify anonymous and authenticated RPC denial and service_role access. Confirm Data API access to public and test concurrent requests over independent connections.

## Private configuration

Set INQUIRY_DB_URL to the staging HTTPS project origin without a trailing slash and INQUIRY_SERVICE_KEY to its service_role JWT on both API and worker. Keep credentials in server secret stores. API additionally needs INQUIRY_HASH_SECRET (generate at least 32 random bytes, stable across replicas). Rotation resets matching and rate windows. Use direct Vercel ingress and verify x-vercel-forwarded-for is platform supplied. Other hosts use the socket address and require direct ingress. Verify the marketplace rewrite and all twelve canonical handlers.

On the worker only set RESEND_API_KEY (send only) and INQUIRY_FROM (verified sender address). The only recipient is contact.watchtowerer@gmail.com. Keep sender and message format stable across retries. No live email during isolated tests. Run node test-brand-regression.cjs, npm run test:commercial and npm run test:commercial:browser locally. The browser fixture uses local HTTP, isolated PGlite, stubbed external scripts and a fake provider.

## Operations

Schedule node server/commercial-worker.cjs every minute on an approved private Node 26 runner with outbound HTTPS. Allow six minutes per invocation for 25 jobs. Monitor nonzero exits, missing runs, oldest pending age and failed_at. Intake returns 202 on durable acceptance. A 200 replay indicates provider acceptance only. Use receipt for correlation. Never log leads or credentials.

The worker claims each receipt up to six times with exponential leases of 1/2/4/8/16/32 minutes. A later sweep marks exhausted rows failed. Claims stop 23 hours after first attempt to stay inside Resend's 24-hour idempotency window. Duplicates match for 24 hours from creation. Failed rows remain for restricted manual review until disposition under an approved retention policy. Reconcile provider records by receipt before any manual recovery. Never blindly resend ambiguous outcomes.

Before production verify scheduler recovery and inbox delivery with separate authorization. To pause, disable intake routing and stop the scheduler. Preserve stored rows and reconcile outstanding leases before resuming.
