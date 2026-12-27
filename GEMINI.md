# Watchtower & Business Index — Agent Standards

**Status:** Authoritative. All agents (Codex, Claude, Gemini, Cursor, Kilo, etc.) must follow these rules. Project-specific instructions always take precedence over generic tool defaults.

This repository contains two related but distinct concerns:

1. **Watchtower** — the AI-assisted recycling and resource-recovery platform (capture → job → intake → passport → listing → settlement).
2. **Business Index (Sentinel)** — the local business directory for Marion County / Ocala, currently under `business-index/`.

Both must be treated with commercial-grade discipline.

---

## Core Engineering Principles

1. **Correctness and isolation over speed or cleverness.**
2. **Educate.** After every non-trivial change, briefly explain *why* the approach was chosen and any important trade-offs. Do not assume the reader already knows the rationale.
3. **Small, reviewable increments.** Prefer focused changes that can be inspected and reversed independently.
4. **Preserve existing design language.** The Business Index map + list UI (dark sidebar, map aesthetic, filters) must remain coherent. Do not introduce visual regressions or competing patterns without explicit approval.
5. **No unauthorized production impact.** Never modify production databases, perform deployments, create production commits, or change live configuration unless the user has given explicit, specific authorization in the current conversation.
6. **Defensive coding is mandatory.** Prefer safe access patterns, explicit error handling, proper transaction boundaries, and clear failure modes. The C1–C9 class of defects (unsafe key access, missing guards, multi-row update bugs, missing rollbacks, read-only connection misuse, rights/policy bypasses) must not be re-introduced.

---

## SQLite & Test Database Rules (Critical)

When creating disposable or test databases:

- **Never** use plain `:memory:` if multiple connections, connection pools, Playwright, or concurrent workers are involved.
- Prefer one of these patterns:
  - Shared-memory URI: `file:testdb?mode=memory&cache=shared` (with `uri=True` / equivalent)
  - A properly managed temporary file that is deleted in a `finally` / context-manager block
- Each test must start from a known-clean state. Shared mutable state across tests is unacceptable.
- Document the isolation strategy when the test setup is non-trivial.

These rules exist because plain `:memory:` silently creates a private database per connection, which produces flaky and incorrect test results under realistic conditions.

---

## Business Index Specific Rules

- The public surface is a static, allowlisted projection only. Private evidence, review rationales, acquisition data, internal IDs, and operator state must never leak into public artifacts.
- Claim / verification / featured / lead-generation features must keep **activation and configuration** cleanly separated from the core implementation. Implementation may land; activation remains gated until secrets, access controls, and trusted intake are configured.
- Rights and approved-host policy enforcement is non-negotiable. Media and website data must respect `policy.json` and `rights.json` (or their successors).
- Prefer reversible, reviewed corrections over destructive updates. Reviewed facts outrank imports.
- When working in `business-index/ingestion/intelligence/`, treat the local SQLite ledger and private/ directory as sensitive. Do not expose them through static serving or commit private material.

---

## Broader Watchtower Rules

- The AI layer is advisory. Durable application state and permitted next actions are owned by the product workflow and server-side authority, not by model output.
- Respect the settled domain model in `DOMAIN_MODEL_FOUNDER_DECISIONS.md`. Do not invent new roles, specializations, or authority paths that contradict the founder decisions.
- Canonical lifecycle (scan → job → intake → passport → listing → transaction) must be protected. Do not introduce competing workflows without explicit approval.
- RLS, RPCs, and server commands own authorization. Client-side checks are never sufficient.

---

## Required Behavior on Every Task

- Read the relevant existing documentation before proposing large changes.
- Prefer extending existing patterns over inventing parallel ones.
- When a better approach exists, state it clearly and explain the trade-off, then follow the user’s choice.
- Keep activation, secrets, and production configuration out of feature implementation commits unless explicitly instructed otherwise.
- After implementing tests, confirm the isolation strategy meets the SQLite rules above.

---

## Documents That Remain Authoritative

Agents should consult these when the topic is relevant:

- `DOMAIN_MODEL_FOUNDER_DECISIONS.md` — settled authority, roles, and physical-value vocabulary
- `BUSINESS_INDEX_RELEASE.md` — release boundaries, public/private separation, and genuine blockers
- `business-index/ingestion/README.md` and `business-index/ingestion/intelligence/README.md` — ingestion and evidence-operations constraints
- `NEXT.md` — current sprint focus (when active)

Generic AWS toolkit rules that previously lived in this file are superseded. Do not re-introduce them as primary guidance.

---

## Summary for Agents

Work as a senior engineer building a commercial product that will be used in the real world. Prefer clarity, safety, and long-term maintainability. Educate as you go. Protect production. Preserve the existing Business Index experience. Treat test isolation and data rights as first-class concerns.

When in doubt, ask before making irreversible or production-facing changes.
