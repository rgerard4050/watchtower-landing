# Sentinel owner verification candidate

The parent is 9971444d75d26660c7395b477044810210ba1d5b. The existing profile claim links keep their stable listing IDs. Use the directory detail panel or /business-index/owner to select an exact business. The operator review link is available even when delivery is disabled.

## Private review

In the authenticated listings desk, search the catalog by ID. Check historical and operator holds first. Record a private evidence reference, independently source and verify the business inbox, and document the basis for the representative's authority. Never copy secrets or codes into review evidence.

* Use inbox-only verification when authority remains uncertain. Confirmation creates a pending claim. An applicant email, website control, or registration match alone is insufficient for owner access.
* For automatic access, verify a signed mandate or complete registry checks plus an independent callback. Use the 30-day authorization action only for the exact reviewed inbox. After manual approval, complete this step to enable private sign-in. An approved listing cannot switch inboxes through self-service. Route disputes and changes of representative to manual review.
* Hand off the listing ID and decision receipt through a private channel. The authenticated history panel shows the latest 100 events. Review edit receipts in the edits queue against exact proposed fields, consent, rights and base revision. A sign-in never publishes an edit.
* Withdraw authorization to invalidate outstanding challenges and access. Re-vetting replaces prior access. Credential revocation blocks recovery until independent review. Sign-out expires only the current credential. Historical decisions and corrections remain in place.

## Hosted gates

No bindings or schema are installed by these files. Keep both enable flags unset. Use a separately approved isolated environment before any public rollout.

1. Review the proposed SQL against a private D1 copy, including existing hardening and the revision trigger. Validate backups, retention, concurrent writes and rollback. Never run proposed SQL as part of a Pages build.
2. Bind LISTINGS, ASSETS, LISTINGS_ADMIN_TOKEN, an independent random DIRECTORY_CONTACT_HMAC, DIRECTORY_TURNSTILE_SECRET and DIRECTORY_TURNSTILE_SITEKEY. Protect the admin desk with private access and disable request body, authorization and cookie logging. Confirm HTTPS, same-origin POSTs, Turnstile hostname and directory-contact action, trusted edge IP headers, cookie handling and CSP on the hosted route.
3. Isolate verification-mail.mjs in a separate Worker without public routes, preview URLs or workers.dev. Only the directory Worker may call its DIRECTORY_CONTACT_TRANSPORT service binding. Bind AGENTMAIL_SENTINEL_INBOX_KEY solely there. Verify provider-enforced send scope for sentinel-ocala-verify@agentmail.to only. If scope cannot be enforced, keep delivery off. Never substitute an account key. DIRECTORY_SELF_SERVICE_ENABLED and ALLOW_EXTERNAL_DELIVERY require separate explicit authorization before activation. Confirm provider acceptance format and delivery only during an authorized canary. No resend on ambiguous delivery.
4. Verify the complete hosted experience on mobile and desktop including fallback, denial, expiry, replay, sign-out, recovery, withdrawal and private audit. Confirm rate limits and alerting. Disable initiation and sending on rollback, revoke affected credentials and preserve the audit ledger.

## Offline checks from business-index/milestone3

Run node --test search-ui/owner-flow.test.mjs with Chromium installed (CHROMIUM_PATH overrides /usr/bin/chromium). Each case uses a disposable Miniflare D1 database or a mocked mail provider. Browser tests use the checked-in Sentinel listing, local Worker and simulated Turnstile and delivery. These checks cannot attest to the full release.

Set BI_ACCEPTED_ARTIFACT to the retained cbb0c20 Pages root and run node --test marion-owner-submission.test.mjs marion-dispositions.test.mjs. Paths below are relative to that root.

* Both suites need business-index/assets/search-fl.json and business-index/assets/marion-coordinates.json.
* Dispositions also needs business-index/assets/mapped-addresses.json, business-index/profiles/<id>.html for each of the 33 reviewed IDs, business-index/locations/fl/12083.html and all business-index/locations/fl/12083/page/*.html.

Run node verify-owner-candidate.mjs RETAINED_9971444_ROOT FRESH_CANDIDATE_ROOT on distinct full exports. This compares all original files outside the explicit Worker, routing and UI changes byte for byte, including profile pages and sitemaps. Run node search-ui/listings.test.mjs FRESH_CANDIDATE_ROOT and the preserved browse test with its pinned SENTINEL_PUBLIC_RELEASE. Keep all release checks pending until the required original artifacts are available.
