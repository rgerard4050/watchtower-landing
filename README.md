# Sentinel / Watchtower — Evidence-First Intelligence for the Physical Economy

**Identify resources. Verify the evidence. Connect people to useful outcomes.**

Sentinel is the public-facing direction of an evolving collection of software projects led by **Ryan Gerard**. Watchtower is the underlying resource-recovery and custody workflow. Our goal is to help residents, businesses, contractors, and materials buyers make better decisions about physical assets, local services, and commodity recovery — with records that can be checked rather than AI assertions that must be trusted.

**Live public surface:** [Sentinel Business Index](https://directory.ocalaassetsecurity.com/business-index/) · [Project repository](https://github.com/rgerard4050/watchtower-landing)

> **Status note:** This repository contains a mixture of implemented software, active development, and experiments. A documented design is not proof of production readiness, customer adoption, reliable valuation, or commercial revenue. Individual live services may run from different branches or deployments; this README does not certify their current health.

## Why we're building this

Useful information about physical assets and local businesses is fragmented. A photo may identify an item, but it rarely tells you what it is worth, who can recover it, who can do the work, whether a quoted price is supported, or what happened afterward.

We want to connect those steps without hiding uncertainty:

```text
Observation (photo, video, document, scale ticket)
    -> structured identification and evidence
    -> local business / material / price cross-reference
    -> human review and authorization
    -> service request, recovery, offer, or other action
    -> recorded outcome and auditable history
```

AI is an assistant to this workflow, **not the authority for custody, money, permissions, or truth**.

## Project areas

| Area | What it is intended to do | Evidence / limitation |
| --- | --- | --- |
| **Sentinel Business Index** | Organize and surface local business information to support discovery and market intelligence. | A public directory has been deployed; coverage, freshness, and record accuracy require ongoing verification. |
| **Commodity Intelligence** | Combine material grades, scale tickets, regional observations, and source-backed pricing checks. | Extraction, verification, and benchmark design are in development. A dependable live price index has **not** been established here. |
| **Watchtower Recovery** | Connect collection, scan, pickup, driver custody, intake, material passport, offers, and transaction workflows. | Architecture and application code exist; this README does **not** claim a verified live end-to-end paid transaction. |
| **Scanner / visual intake** | Turn photos and other field observations into structured reviewable records. | AI recognition can be wrong. Capture, deployment, and workflow availability must be tested per surface. |
| **Proof / audit layer** | Preserve provenance, explicit approvals, failure states, and reviewable decisions. | Engineering direction, not a claim of independently certified security or a novel cryptographic protocol. |

The broader ambition is an **economic intelligence network for physical resources**: one authorized observation could help create a documented inventory, identify qualified providers, prepare a scope, request a quote, or connect verified material to a buyer. These are proposed integrated outcomes, **not all currently shipped features**.

## Engineering principles

- **Evidence before confidence.** Preserve sources, timestamps, grades, and uncertainty; distinguish observed facts from estimates.
- **Human authority.** Require appropriate authorization before consequential actions; do not let a model invent permissions.
- **Durable state.** Design for idempotency, transactional consistency, explicit lifecycle changes, and recovery from partial failure.
- **Traceability.** Record custody, approvals, corrections, and valuation context without silently rewriting history.
- **Defensive testing.** Challenge assumptions, reproduce bugs, document failures, and verify fixes within authorized systems.
- **Privacy and security.** Protect credentials, personal data, internal controls, and sensitive operational details.
- **Accessible value.** Make useful tools available to smaller operators and communities, not just large organizations.

We do not claim a security guarantee, third-party certification, patentable invention, or proven market traction without independent evidence.

## What makes the approach interesting

None of computer vision, local directories, asset passports, audit logs, or marketplaces is new on its own. The hypothesis worth testing is whether **connecting them into one evidence-backed workflow** can reduce the cost and uncertainty of physical-world decisions.

A breakthrough for this project must be measured by a new demonstrated capability, a reproducible reliability improvement, or an independently useful customer outcome — not merely by shipping another feature.

**Near-term validation goal:** deliver a real, authorized customer outcome, document its cost and quality, and test whether anyone will pay for it. This is a goal, not a revenue claim.

## Technology and development

This repository includes JavaScript/Node.js application code, browser/PWA surfaces, server APIs, Supabase/PostgreSQL-related assets, AI integrations, and automated tests. Some branches or historical files also include experimental payment and web3 integrations. **Their presence does not mean live payments are enabled or recommended.**

To inspect locally:

```bash
npm install
npm test
```

Some integration and browser tests require their own environment or configuration. Review package scripts and example environment files before running services. Never commit credentials or expose privileged database keys in browser code.

## Collaboration and commercial work

We are interested in practical collaboration around:

- Local market intelligence and business-data quality
- AI-assisted document and image intake with human verification
- Asset and material provenance
- Audit-friendly operational software
- Workflow automation, API integration, and reliability testing

For commercial inquiries: **contact.watchtowerer@gmail.com**

## Transparency, ownership, and safety

Public documentation is intended to make the mission, methods, and limitations inspectable. It does not authorize access to private deployments, data, credentials, or other people's systems. Not all related repositories or data assets are public. Before any additional source publication, we review repository contents **and history** for secrets, personal information, licensing restrictions, and operational risk.

**Maintainer:** Ryan Gerard · Sentinel / Ocala Asset Security

**Current positioning:** Active engineering and commercial validation; no claim here of independently verified recurring revenue or complete production readiness.
