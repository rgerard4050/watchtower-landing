# Marion County listing claims, owner edits, leads and featured listings

`listings-worker.mjs` is the current directory Worker. `marion-preview.mjs` copies it to `_worker.js` in the export, writes `admin/listings.html` from `admin.html`, and writes `_routes.json`. The earlier `review-worker.mjs`, `review.sql` and `listings-migration.sql` files are superseded and have been removed. Use only `listings.sql`.

## Database

For a new private D1 database, apply `listings.sql` once and bind it as `LISTINGS`. It creates `listing_state` (including claim, owner-token, featured and owner-editable fields) and `leads`, plus the revision trigger. It is standalone: do not run it over an existing `listing_state` table, and do not apply partial migrations on top of it.

## Secrets and configuration

- `LISTINGS_ADMIN_TOKEN`: secret, at least 32 characters. Never embed it in assets or URLs. Rotate it on access changes.
- `DIRECTORY_SUBMISSIONS_ENABLED`: public claim, owner-edit and lead routes (`/api/directory-claim`, `/api/directory-owner`, `/api/directory-lead`) return 403 unless this is exactly `true` or `1`. It is off by default. `/api/directory-state` reports the gate as the boolean `submissionsEnabled`, and the public UI hides the Claim, Contact and Edit controls unless that value is `true`.
- `CONTACT_ENDPOINT` and `CONTACT_FALLBACK_EMAIL` (optional): lead notification delivery. Leads are stored even when delivery is not configured.
- Keep activation separate from implementation: leave `DIRECTORY_SUBMISSIONS_ENABLED` unset until the admin secret, edge access controls and a trusted verification process are in place.

## Routes in `_routes.json`

| Route | Access | Purpose |
|-------|--------|---------|
| `/api/directory-admin` | `Authorization: Bearer <LISTINGS_ADMIN_TOKEN>` | List pending claims, listings and leads; approve or reject claims; edit approved listings; feature or unfeature listings. |
| `/api/directory-featured` | Public GET | Active featured business IDs. |
| `/api/directory-state` | Public GET | Public listing state (claim status reduced to `approved` or `unclaimed`, badges, owner-edited fields) and `submissionsEnabled`. Never returns claimant details or owner tokens. |
| `/api/directory-claim` | Public POST, gated | Submit a claim. Creates or updates a `pending` row. |
| `/api/directory-owner` | Public POST, gated | Edit an approved listing with its owner token. |
| `/api/directory-lead` | Public POST, gated | Send a message to an approved or currently featured listing. |

## Claim and owner-token flow

1. A visitor submits a claim. The Worker stores the claimant details and generates an `owner_token` server-side. The response is `{ ok: true, id, claim_status: "pending" }`; the token is **not** returned while the claim is pending, and the pending token cannot edit anything.
2. An administrator opens `/admin/listings.html`, signs in with the admin key, and checks the submitted proof.
3. On approval, the admin response includes `owner_token` (generated at approval if the row had none). The admin page shows it with `textContent`, both in the confirmation above the pending-claims list and on the approved listing in the listings view. The administrator delivers it only to the verified owner through a trusted channel.
4. The owner opens the verified listing, chooses **Edit business**, and enters the token. It is kept in `sessionStorage` for that browser tab session and sent to `/api/directory-owner`, which accepts it only while the listing is approved.
5. Rejection leaves the listing unverified; a later claim generates a new token.

## Edge restriction checklist for `/admin/*`

The admin page and its scripts are static files, and the Worker only handles `/api/*`. The data endpoints require `LISTINGS_ADMIN_TOKEN`, but the page itself is publicly reachable unless it is restricted at the edge. Before enabling submissions in production:

- [ ] Put `/admin/*` behind Cloudflare Access (or an equivalent edge rule) limited to named administrators.
- [ ] Confirm `/api/directory-admin` still requires `LISTINGS_ADMIN_TOKEN` and rejects foreign origins on POST.
- [ ] Confirm `DIRECTORY_SUBMISSIONS_ENABLED` is unset until the above is verified.
- [ ] Serve over HTTPS only and keep `LISTINGS_ADMIN_TOKEN` as a secret binding.

This checklist is an operational requirement; nothing in this repository configures Cloudflare Access.

## Verification

From `business-index/milestone3`, build a fresh export and run `node search-ui/listings.test.mjs <fresh-export-directory>` with Node supporting `node:sqlite` and Playwright installed (set `NODE_PATH` if Playwright lives elsewhere). The test uses a temporary file-backed SQLite database that is deleted afterwards.
