> Historical baseline/planning record. The later master implementation request authorized phases A–I. Current results and instructions are in [IMPLEMENTATION-REPORT.md](IMPLEMENTATION-REPORT.md), [SETUP.md](SETUP.md) and [TEAM-HANDOFF.md](TEAM-HANDOFF.md). Earlier phase-only authorization statements below are historical.

# Incremental team-readiness roadmap

Status: proposed roadmap; only implementation Phase 1 is authorized. Stop after
each approved phase or small subphase and report the diff and verification.

The approved repository and product-scope audits remain the starting point.
This plan does not require completing all product features before handoff.
Missing required features belong in the team backlog, not the deletion list.

## Scope and architecture

Keep Next.js/React/TypeScript, PostgreSQL/Prisma, NextAuth, Redis/BullMQ, Zod,
pnpm/Turborepo, and the existing AI and media technologies. Keep one Next.js
application and a separate background worker. Organize existing code by feature;
do not introduce microservices, replacement frameworks, empty directory trees,
or generic abstraction layers.

Preserve these ownership areas:

1. Business interview and onboarding (including Business Brain editing).
2. Strategy, content generation, and content calendar.
3. AI image generation.
4. Short-video generation and editing.
5. Agents and autopilot, with mandatory human approval before publishing.
6. Automations and workflows.
7. Publishing to YouTube, Facebook, Instagram, and LinkedIn.
8. Reports and analytics.
9. Competitor intelligence and trend analysis.

Authentication, tenant isolation, brand context, storage, OAuth/token management,
scheduling, approvals, queues, AI routing, credits, and usage safeguards are
shared prerequisites. Preserve evidence dependencies even when their names refer
to excluded Ads, CRM, billing, or funnel products.

## Phase 1: environment and measured baseline

Install using the frozen lockfile, validate/generate Prisma without a database,
run safe tests and all workspace typechecks, and attempt safe builds. Record
failures separately from environment limitations in [BASELINE.md](BASELINE.md).
Do not fix application behavior or migration history in this phase.

Acceptance: reproducible commands and measured results are recorded; lockfile
changes, generated artifacts, missing prerequisites, and unverified checks are
explicit. A failed baseline is not a passing handoff gate.

Proposed follow-up requiring review: a small Phase 1 baseline-repair step to make
the declared test/lint commands runnable, correct test-only type errors, and
verify the documented Node runtime and Windows packaging requirements. Do not
combine these tooling changes with security or feature implementation.

## Phase 2: shared security, one approved subphase at a time

| Step | Bounded change | Acceptance gate |
| --- | --- | --- |
| 2A | Close media and approval tenant-isolation defects. | Tenant A cannot access or mutate tenant B's entities; failed authentication never becomes an unscoped lookup; media playback remains covered. |
| 2B | Derive reviewer/comment identity from authentication; specify authorization rules. | Forged actor/user IDs and unauthorized reviewer changes are rejected; valid approval transitions retain their contracts. |
| 2C | Centralize mandatory human publishing approval across dispatch, autopilot, workflows, scheduler, retries, and recovery. | Machine-generated approval cannot authorize publication; approval is attributable to an authorized human and the reviewed content; changed/rejected content cannot publish. |
| 2D | Define authenticated worker execution without widening browser access. | Missing/invalid machine credentials fail closed; worker operations validate tenant/entity consistency; session and machine identities remain distinct. |
| 2E | Repair password-reset request throttling and atomic code consumption. | Repeated requests cannot erase rate-limit history; concurrent confirmations consume a code once; session revocation still works. |
| 2F | Consolidate outbound-request policy and deadlines. | Initial and redirected private destinations are rejected; DNS/address handling and timeouts have negative tests. |

These are documented security corrections, not claims of behavior-preserving
mechanical changes. Each needs its own review report and regression checks.
No real social publishing or paid AI requests are needed for these gates.

## Phase 3: database stabilization

1. Resolve schema validation/referential-action problems without dropping data.
2. Reconcile migration ordering, duplicate enum changes, and omitted schema
   objects using disposable PostgreSQL only.
3. Review tenant consistency across independently related entities, cascades,
   polymorphic references, and workload-supported indexes.

Acceptance: Prisma validation and generation pass; isolated fresh-install and
representative upgrade paths are demonstrated; required models remain intact;
migration history is not silently rewritten. Table/column drops require explicit
approval and dependency evidence. Schema changes remain distinct from applying
them to any database.

## Phase 4: feature-oriented refactoring

Use the requested `src/features`, `src/server`, `src/shared`, and worker
responsibility groups as destinations where code actually belongs.

1. Move shared server infrastructure with compatibility imports where useful.
2. Consolidate duplicate dispatch implementations behind the existing API paths.
3. Extract feature use cases and queries from the most complex route handlers.
4. Split oversized pages into cohesive components and hooks feature by feature.
5. Organize worker processors and schedulers while preserving queue names and
   persisted job payload compatibility.

Acceptance: no new dependency cycles or browser imports of server-only code;
existing API shapes and queue payloads pass regression checks; responsibilities
are clear; no duplicated approval/dispatch policy remains. Avoid a new shared
package unless concrete dependency constraints justify it.

## Phase 5: evidence-based cleanup

For each proposed deletion, record callers, exports, dynamic/framework entry
points, queue consumers, schema/data references, tests, and replacement behavior.

Review unused commercial management code, landing-page host routing, obsolete
admin helpers, stale feature flags/configuration, and unsupported publishing
platforms. Unsupported adapters are currently registered, so they are not dead:
retire their scheduling/registration paths and assess persisted jobs before
removal. Keep shared Meta code for Facebook/Instagram, login OAuth independently
of publishing support, generic short-video styles, historical enum values,
credits, and strategy/reporting evidence.

Acceptance: every removal has dependency evidence and passing retained-feature
checks; no required implementation is removed because its UI/API is missing;
original attribution, copyright, licenses, and media credit metadata remain.

## Phase 6: team handoff

Produce one feature record for each of the nine ownership areas: purpose,
status, exact directories/pages/APIs/models, infrastructure and AI dependencies,
workers/queues, tests, bugs, missing functionality, tasks, acceptance criteria,
and cross-team dependencies.

Explicit backlog candidates from the approved audits include missing Business
Brain and account APIs, social connection/OAuth interfaces, analytics/report
read interfaces, competitor management/analysis APIs, and trend interfaces.
External trend-topic discovery lacks adapter implementations and must not be
documented as working. Missing product functionality requires separate approval
to implement; do not build it merely to complete the handoff checklist.

Acceptance: working, incomplete, missing, blocked, and unverified behavior is
distinguished; developers have bounded tasks and clear ownership; critical shared
security and infrastructure gates pass. Completing all nine features is not a
handoff prerequisite.

## Phase 7: documentation and final verification

Prepare/update README.md, CONTRIBUTING.md, and docs/ARCHITECTURE.md, SETUP.md,
FEATURES.md, API.md, DATABASE.md, SECURITY.md, WORKERS.md, AI-INTEGRATION.md,
KNOWN-ISSUES.md, and TEAM-HANDOFF.md from the resulting implementation.

Acceptance: a developer follows the documented supported-runtime setup; frozen
installation, generation, tests, typechecks, and builds are reproducible;
remaining feature gaps have actionable tasks; operational prerequisites and
environment ownership are accurate; no secrets or unrelated user files are
included. No automatic commit or push.

## Review report required after every implementation step

Report objective; exact changed/added/moved/deleted files; reasons; behavioral
changes; tests and verification; risks/blockers; git diff summary; suggested
commit message; and the next bounded step. Do not proceed to a later phase
without explicit approval.
