# Next Actions — 2026-11-22

Independent product evidence remains in the [original audit](https://github.com/rgerard4050/watchtower-landing/blob/1aa2b84c14d11810522a2fa274567f5969ee10a6/docs/recovery/2026-11-22/NEXT_ACTIONS.md).

## Deployment and environment containment

1. Remove production Supabase defaults from `api/compass.py` and marketplace/server paths; require explicit environment selection.
2. Reconcile `package.json`, `vercel.json`, and `.vercelignore` manually from the three remote-only commits.
3. Resolve the 12-versus-13 function packaging test expectation.
4. Deploy preview only after explicit authorization, then verify browser → API → data → response before considering production.

## Decision gates

- **APPROVAL REQUIRED:** Any D1/Supabase schema mutation, financial logic change, preview deployment, environment-variable change, Git commit/push/merge, or production action.
- **NO APPROVAL NEEDED:** Additional read-only inspection, focused local tests, and local code review.
