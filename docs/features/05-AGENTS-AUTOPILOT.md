# Autopilot and AI agents

1. **Purpose:** Generate recommendations and drafts while reserving final publishing approval for authenticated humans.
2. **Status:** PARTIAL. Static implementation is separate from live integration verification.
3. **Exact source areas:** `apps/web/src/features/agents`, `packages/domain/src/learning`, `packages/domain/src/capabilities`. A planned area without code is not an empty placeholder directory.
4. **Frontend pages/components:** `apps/web/src/features/agents` Next route wrappers remain in apps/web/src/app; see [API inventory](../API.md) and [move manifest](../FILE-MOVES.json).
5. **Backend services:** feature server/ modules in these areas when present; remaining HTTP/application operations are still in the route handlers listed below. Route decomposition is incremental, not claimed complete.
6. **API endpoints/contracts:**

- `GET|PATCH /api/autopilot` — `apps/web/src/app/api/autopilot/route.ts`
- `GET|POST /api/recommendations` — `apps/web/src/app/api/recommendations/route.ts`
- `POST /api/recommendations/[id]/approve` — `apps/web/src/app/api/recommendations/[id]/approve/route.ts`
- `PATCH|DELETE /api/recommendations/[id]` — `apps/web/src/app/api/recommendations/[id]/route.ts`
- `GET|POST /api/rules` — `apps/web/src/app/api/rules/route.ts`
- `PATCH|DELETE /api/rules/[id]` — `apps/web/src/app/api/rules/[id]/route.ts`

Request/response schemas and error shapes in the linked source are authoritative. [API.md](../API.md) describes shared auth and intentional security changes.

7. **Database models:** `AutopilotConfig`, `MarketingRule`, `Recommendation`, `MarketingLearning`, `MarketingMemory`, `AgentCalibration`, `Alert`, `ActivityLog`. See packages/db/prisma/schema.prisma; schema changes require shared coordination.
8. **Domain dependencies:** `packages/domain/src/learning`, `packages/domain/src/capabilities`. Keep evidence and historical compatibility even where management UI is excluded.
9. **AI/integrations:** Shared gateway plus retained domain learning and recommendation engines.
10. **Workers/queues:** apps/worker/src/schedulers/autopilot.ts; apps/worker/src/analytics/analyst-worker.ts. Exact constant values and source locations are in [SOURCE-INVENTORY.json](../SOURCE-INVENTORY.json).
11. **Existing tests:** `packages/domain/src/capabilities/registry.test.ts`, `packages/domain/src/learning/autopilot.test.ts`, `packages/domain/src/learning/experimentation.test.ts`, `packages/domain/src/learning/learning.test.ts`, `packages/domain/src/learning/memory.test.ts`, `packages/domain/src/learning/recommendations.test.ts`, `packages/domain/src/learning/rules.test.ts`, `packages/domain/src/learning/strategy.test.ts` Shared regression files: packages/domain/src/server/security.test.ts, packages/db/src/publishing-approval.test.ts, apps/web/src/server/security/regressions.test.ts, anonymous.test.ts in that same directory and apps/web/src/server/http/body.test.ts.
12. **Missing tests:** authenticated two-tenant browser flow, Redis processor integration where applicable, provider fixture contract coverage and controlled failure/recovery tests. Live integration verification is separate from unit success.
13. **Known bugs/limitations:** Agent activity, connection management and usage interfaces still rely on missing APIs. Recurring generation now deliberately stops at drafts; automatic self-approval was removed.
14. **Missing functionality:** covered by the limitations above; do not present incomplete interfaces as working. Review [KNOWN-ISSUES.md](../KNOWN-ISSUES.md) before adding shared dependencies.
15. **Prioritized owner tasks:**

- P1: complete real activity/usage contracts and remove remaining inappropriate social-account gates
- P1: human-review handoff from each draft-producing agent
- P2: test scheduler locking and retry/recovery with Redis

16. **Acceptance criteria:** Agents generate drafts but cannot mint approval claims, invoke human-only scheduling, or reach a fake publishing adapter without recorded authorization; users can inspect actual run failures. Run typecheck, lint, tests, boundaries and routes; add targeted regressions for changed behavior. No paid services or real publishing in default tests.
17. **Feature dependencies:** Business Brain, strategy/content, workflow owner and publishing/security policies.
18. **Shared files requiring coordination:** packages/db/prisma/schema.prisma, packages/domain/src/index.ts, packages/domain/src/client.ts, packages/domain/src/server/index.ts, packages/ai/src/index.ts, apps/web/src/server, apps/web/src/shared/config/features.ts, worker bootstrap, root manifests/lockfile and .env.example. Publishing claims and queue payloads require joint review.
19. **Recommended branch:** feature/agents-autopilot.
