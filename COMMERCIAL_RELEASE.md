# Ocala Asset Security commercial services release

Updated December 6, 2026 (America/New_York).

## Release identity

- Branch `feat/commercial-services-staging` starts at `12e7a2f42818b6b0c82ab6eaa99758cb9ec3dc4a`, verified against remote main before worktree creation. Use `git rev-parse HEAD` to identify the local acceptance-preflight commit.
- Worktree `C:/Users/rdg83/.codex/worktrees/commercial-services-staging/watchtower-landing`. The founder owns it for commercial release work. Keep it attached until staging acceptance and recoverable Git coverage.
- The original Gemini TSX in Downloads remains intact. SHA-256 `C16DC992F4D88EA23DE0FA907446EC981594A3204E4BD43DB92DAE0AB3130CA1`.
- `apps/commercial-services/` contains the extracted Gemini hero, styling, package data and cards, plus the intake form, private console, isolated API, build and tests.
- `business.html` is identical to the baseline. The separate worktree and the generated preview contain no changes to Scanner, Business Index, Gate Repair, Submittal or subscription billing.

## Services and operations

Website Rescue $99, Verified Business Intelligence $149, and Business Automation Repair $299 preserve the original scope, exclusions and acceptance criteria. Samples display illustrative checklists. Seeded prospects, income targets, CRM outreach, simulated orders and pre-approved quotes were excluded. No prospect issues have been independently established.

Customer intake returns a reference after a successful write. Staff can issue a fixed-price written quote, record external customer approval, record a manual invoice, record independently verified settlement, start work, verify acceptance criteria and record delivery. Every transition records the staff actor, time and supporting reference. Order state, quote and history update atomically with a version filter. There is no payment integration or automatic outreach.

The API requires the exact staging database URL and refuses production execution. Staff requests verify Supabase Auth and an enabled Commercial Services membership on the server. Both new tables enable RLS and deny browser roles direct access. The only order read path requires staff authorization.

## Preview

[Protected preview](https://watchtower-landing-oto0wul67-gerard-2859s-projects.vercel.app/) · [Vercel deployment](https://vercel.com/gerard-2859s-projects/watchtower-landing/5kzuYffoNXt2oHg3Y7JDdDR9Tp81)

Vercel marked `dpl_5kzuYffoNXt2oHg3Y7JDdDR9Tp81` READY. It supersedes the first preview, which had a missing icon import discovered during browser testing. Only the static storefront bundle, configuration, and one commercial API function were uploaded. The artifact is a standalone preview. For rollback, stop using its URL. An approved production integration would need to preserve existing Watchtower routes.

## Verification

- API tests 4/4 passed using simulated HTTP storage responses. Covered invalid intake, duplicate retry, receipt privacy, staff authorization, invoice and delivery gates, stale versions, and rejection of an unexpected database or production environment.
- Local PostgreSQL test 1/1 passed. Applied the exact migration, checked browser-role denial and service-role permissions, rejected stale updates, and reopened the database to verify quote and history persistence.
- Chromium at 320 px passed all three package headings, illustrative sample, service selection, mocked intake receipt, signed-out console and horizontal fit.
- Hosted checks returned 302 to Vercel authentication for anonymous storefront access. The authenticated storefront returned 200 with noindex, malformed intake returned 400, and the orders API returned 401 without a commercial session. Business, Scanner, Business Index, Gate Repair, Submittal and subscription checkout routes each returned 404 in the commercial preview.
- Build passed using existing dependencies. `git diff --check` and the baseline comparison for `business.html` passed.

## Staging acceptance preflight

- The founder authorized this acceptance run on `mxfpeayghriqoctjzqlz` only. Supabase reported Watchtower staging healthy on PostgreSQL 17.11. The migration file is `supabase/migrations/20261206055609_commercial_services_order_ledger.sql` (SHA-256 `1fd34d9b0a2c6181c45d5836c5a36b55e1f402860438109f788cc80b66d2dd7a`).
- Read-only catalog checks found no collisions for the two tables, index, or migration version. The migration is transactional and adds two RLS-enabled tables and their index, with an FK to the existing Auth user identity. The grants affect only the new tables. The hosted service role has the expected RLS bypass attribute. Existing Business Index and Asset Recovery relations were present and RLS-enabled. Readback found 29 Index profiles, 83 Batch 02 observations, and two Asset Recovery plans.
- Rollback boundary: any statement failure before commit rolls back the migration transaction. Before accepting records, an authorized rollback can remove the two empty new tables using their exact qualified names and default RESTRICT behavior. Verify emptiness and dependencies first. Once records exist, stop preview traffic and retain the ledger until an approved archival and rollback decision. No rollback was needed.
- Staging has one active operator linked to a confirmed Auth account with prior sign-in. Its operator name is unset, it does not match the verified repository owner email, and no founder/owner authorization claim was present. This supports existing operator status only. The founder's identity could not be verified. Under the acceptance stop condition, the migration was not applied, no staff membership was granted, and no hosted test records were written.
- Re-ran API and local PostgreSQL tests during preflight. All five passed. Hosted positive intake, operator transitions, and independent signed-in browser sessions remain pending.

## Resume after identity verification

Establish the linkage between the founder and the existing authorized staging operator before any write. Apply only the reviewed migration under the already granted staging authorization. Confirm both tables and grants, enable membership only for that verified account, and conduct the acceptance run using explicitly labeled synthetic records. Verify independent browser sessions, deny access across customer requests, and read back both unaffected domains. Never run a blanket migration push.

## Founder identity verification preview

The eligible staging account is masked as `r***5@g***.com` and has the existing Watchtower Operator role. This is an operator role, with founder ownership awaiting confirmation.

[Protected operator identity check](https://watchtower-landing-rczdfxjuw-gerard-2859s-projects.vercel.app/?view=operator&verify=operator) · [Vercel deployment](https://vercel.com/gerard-2859s-projects/watchtower-landing/7vDtTVQ1rFkuerZrxkAnvmujs5xM)

- Preview deployment `dpl_7vDtTVQ1rFkuerZrxkAnvmujs5xM` is READY. Anonymous access redirects to Vercel authentication. Authenticated preview access returns 200 and serves the verification form. The orders API returns 401 without a commercial session.
- The verification action signs in through staging Supabase Auth, independently resolves the authenticated user, and matches the exact user ID to an existing Watchtower operator record. It returns the verified role without creating a commercial session, granting privileges, or writing order data.
- Five API tests and the 320 px Chromium test passed, including matching and missing operator rows and the verification form. These identity-path tests used simulated Auth responses.
- Resume after the founder sees “Verified staging identity: Watchtower Operator.” Compare the matching existing account's hosted sign-in timestamp to the pre-verification readback, then follow the staged migration and acceptance steps above.

## Passwordless recovery preview

[Protected passwordless sign-in](https://watchtower-landing-86t53sgl6-gerard-2859s-projects.vercel.app/?view=operator&verify=operator) · [Vercel deployment](https://vercel.com/gerard-2859s-projects/watchtower-landing/FTNa7UdBdywjGbZMe9SpHheyEAsv)

- Read the four Auth redirect entries in the authenticated dashboard for staging project `mxfpeayghriqoctjzqlz`. The existing entries cover Watchtower staging hosts. The Commercial Services deployment hostname requires its own exact callback entry. Preserve the Site URL and existing entries.
- Add only `https://watchtower-landing-86t53sgl6-gerard-2859s-projects.vercel.app/api/operator-email-callback` in staging URL Configuration before requesting mail. This supersedes the earlier callback on deployment host `ptwfx4j2d`, which used a rewrite and returned 404 in hosted testing. If that earlier entry was added, remove that exact superseded entry.
- The server compares the submitted email to the designated existing operator's verified Auth email and disables account creation in the OTP request. The callback exchanges the code only with the requesting browser's PKCE verifier, rechecks the exact Auth UUID against the existing operator row, and issues a short-lived HttpOnly proof cookie. Orders still require explicitly enabled Commercial Services membership.
- Six API tests passed, including callback origin, no account creation, browser binding and denial when commercial membership is absent. Chromium at 320 px passed the storefront and identity-form check. Hosted preview returned 200 for the form and 303 for a callback lacking verification state.
- Live email delivery and the founder's verified session are pending. Once both pass, resume the already authorized Commercial Services migration and acceptance sequence. No production or payment settings were changed.

## Hosted authentication repair

[Current protected verification page](https://watchtower-landing-6szccpw4a-gerard-2859s-projects.vercel.app/?view=operator&verify=operator) · [Vercel deployment](https://vercel.com/gerard-2859s-projects/watchtower-landing/CqWho8G27QkLgGofTPYsW6jJj2qU)

- Supabase staging gateway logs show `401 UNAUTHORIZED_INVALID_API_KEY` on the old Preview's Admin user lookup at 03:02:43 EST. The lookup used the inherited legacy `SUPABASE_SERVICE_ROLE_KEY`. It failed before Auth received an OTP request. Vercel did not retain an invocation message with the upstream error.
- The replacement isolated Preview (`dpl_CqWho8G27QkLgGofTPYsW6jJj2qU`, READY) uses the existing Preview `SUPABASE_SECRET_KEY` for server operations and `SUPABASE_PUBLISHABLE_KEY` for user Auth. The app sends opaque API keys as `apikey` and preserves bearer authorization for user JWTs. The staging URL is explicitly set on this deployment. No shared Vercel variables were edited.
- Six API tests passed, including the credential headers and existing operator checks. The bundle built successfully. Anonymous page access returned 302. The signed-in Vercel browser loaded the new form and rejected a synthetic non-operator email before sending mail. The staging gateway recorded `200` on that Admin lookup at 03:17:39 EST.
- At the time of the API-key repair, the built-in Supabase mailer excluded the operator's address. Email Auth was enabled and custom SMTP was absent. See the built-in mailer retest below for the current state.
- Staging URL Configuration still has its original Site URL and four Watchtower entries. The older commercial entry has a tracking suffix and is superseded. For passwordless testing, add the exact URL below and remove only the superseded commercial entry if authorized. The new callback must be copied as literal text.

```text
https://watchtower-landing-6szccpw4a-gerard-2859s-projects.vercel.app/api/operator-email-callback
```

- The existing operator has a password credential and can use **Verify existing account** on the current protected page if the founder has that password. No founder sign-in was observed during the repair. Both ledger tables were still absent. Resume after successful identity verification, recheck the existing Auth user, then follow **Resume after identity verification** above. The reviewed migration hash still matches. The worktree remains on `feat/commercial-services-staging` at `5a8000f` with local changes.
- Preview rollback is to retire the new preview from use. It has no production route or shared configuration changes to reverse.

## Built-in mailer retest

- On December 6, a private exact-address comparison confirmed that the existing staging operator's confirmed email matches a current organization Owner. Staging URL Configuration contains the exact callback for `dpl_CqWho8G27QkLgGofTPYsW6jJj2qU` alongside the existing entries.
- Supabase accepted two OTP requests targeting that callback at 03:31:35 and 03:34:22 EST. The subsequent browser retest at 03:35:19 EST returned `429 over_email_send_rate_limit`, confirmed by Vercel function logs. Use the most recent accepted email from the browser profile that requested it.
- Founder sign-in and callback completion are pending. Resume staging migration and acceptance after the founder sees **Verified staging identity: Watchtower Operator** and a fresh sign-in is verified against the existing UUID.

## Standalone browser auth repair & replacement preview

[Current protected verification page](https://watchtower-landing-lzpgnfa1p-gerard-2859s-projects.vercel.app/?view=operator&verify=operator) · [Vercel deployment](https://vercel.com/gerard-2859s-projects/watchtower-landing/DyCnq7eAZXcDw4biPRVxET3nVsSS)

- Commit `a509262dad4a74e75ad92b4a67b1ee38b20e2322` on `feat/commercial-services-staging` commits the operator authentication repair (`apps/commercial-services/api/commercial.js`, `apps/commercial-services/api/operator-email-callback.js`, `apps/commercial-services/main.jsx`, `apps/commercial-services/build.mjs`, `apps/commercial-services/commercial.test.cjs`, `apps/commercial-services/test-mobile.cjs`).
- Underlying root causes resolved:
  1. `POST /api/commercial?resource=session` (`action: 'verify_existing_operator'`) now persists `__Host-oas-operator-proof` (`HttpOnly; Secure; SameSite=Lax`, TTL capped at `min(1800, expires_in)`) without issuing `oas_commercial_session` or granting `orders` access, so password verification survives reloads and browser tab switches.
  2. `__Host-oas-email-verifier` now stores up to 3 rolling PKCE verifiers (`exchangePkceWithVerifiers` tries newest-first) so requesting a subsequent email does not invalidate an earlier link.
  3. Added `POST /api/commercial?resource=email-verify` for same-tab completion via 6–8 digit email OTP code (no PKCE cookie or Gmail redirect required) or pasted callback link.
  4. `POST /api/commercial?resource=session` (`action: 'logout'`) expires `oas_commercial_session`, `__Host-oas-operator-proof`, and `__Host-oas-email-verifier`.
  5. `main.jsx` promotes **Password verification (recommended)** as the primary standalone-browser option and moves email recovery into a collapsible fallback section with stale `?email=retry` cleanup.
- Local verification (`a509262`):
  - `node --test apps/commercial-services/commercial.test.cjs`: **8/8 passed** (intake idempotency, PKCE callback, operator auth denial, full manual state machine, production/wrong-DB fail-closed, persistent password proof cookie without commercial session, rolling PKCE verifiers, same-tab 6-digit OTP + pasted callback URL, 429 rate-limit passthrough, preview-origin guard, and logout cookie clearing).
  - `node apps/commercial-services/build.mjs` + `node apps/commercial-services/test-mobile.cjs`: **Passed** (`vite v8.2.1` built in `1.51s`; Chromium 320 px verified persistence across `page.reload()` and a second browser tab, logout, 429 handling, same-tab 6-digit OTP verification, and horizontal fit).
- Hosted verification (`dpl_DyCnq7eAZXcDw4biPRVxET3nVsSS`, READY, `target: preview`, scoped `SUPABASE_URL=https://mxfpeayghriqoctjzqlz.supabase.co`):
  - Anonymous `GET /` and `GET /api/commercial?resource=orders`: **302** to Vercel SSO protection.
  - Protected `GET /` and `GET /?view=operator&verify=operator`: **200** with `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`.
  - Protected `GET /api/commercial?resource=orders` and `GET /api/commercial?resource=email-identity`: **401**.
  - Protected `GET /business.html` and `GET /scanner`: **404**.
  - Protected `POST /api/commercial?resource=session` (invalid non-operator credentials): **401** (`Sign-in failed.`), confirming live staging Supabase Auth connectivity.
  - Protected `POST /api/commercial?resource=email-start` (valid preview `Origin`, non-operator email): **403** (`Enter the existing verified staging operator email.`), confirming live staging Supabase Admin lookup on `OPERATOR_ID`.
  - Protected `POST /api/commercial?resource=email-start` (untrusted `Origin`): **403** (`Use the protected Commercial Services preview.`).
  - Protected `POST /api/commercial?resource=email-verify` (non-operator email): **403**.
  - Protected `POST /api/commercial?resource=intake` (`{}`): **400**.
- Email template OTP check (`{{ .Token }}`): **Blocked / unverified** remotely because the local Supabase CLI access token is invalid/expired (`Invalid access token`). Password verification does not depend on the email template; if the secondary 6-digit OTP fallback is needed, verify `{{ .Token }}` in the Supabase Dashboard Magic Link template for `mxfpeayghriqoctjzqlz` and add the new callback URL (`https://watchtower-landing-lzpgnfa1p-gerard-2859s-projects.vercel.app/api/operator-email-callback`) to Staging Auth Redirect URLs.
- Founder sign-in with the actual staging operator credentials remains the final step to verify the live operator proof cookie on staging before authorizing the SQL migration (`20261206055609_commercial_services_order_ledger.sql`).

## $49 Website Conversion & Technical Audit SKU & Preview

[Storefront](https://watchtower-landing-5mhcxryn2-gerard-2859s-projects.vercel.app/) · [Operator console](https://watchtower-landing-5mhcxryn2-gerard-2859s-projects.vercel.app/?view=operator) · [Vercel deployment](https://vercel.com/gerard-2859s-projects/watchtower-landing/AKj9svTdaqdYpUNwJBDZpu9WgP2r)

- Commit `775603546da177ba207173fd21f1c174fde4f5d1` on `feat/commercial-services-staging` adds the `$49` **Website Conversion & Technical Audit** SKU (`OAS-SVC-049-AUD`, `4900` cents) across `apps/commercial-services/packages.jsx`, `apps/commercial-services/Storefront.jsx`, `apps/commercial-services/api/commercial.js`, `apps/commercial-services/commercial.test.cjs`, `apps/commercial-services/test-mobile.cjs`, and companion migration `supabase/migrations/20261206200500_commercial_services_add_49_audit_sku.sql`.
- Local verification (`7756035`):
  - `node --test apps/commercial-services/commercial.test.cjs`: **9/9 passed** (including full 8-state `$49` `OAS-SVC-049-AUD` quote-to-delivered workflow).
  - `node apps/commercial-services/build.mjs` + `node apps/commercial-services/test-mobile.cjs`: **Passed** (`vite v8.2.1` built in `2.30s`; Chromium 320 px verified all 4 package headings, 4 illustrative samples, `$49` SKU intake selection, multi-tab/reload persistence, and horizontal fit).
- Hosted verification (`dpl_AKj9svTdaqdYpUNwJBDZpu9WgP2r`, READY, `target: preview`, scoped `SUPABASE_URL=https://mxfpeayghriqoctjzqlz.supabase.co`):
  - Protected `GET /` and `GET /?view=operator`: **200**.
  - Protected `GET /api/commercial?resource=orders` (unauthenticated): **401**.
  - Protected `POST /api/commercial?resource=intake` (`sku: OAS-SVC-049-AUD`, synthetic `a6b5cb78-028c-47f9-9797-92e3a6d85468`): **503** (`Intake could not be saved. Try again.`), confirming `OAS-SVC-049-AUD` passes API validation while staging database `mxfpeayghriqoctjzqlz` still awaits execution of `20261206055609_commercial_services_order_ledger.sql` + `20261206200500_commercial_services_add_49_audit_sku.sql` + `oas_service_staff` authorization (`chrome_devtools` MCP unavailable, local Supabase CLI token expired, `psql`/staging `DATABASE_URL` absent).

## Reproduction

Run from the commercial worktree. Use an empty artifact path. The dependency path below reuses the existing installation without modifying the canonical checkout.

```powershell
$env:OAS_REUSE_DEPENDENCIES = 'C:/Users/rdg83/watchtower-landing'
$previewArtifact = Join-Path ([IO.Path]::GetTempPath()) ('oas-preview-' + [guid]::NewGuid().ToString('N'))
node --test apps/commercial-services/commercial.test.cjs
node apps/commercial-services/build.mjs $previewArtifact
node apps/commercial-services/test-mobile.cjs $previewArtifact
```
