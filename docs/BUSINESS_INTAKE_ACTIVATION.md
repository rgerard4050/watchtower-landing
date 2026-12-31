# Business intake activation

Use the same setup in an isolated preview first. No migrations, deployments or messages are launched by this document. Keep `DIRECTORY_SUBMISSIONS_ENABLED` unset or false. This flow only collects inquiries. It grants no listing ownership and changes no published record.

## 1. Configure Vercel

Set these as private server environment variables on the intended project and environment. Keep preview and production credentials separate. Never paste credentials into a command, browser script or repository.

| Name | Value |
| --- | --- |
| `INQUIRY_HASH_SECRET` | Required in every mode. Generate at least 32 random bytes in a secret manager. Store as a stable string shared across API instances. Rotation resets matching and rate windows. |
| `INQUIRY_DB_URL` | Supabase project origin, e.g. `https://PROJECT_REF.supabase.co`, without a trailing slash. |
| `INQUIRY_SERVICE_KEY` | The same project's server-only service_role JWT. Never use a browser key. |
| `RESEND_API_KEY` | Send-only Resend API key for the approved sender domain. |
| `RESEND_FROM` | A sender on a verified domain, e.g. `Sentinel <inquiries@ocalaassetsecurity.com>` after verification. The worker also accepts the old `INQUIRY_FROM` as a fallback. |
| `COMMERCIAL_NOTIFY_EMAIL` | Optional single recipient. Defaults to `contact.watchtowerer@gmail.com`. Use an approved test inbox for previews. |

Use both database variables and both Resend variables for normal operation. Database-only mode saves the inquiry for manual handling and returns 202. With only Resend, the mailbox is the record. If the database is unreachable, the API attempts that same email path. A database limit or key conflict never triggers fallback. With neither channel available, the API returns 503 without a receipt.

## 2. Prepare storage and notifications

- [ ] Confirm the target and backup. Run [server/commercial-intake.sql](../server/commercial-intake.sql) once as the migration owner in the approved Supabase SQL editor. This handles a fresh installation or the previous commercial schema. It preserves existing JSON leads and adds generated `business_name` and `request_type` columns. Legacy business names remain null.
- [ ] Keep `sentinel_private` outside exposed schemas. The public Data API must expose the `commercial_intake(text,jsonb)` RPC only to the service role. Verify anonymous and signed-in browser access is denied. Set retention and staff access rules for contact details.
- [ ] With both channels enabled, schedule `node server/commercial-worker.cjs` every minute on a private Node runner with the two database and three mail settings above. It retries missed notifications with the same receipt. Monitor nonzero exits, pending age and failed rows. Keep sender and recipient stable during retries. See [worker operations](commercial-release.md).
- [ ] Use direct Vercel ingress with its trusted client IP header. Database limits are five submissions per IP and three per email per 15 minutes. Fallback counters are per warm process. Configure shared Vercel Firewall rate limiting before enabling email fallback, covering both the public URL and direct marketplace route with `resource=commercial-inquiry`. Email-only operation cannot enforce a shared per-email quota. Use the database for durable cross-instance limits.
- [ ] Confirm the existing rewrite to `/api/marketplace?resource=commercial-inquiry`, 12 functions after exclusions, and clean URL `/business`. Do not add another API file. Apply environment changes with the next authorized deployment.

## 3. Check after deployment

Open `/business?business=Test%20Workshop&type=correction` and verify the form scrolls into view with the correct service and name. Consent must still be unchecked. A business name alone opens a claim. Other types are `verify`, `founding`, `featured`, and `free-website`.

Run this one PowerShell command once after approval. It creates a real, labeled test inquiry and may send one real notification to the configured inbox. The example contact is deliberately non-deliverable.

```powershell
@{source='business';plan_tier='intelligence';request_type='correction';business_name='Sentinel delivery test';name='Delivery check';email='smoke@example.invalid';message='SMOKE TEST ONLY. Do not change any listing.';website='';consent=$true;started=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()-5000} | ConvertTo-Json -Compress | curl.exe -sS -i -X POST 'https://www.ocalaassetsecurity.com/api/commercial-inquiry' -H 'Content-Type: application/json' -H "Idempotency-Key: $([guid]::NewGuid())" --data-binary '@-'
```

- **200 delivered** means Resend accepted a message or the database recorded a previous acceptance. Check the inbox and provider events by reference before declaring delivery successful. If using both channels, verify the corresponding database row too.
- **202 queued** means a database record exists. Verify the receipt in `sentinel_private.inquiries`, then check `provider_id` and `delivered_at` after a worker run. Database-only deployments require manual follow-up.
- **400 / 409 / 429** indicate validation failure, changed content under an existing key, or throttling. **503** means no confirmed acceptance. Investigate with the sanitized request ID. Reuse the same request key and body after an ambiguous network failure. Do not blindly resend.

Do not activate until the intended channels have been verified. The form never charges a customer.
