# Watchtower Agent Operating Protocol

These are persistent project operating rules for all future Codex work in Watchtower.

## 1. Token and usage efficiency

Token and usage efficiency is a hard requirement. Avoid exhausting available model usage in the middle of a build.

For every task:

- Inspect only files relevant to the requested slice.
- Do not repeatedly re-audit the entire repository.
- Reuse conclusions already documented here, in architecture docs, and in prior reports unless evidence has changed.
- Do not restate the user's entire prompt, dump large files or diffs, narrate routine reasoning, or repeatedly explain established facts.
- Prefer targeted searches, batched related reads/tool calls, and the minimum number of modified files.
- Run the minimum meaningful test set first; broaden only when needed. Do not run expensive or redundant tests after every tiny edit.
- Summarize command output instead of reproducing long logs.
- Keep normal completion reports concise: approximately 250–500 words unless a serious blocker requires more detail.
- Use additional tokens only when they materially reduce technical risk.

## 2. Reuse proven work

Before building something new, inspect whether Watchtower already has the concept. Prefer existing tables, RPCs, routes, components, APIs, domain models, and infrastructure. Do not create parallel implementations merely because they are easier, and do not introduce duplicate root entities.

Established domain direction:

```text
scan_collections
→ scan_collection_items
→ scans
→ jobs
→ intakes
→ passports/manifests
→ marketplace/settlement
```

Collection != Bounty != Job.

Do not create a new `bounties` table unless the founder explicitly changes this decision.

## 3. Canonical repository

`watchtower-landing` is the canonical Watchtower production codebase. Other prototypes may be used as UX references but must not silently become production architecture. The separate localStorage Resident/Driver prototype proved UX behavior only; do not copy its localStorage architecture into canonical Watchtower.

## 4. Proven product flow

The target interaction is:

```text
Resident
→ create/stage material
→ request pickup
→ Driver privilege
→ GO DRIVER
→ Ocala bounty map
→ claim
→ arrive
→ independent Driver evidence
→ verify
→ Active Load
→ return to map and continue hunting
```

- Resident Home = ACT
- Driver Map = WORK
- Operations = MANAGE
- Landing/Learn = EXPLAIN
- Driver remains map-first.

## 5. Production Slice 1 boundary

Production Slice 1 stops at:

```text
PICKUP_VERIFIED → Active Load
```

Do not silently extend into `LOADED → DELIVERED → RECEIVED → SETTLED` until explicitly authorized. Yard, receiving, and settlement are a separate future slice.

## 6. Database and Supabase safety

- Existing/live Supabase project ref: `eypovuxuddiqgncjdpkq`
- Staging Supabase project ref: `mxfpeayghriqoctjzqlz`
- Treat these as completely separate environments.
- Never modify live unless the founder explicitly authorizes production work.
- Current staging rule: local file preparation only until explicit authorization is given to execute staging SQL.
- Never run `supabase db push` automatically. Migration history is divergent and blind pushes are unsafe.
- Never automatically apply `20260806120000_bounty_payouts_core.sql`; the payout proposal is not approved.
- Do not add payout, marketplace, settlement, yard, or gamification migrations to another slice merely because their timestamps are earlier.
- Select migrations deliberately by actual dependency.

## 7. Deployment and Git safety

Never automatically perform any of the following unless explicitly requested:

- Deploy production or use `vercel --prod`.
- Promote a preview.
- Commit, push Git, or merge branches.
- Mutate live Supabase.
- Change production environment variables.

Preview/staging and production are separate authorization levels.

## 8. Approval boundaries

When an action requires user authorization, stop before performing it. Examples include:

- Database migration execution or Supabase schema mutation.
- Production deployment.
- Staging deployment when not already authorized.
- Destructive file operations or deleting/moving large existing systems.
- Git commit, push, or merge.
- Changing secrets or environment configuration.
- Irreversible data operations.
- Changing financial logic.

Do not bury approval requests inside paragraphs.

## 9. Required action panel

At the bottom of every meaningful Codex response, include `## NEXT ACTION`, followed by exactly one of:

```text
### ✅ DONE
### 👀 REVIEW
### ⚠️ APPROVAL REQUIRED
### ⛔ BLOCKED
```

Use `DONE` when no approval is needed, `REVIEW` when the user should inspect something, `APPROVAL REQUIRED` when explicit authority is required, and `BLOCKED` when a technical dependency prevents continuation.

When approval is required, state exactly what would happen. Example:

```text
## NEXT ACTION
### ⚠️ APPROVAL REQUIRED

Approve:
`Apply ONLY 20260809191836_driver_pickup_evidence.sql to STAGING mxfpeayghriqoctjzqlz`

Will NOT:
`touch production`
`run supabase db push`
`apply bounty_payouts`
`deploy production`
```

## 10. Copy-ready user actions

Whenever the user needs to run or paste something:

- Put it in its own fenced code block; never bury commands in prose.
- Keep each command block narrowly scoped and prefer one copyable block over several fragments.
- Include the working directory when relevant.
- For another agent, provide one complete fenced prompt.
- Clearly label SQL `STAGING ONLY` or `PRODUCTION — EXPLICIT APPROVAL REQUIRED`; do not rely on styling alone for safety.

## 11. Short, decision-oriented reviews

When code changes are complete, report only:

- What changed.
- What was preserved.
- Tests/result.
- What remains mocked or incomplete.
- Any risk.
- Next action.

Do not reproduce the full implementation narrative unless requested. If there are multiple choices, use at most three options: A — recommended, B — alternative, C — stop/defer. Put the recommendation first.

## 12. Inspect before asking

Do not ask questions that code inspection can answer. Before asking the founder for technical information, inspect the repository, existing configuration, and documented decisions. Ask only when a genuine founder/product decision or unavailable credential/environment fact is required.

## 13. Preserve founder decisions

Do not casually reopen settled product decisions:

- Resident is the default identity.
- Driver is a privilege/capability, not a separate application identity.
- Driver experience is map-first.
- After verified pickup, return to the map because a Driver may collect multiple bounties.
- Active Load represents verified collected work.
- Yard handoff comes later.
- Do not fabricate operational states or money.
- Simulated/demo values must remain visibly identified as such.
- Resident and Driver evidence remain independent.
- Preserve working functionality while simplifying UX.

If new evidence materially conflicts with a decision, flag it for `REVIEW` instead of silently changing architecture.

## 14. Token-saving response format

Default Codex response:

- One to three sentence result.
- Compact bullets only when necessary.
- Test result.
- Required `NEXT ACTION` panel.

Do not produce a 2,000-word report when 300 words answers the question. Detailed audits are appropriate only when explicitly requested or necessary for safety.

## 15. Continuation behavior

At the beginning of future tasks:

1. Read this file.
2. Respect existing documented architecture.
3. Inspect relevant changed files.
4. Continue from current filesystem state.
5. Do not restart the project conceptually.

If interrupted, resume from actual filesystem state rather than rebuilding previous work.

## Nonpayable bounty acceptance gate
Payment and public marketplace restrictions are intentional temporary safeguards. Preserve payment implementation and legacy marketplace tests for the future payment-enabled release. Do not weaken pilot-denied routes to satisfy legacy tests. Before payment activation, demonstrate one verified end-to-end nonpayable bounty: Resident scan and collection, pickup request, driver claim and verified pickup, active load, operator intake, material passport, marketplace eligibility and settlement eligibility without moving money. Record acceptance evidence and obtain release authorization before enabling payments. Use pilot-specific acceptance tests for the nonpayable release; retain legacy tests for the payment-enabled environment.
