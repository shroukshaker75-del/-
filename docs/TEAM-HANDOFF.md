# Team handoff

Read [IMPLEMENTATION-REPORT.md](IMPLEMENTATION-REPORT.md), [SETUP.md](SETUP.md) and [KNOWN-ISSUES.md](KNOWN-ISSUES.md) first. Current readiness is **NOT READY for an unqualified shared-environment handoff**: the local source/test foundation is improved, but reproducible production packaging and a working Redis-backed full startup are not yet certified. Missing product features alone are not the reason for this assessment.

Each owner has an independent record with purpose, status, exact source areas, pages/services/API contracts, models, domain/AI/worker dependencies, tests, missing work, acceptance criteria, coordination points and branch name. [FEATURES.md](FEATURES.md) links all nine records.

## Shared foundation owner backlog

| Priority | Task | Acceptance |
|---|---|---|
| P0 | Run frozen install/full standalone build in isolated Linux CI/container | deployable standalone artifact produced without disabling requirements; worker source/runtime packaging verified |
| P0 | Exercise root setup with project-local Postgres and Redis | signup/login/interview works, worker readiness reaches 200, schedulers register and shutdown cleanly; no live social credentials |
| P0 for existing data | Reconcile historical migrations on an explicitly approved clone | data-preserving forward plan rehearsed with counts, drift report and restore plan; original applied history not rewritten |
| P1 | Full authenticated two-tenant negative matrix | media, approvals, products, schedules, workflows and workspace switching reject foreign references under every role |
| P1 | Test real BullMQ scheduling/recovery with fakes | duplicate ticks/retries do not skip approval or duplicate controlled side effects; old jobs fail safely and can be re-reviewed |
| P1 | Normalize remaining error and metering paths | no internal error leakage, deterministic credits/usage under failures and concurrency, documented fail-open policies |
| P1 | Verify shared media deployment and provider transport | web/worker share durable paths, provider receives only approved bytes using an authorized delivery mechanism |

## Suggested merge order for owner work

Stabilize environment/security first. Onboarding and Business Brain establish fixtures; strategy/calendar/content consume those fixtures. Image/video owners can work independently with fixture media and gateway fakes. Publishing owns OAuth/account/review transport jointly with shared security. Automations/agents integrate generation and pause at review. Analytics and intelligence expose retained worker/domain logic through new tenant-scoped read interfaces. Coordinate schema and exports rather than blocking all feature work on complete product delivery.

Feature acceptance criteria are in each ownership record. Owner changes must preserve the four supported destinations, historical compatibility, human approval and existing technology versions unless separately approved. No owner should treat incomplete social/account/reporting pages as dead code or reintroduce excluded Ads/CRM/billing products.

## Manual commit sequence

No commits were made. After reviewing the working tree, manually split the changes into: (1) tooling/runtime/test baseline; (2) auth/tenancy/body/reset/SSRF security; (3) human publishing policy and credit invariants; (4) safe schema/fresh-init documentation; (5) shared infrastructure/worker setup; (6) feature moves and page extracts; (7) proven legacy cleanup/navigation; (8) documentation and verification records. Keep related move/import corrections together. Never stage .vscode or local secrets accidentally. Review the move/change manifests before staging.

Upstream remains origin at https://github.com/ahmedlol465/hackathon-ai-marketing.git; implementation branch is refactor/team-ready. Future manual publishing account is shrouqshaker. No authentication, Git identity or remote URLs were changed; no commit, push or PR was created.
