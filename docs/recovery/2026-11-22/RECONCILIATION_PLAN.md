# Reconciliation Plan — 2026-11-22

## Chosen integration base

**VERIFIED:** `integration/watchtower-capability-expansion` is based on local `65ff4e7ba895d80c1bbb2f62c47c1ca92625a1f9`.

This is the safest base because it preserves the two local recovery commits and permits the existing dirty working tree to remain untouched. The three remote-only commits are preview-routing changes, not a prerequisite for preserving recovered source.

## Remote-only intent to review

| Commit | Intent | Reconciliation action |
|---|---|---|
| `c5d69e9` | Install Submittal runtime dependencies | Compare dependency intent with current `package.json`; manually add only still-required packages. |
| `af26d1c` | Route Submittal pilot | Compare route behavior with current root/public deployment model. Do not assume the historical `/pilot` route is still correct. |
| `200b8bf` | Expose Submittal routes | Review each rewrite/API mapping against current `.vercelignore` and function limits. |

## Known conflict surface

- **VERIFIED:** Remote-only committed changes touch `package.json` and `vercel.json`.
- **VERIFIED:** Both files also have current uncommitted changes.
- **VERIFIED:** No other committed local/remote path overlap was found.
- **RISK:** Automatic merge/cherry-pick would obscure which dependency and route changes belong to the current recovered system.

## Safe sequence

1. Keep the recovery and backup branches unchanged.
2. Inventory current `package.json`, `package-lock.json`, `vercel.json`, and `.vercelignore` requirements by deployed surface.
3. Reproduce remote intent as a minimal manual patch on a dedicated capability feature branch; do not merge the remote branch wholesale.
4. Run focused unit tests, then browser/API tests, then a preview deployment verification.
5. Confirm function packaging, route reachability, and payment-mode fail-closed behavior.
6. Review the diff before any commit. Commit/push/merge remain separate approvals.

## Explicit exclusions

- Do not run `git pull`, merge, rebase, reset, clean, or force-push as part of reconciliation.
- Do not apply Supabase migrations automatically.
- Do not activate payout, settlement, yard, or marketplace mutations.
- Do not deploy production or change production environment variables.
