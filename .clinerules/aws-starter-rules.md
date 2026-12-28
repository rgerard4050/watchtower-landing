# Agent rules

**Source of truth: `AGENTS.md` at the repository root.** Every agent working in this repository, including this tool, must follow `AGENTS.md`. If anything here differs from `AGENTS.md`, `AGENTS.md` wins.

The generic AWS starter guidance that previously lived in this file is superseded. Do not re-introduce it as project guidance.

Key points from `AGENTS.md` (see that file for the full text):

- Correctness and isolation over speed or cleverness; keep changes small and reviewable.
- Never modify production databases, deploy, create production commits, or change live configuration without explicit, specific authorization in the current conversation.
- Test databases: never use plain `:memory:` SQLite when multiple connections, Playwright, or concurrent workers are involved. Use a shared-memory URI or a temporary file deleted in `finally`.
- Business Index: the public surface is a static, allowlisted projection. Claim, verification, featured, and lead features keep activation and configuration separate from implementation and stay gated until secrets, access controls, and trusted intake are configured.
- Preserve the existing Business Index map and list design language.
- Respect media rights and approved-host policy (`policy.json`, `rights.json`).
