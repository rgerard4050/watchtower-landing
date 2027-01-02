# Marion County listing review and gated owner claims

The existing `listings-worker.mjs` remains the sole Pages Worker. `marion-preview.mjs` generates the Worker, admin interface, directory and static profile links. Both claim entry points use the stable public place ID. No claim, edit or payment should create a new business ID.

## Private database and activation

For a fresh disposable database, apply `listings.sql` then `listings-hardening.proposed.sql`. The latter is additive and retires legacy plaintext owner credentials; preserve the existing database, approved status and published data. For an existing database, confirm schema, authorized migration and backup/rollback before applying the additive migration. Never apply it to production merely to run tests.

- Bind the isolated private D1 database as `LISTINGS`.
- Protect the admin endpoint with a distinct administrator secret (`LISTINGS_ADMIN_TOKEN`).
- Keep `DIRECTORY_SUBMISSIONS_ENABLED` unset by default. Even when set, the public submission routes fail closed unless a private `DIRECTORY_ADMISSION_CODE` (at least 32 characters) and all four new tables are present.
- A real Cloudflare IP header is required for the per-IP, daily, scoped request limit; only a salted hash is stored. Never expose the invitation code or share it publicly. Public self-service needs separate admission/abuse review.
- Existing contact forwarding requires its separately approved configuration. Do not configure or send outbound email during tests.

## Routes

| Route | Boundary |
| --- | --- |
| `/api/directory-state`, `/api/directory-featured` | Public read-only listing state. Pending/rejected claimant information and credentials are never exposed. |
| `/api/directory-claim` | Same-origin gated POST, known Marion ID, private invitation, documented authority evidence and explicit consent. A pending claim stores a private receipt, not a credential. |
| `/api/directory-owner` | Same-origin gated POST, approved listing and unexpired unrevoked owner credential. Proposed public fields stay private pending review. |
| `/api/directory-admin` | Protected administrator operations; independently confirm verified contact and authority before approval/credential issue. Review explicit owner publication consent and public-field rights before publishing a proposed edit. The public state exports only exact values with an approved consent-and-rights receipt; missing migration and unrecorded legacy values stay private. |
| `/api/directory-lead` | Same-origin gated POST; only approved or currently featured listings accept a lead. No payment routes. |

## Owner acceptance

1. Verify the actual owner is authorized to use the chosen listing. Send no messages or create real claims without permission.
2. Use the private invitation and submit evidence for the exact profile ID. Avoid sensitive documents, passwords or account credentials. The administrator privately verifies contact and authority using independent evidence; retain a concise evidence receipt and decision reason.
3. Approval/rotation issues a one-time 90-day owner credential; only its hash is stored. Deliver it securely to the verified owner. Never include credentials in logs/screenshots. Revoke or rotate after compromise. Previous plaintext tokens are invalid after the migration.
4. Submit an authorized edit. Confirm public values do not change before administrator field-rights review. On approval the stored values and revision change only after owner publication consent and verified rights are recorded. Only roll back an edit against its recorded applied revision; stale revisions fail closed. Original source export and stable IDs stay intact.
5. Verify private review data never appears in public state. Both interactive and static profiles read approved public overrides for the exact listing ID; static source fields remain release evidence and are marked as source-listed if superseded. Verify these public views agree without exposing private claimant details before external activation.

## Tests and release boundary

From `business-index/milestone3`:

```powershell
node --test search-ui/browse-rank.test.mjs search-ui/listings-claims.test.mjs
node search-ui/listings.test.mjs <fresh-export-directory>
```

The first tests use disposable SQLite against the D1 contract, not actual Cloudflare. Set SENTINEL_PUBLIC_RELEASE to the preserved public export path for the additional real-corpus count, ID and coordinate integrity test. Browse groups are overlapping category coverage, not verified operating status. Featured is a disclosed badge/halo only and does not change organic ordering. The second preserves browser/featured/ranking/map checks and uses a temporary SQLite database. Independently verify the exact local Cloudflare D1 runtime, fresh export, full browser acceptance, actual owner authorization, rollback and production read-only release checks. Neither a local test nor a green preview establishes public activation approval. Keep all submission gates off until acceptance. No deployments or real customer records are created by the tests.
