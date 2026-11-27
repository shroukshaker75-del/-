# Automations and workflows

1. **Purpose:** Execute existing scheduled and event-driven generation workflows with observable state and bounded outbound calls.
2. **Status:** PARTIAL. Static implementation is separate from live integration verification.
3. **Exact source areas:** `apps/web/src/features/automations`, `packages/domain/src/capabilities`. A planned area without code is not an empty placeholder directory.
4. **Frontend pages/components:** `apps/web/src/features/automations` Next route wrappers remain in apps/web/src/app; see [API inventory](../API.md) and [move manifest](../FILE-MOVES.json).
5. **Backend services:** feature server/ modules in these areas when present; remaining HTTP/application operations are still in the route handlers listed below. Route decomposition is incremental, not claimed complete.
6. **API endpoints/contracts:**

- `GET|POST /api/automation-schedules` — `apps/web/src/app/api/automation-schedules/route.ts`
- `PATCH|DELETE /api/automation-schedules/[id]` — `apps/web/src/app/api/automation-schedules/[id]/route.ts`
- `GET|POST /api/automations` — `apps/web/src/app/api/automations/route.ts`
- `POST /api/automations/trigger` — `apps/web/src/app/api/automations/trigger/route.ts`
- `GET|POST /api/automations/workflows` — `apps/web/src/app/api/automations/workflows/route.ts`
- `PATCH|DELETE /api/automations/[id]` — `apps/web/src/app/api/automations/[id]/route.ts`
- `POST /api/automations/[id]/run` — `apps/web/src/app/api/automations/[id]/run/route.ts`
- `POST /api/workflows/dry-run-draft` — `apps/web/src/app/api/workflows/dry-run-draft/route.ts`
- `GET|POST /api/workflows` — `apps/web/src/app/api/workflows/route.ts`
- `GET /api/workflows/runs` — `apps/web/src/app/api/workflows/runs/route.ts`
- `GET|PATCH /api/workflows/runs/[runId]` — `apps/web/src/app/api/workflows/runs/[runId]/route.ts`
- `POST /api/workflows/validate-draft` — `apps/web/src/app/api/workflows/validate-draft/route.ts`
- `POST /api/workflows/[id]/dry-run` — `apps/web/src/app/api/workflows/[id]/dry-run/route.ts`
- `GET|PATCH|DELETE /api/workflows/[id]` — `apps/web/src/app/api/workflows/[id]/route.ts`
- `GET|POST /api/workflows/[id]/runs` — `apps/web/src/app/api/workflows/[id]/runs/route.ts`
- `POST /api/workflows/[id]/validate` — `apps/web/src/app/api/workflows/[id]/validate/route.ts`

Request/response schemas and error shapes in the linked source are authoritative. [API.md](../API.md) describes shared auth and intentional security changes.

7. **Database models:** `AutomationRule`, `AutomationRun`, `AutomationSchedule`, `Workflow`, `WorkflowVersion`, `WorkflowRun`, `WorkflowStepRun`. See packages/db/prisma/schema.prisma; schema changes require shared coordination.
8. **Domain dependencies:** `packages/domain/src/capabilities`. Keep evidence and historical compatibility even where management UI is excluded.
9. **AI/integrations:** Capability execution invokes existing generation routes through authenticated worker requests.
10. **Workers/queues:** apps/worker/src/automations; apps/worker/src/schedulers/automation.ts; apps/worker/src/schedulers/autopilot.ts. Exact constant values and source locations are in [SOURCE-INVENTORY.json](../SOURCE-INVENTORY.json).
11. **Existing tests:** `packages/domain/src/capabilities/registry.test.ts` Shared regression files: packages/domain/src/server/security.test.ts, packages/db/src/publishing-approval.test.ts, apps/web/src/server/security/regressions.test.ts, anonymous.test.ts in that same directory and apps/web/src/server/http/body.test.ts.
12. **Missing tests:** authenticated two-tenant browser flow, Redis processor integration where applicable, provider fixture contract coverage and controlled failure/recovery tests. Live integration verification is separate from unit success.
13. **Known bugs/limitations:** Capability discovery and social-connection interfaces are absent. Machine publish/approve/schedule steps intentionally fail rather than bypass review. Redis integration has not been exercised.
14. **Missing functionality:** covered by the limitations above; do not present incomplete interfaces as working. Review [KNOWN-ISSUES.md](../KNOWN-ISSUES.md) before adding shared dependencies.
15. **Prioritized owner tasks:**

- P1: finish capability discovery and workflow validation UI contracts
- P1: implement explicit pause-for-human-review workflow behavior using the shared approval policy
- P1: Redis integration tests for due claims, duplicate ticks, retries and failure recovery

16. **Acceptance criteria:** A dry run cannot mutate external services; machine flags cannot bypass human approval; webhook redirects/private DNS/deadlines are guarded; duplicate schedule ticks do not duplicate side effects. Run typecheck, lint, tests, boundaries and routes; add targeted regressions for changed behavior. No paid services or real publishing in default tests.
17. **Feature dependencies:** All executable feature capabilities, publishing owner and shared queue infrastructure.
18. **Shared files requiring coordination:** packages/db/prisma/schema.prisma, packages/domain/src/index.ts, packages/domain/src/client.ts, packages/domain/src/server/index.ts, packages/ai/src/index.ts, apps/web/src/server, apps/web/src/shared/config/features.ts, worker bootstrap, root manifests/lockfile and .env.example. Publishing claims and queue payloads require joint review.
19. **Recommended branch:** feature/automations.
