# Marketing strategy and content calendar

1. **Purpose:** Generate evidence-grounded strategy, content and scheduling plans from business context.
2. **Status:** PARTIAL. Static implementation is separate from live integration verification.
3. **Exact source areas:** `apps/web/src/features/strategy`, `apps/web/src/features/content`, `apps/web/src/features/content-calendar`, `packages/domain/src/strategy`, `packages/domain/src/content-calendar`, `packages/domain/src/revenue-intel`, `packages/domain/src/ads`. A planned area without code is not an empty placeholder directory.
4. **Frontend pages/components:** `apps/web/src/features/strategy`, `apps/web/src/features/content`, `apps/web/src/features/content-calendar` Next route wrappers remain in apps/web/src/app; see [API inventory](../API.md) and [move manifest](../FILE-MOVES.json).
5. **Backend services:** feature server/ modules in these areas when present; remaining HTTP/application operations are still in the route handlers listed below. Route decomposition is incremental, not claimed complete.
6. **API endpoints/contracts:**

- `POST /api/content/batch` — `apps/web/src/app/api/content/batch/route.ts`
- `POST|GET /api/content` — `apps/web/src/app/api/content/route.ts`
- `POST /api/content/[id]/approve` — `apps/web/src/app/api/content/[id]/approve/route.ts`
- `POST /api/content/[id]/publish-targets` — `apps/web/src/app/api/content/[id]/publish-targets/route.ts`
- `POST /api/content/[id]/review` — `apps/web/src/app/api/content/[id]/review/route.ts`
- `POST /api/content/[id]/schedule` — `apps/web/src/app/api/content/[id]/schedule/route.ts`
- `GET /api/content-calendar/readiness` — `apps/web/src/app/api/content-calendar/readiness/route.ts`
- `POST|GET /api/content-calendar` — `apps/web/src/app/api/content-calendar/route.ts`
- `POST /api/content-calendar/[id]/approve` — `apps/web/src/app/api/content-calendar/[id]/approve/route.ts`
- `PATCH|DELETE /api/content-calendar/[id]` — `apps/web/src/app/api/content-calendar/[id]/route.ts`
- `POST|GET /api/strategy` — `apps/web/src/app/api/strategy/route.ts`
- `POST /api/strategy/[id]/approve` — `apps/web/src/app/api/strategy/[id]/approve/route.ts`
- `GET /api/strategy/[id]/budget` — `apps/web/src/app/api/strategy/[id]/budget/route.ts`
- `GET /api/strategy/[id]/channels` — `apps/web/src/app/api/strategy/[id]/channels/route.ts`
- `POST /api/strategy/[id]/evolve` — `apps/web/src/app/api/strategy/[id]/evolve/route.ts`
- `GET /api/strategy/[id]/execution-plan` — `apps/web/src/app/api/strategy/[id]/execution-plan/route.ts`
- `GET /api/strategy/[id]/plan` — `apps/web/src/app/api/strategy/[id]/plan/route.ts`
- `POST|GET /api/strategy/[id]/share` — `apps/web/src/app/api/strategy/[id]/share/route.ts`

Request/response schemas and error shapes in the linked source are authoritative. [API.md](../API.md) describes shared auth and intentional security changes.

7. **Database models:** `MarketingStrategy`, `ContentCalendar`, `ContentAsset`, `ContentBatch`, `Campaign`, `CustomerPersona`, `Evidence`, `FunnelFact`, `PlanAssumption`, `MarketingHealthSnapshot`. See packages/db/prisma/schema.prisma; schema changes require shared coordination.
8. **Domain dependencies:** `packages/domain/src/strategy`, `packages/domain/src/content-calendar`, `packages/domain/src/revenue-intel`, `packages/domain/src/ads`. Keep evidence and historical compatibility even where management UI is excluded.
9. **AI/integrations:** Strategy and calendar prompts remain in domain; routes use shared AI gateway. Keep Ads/CRM evidence collectors.
10. **Workers/queues:** apps/worker/src/analytics/analyst-worker.ts; apps/worker/src/analytics/plan-jobs.ts. Exact constant values and source locations are in [SOURCE-INVENTORY.json](../SOURCE-INVENTORY.json).
11. **Existing tests:** `packages/domain/src/ads/analytics.test.ts`, `packages/domain/src/ads/anomalies.test.ts`, `packages/domain/src/ads/attribution.test.ts`, `packages/domain/src/ads/creative-analytics.test.ts`, `packages/domain/src/ads/experiment.test.ts`, `packages/domain/src/ads/fatigue.test.ts`, `packages/domain/src/ads/hooks.test.ts`, `packages/domain/src/ads/memory.test.ts`, `packages/domain/src/content-calendar/engine.test.ts`, `packages/domain/src/content-calendar/types.test.ts`, `packages/domain/src/revenue-intel/revenue-intel.test.ts` Shared regression files: packages/domain/src/server/security.test.ts, packages/db/src/publishing-approval.test.ts, apps/web/src/server/security/regressions.test.ts, anonymous.test.ts in that same directory and apps/web/src/server/http/body.test.ts.
12. **Missing tests:** authenticated two-tenant browser flow, Redis processor integration where applicable, provider fixture contract coverage and controlled failure/recovery tests. Live integration verification is separate from unit success.
13. **Known bugs/limitations:** Persona/campaign selection and public share-view interfaces are incomplete; a share-token endpoint alone is not a public view. There is no separate scheduler page; existing content controls schedule reviewed content.
14. **Missing functionality:** covered by the limitations above; do not present incomplete interfaces as working. Review [KNOWN-ISSUES.md](../KNOWN-ISSUES.md) before adding shared dependencies.
15. **Prioritized owner tasks:**

- P1: supply missing persona/campaign API contracts used by existing forms
- P1: prove approved-strategy prerequisite and calendar-content linkage
- P2: complete share-view authorization and calendar review UI without fabricating success

16. **Acceptance criteria:** Approved strategy supports content generation; invalid or foreign references fail; scheduling requires explicit human destination approval; existing response shapes remain compatible. Run typecheck, lint, tests, boundaries and routes; add targeted regressions for changed behavior. No paid services or real publishing in default tests.
17. **Feature dependencies:** Onboarding/Business Brain, approvals, publishing and AI usage policies.
18. **Shared files requiring coordination:** packages/db/prisma/schema.prisma, packages/domain/src/index.ts, packages/domain/src/client.ts, packages/domain/src/server/index.ts, packages/ai/src/index.ts, apps/web/src/server, apps/web/src/shared/config/features.ts, worker bootstrap, root manifests/lockfile and .env.example. Publishing claims and queue payloads require joint review.
19. **Recommended branch:** feature/strategy-calendar.
