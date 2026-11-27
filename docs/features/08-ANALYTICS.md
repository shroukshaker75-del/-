# Reports and analytics

1. **Purpose:** Collect organic publishing metrics and produce evidence-backed reports and learning.
2. **Status:** PARTIAL (workers/domain); MISSING (primary interface). Static implementation is separate from live integration verification.
3. **Exact source areas:** `apps/worker/src/analytics`, `packages/domain/src/analytics`, `packages/domain/src/revenue-intel`. A planned area without code is not an empty placeholder directory.
4. **Frontend pages/components:** Primary interface is missing. Next route wrappers remain in apps/web/src/app; see [API inventory](../API.md) and [move manifest](../FILE-MOVES.json).
5. **Backend services:** feature server/ modules in these areas when present; remaining HTTP/application operations are still in the route handlers listed below. Route decomposition is incremental, not claimed complete.
6. **API endpoints/contracts:**

- `GET /api/settings/export` — `apps/web/src/app/api/settings/export/route.ts`

Request/response schemas and error shapes in the linked source are authoritative. [API.md](../API.md) describes shared auth and intentional security changes.

7. **Database models:** `PostAnalytics`, `MarketingHealthSnapshot`, `MarketingLearning`, `CampaignLearning`, `FunnelFact`, `CustomerCohort`, `Revenue`, `ConversionEvent`. See packages/db/prisma/schema.prisma; schema changes require shared coordination.
8. **Domain dependencies:** `packages/domain/src/analytics`, `packages/domain/src/revenue-intel`. Keep evidence and historical compatibility even where management UI is excluded.
9. **AI/integrations:** Existing analyst and learning services consume AI gateway and retained revenue/Ads evidence.
10. **Workers/queues:** apps/worker/src/analytics/analytics-poll.ts; analyst-worker.ts; plan-jobs.ts. Exact constant values and source locations are in [SOURCE-INVENTORY.json](../SOURCE-INVENTORY.json).
11. **Existing tests:** `packages/domain/src/analytics/analytics.test.ts`, `packages/domain/src/revenue-intel/revenue-intel.test.ts` Shared regression files: packages/domain/src/server/security.test.ts, packages/db/src/publishing-approval.test.ts, apps/web/src/server/security/regressions.test.ts, anonymous.test.ts in that same directory and apps/web/src/server/http/body.test.ts.
12. **Missing tests:** authenticated two-tenant browser flow, Redis processor integration where applicable, provider fixture contract coverage and controlled failure/recovery tests. Live integration verification is separate from unit success.
13. **Known bugs/limitations:** No dedicated reports/analytics API or page. Polling and platform metric normalization need live-provider verification. Historical financial facts are evidence, not authorization to revive CRM/billing UI.
14. **Missing functionality:** covered by the limitations above; do not present incomplete interfaces as working. Review [KNOWN-ISSUES.md](../KNOWN-ISSUES.md) before adding shared dependencies.
15. **Prioritized owner tasks:**

- P1: authenticated tenant-scoped report-read API and explicit metric windows
- P1: initial report interface using existing normalized metrics
- P1: fake platform poll tests covering pagination, missing data and retry deduplication

16. **Acceptance criteria:** A report shows only its organization's dated metrics and exposes no credentials; missing metrics are distinct from zero; polling is repeatable without double counting; no Ads-management feature is introduced. Run typecheck, lint, tests, boundaries and routes; add targeted regressions for changed behavior. No paid services or real publishing in default tests.
17. **Feature dependencies:** Publishing identifiers/tokens, Business Brain and shared evidence contracts.
18. **Shared files requiring coordination:** packages/db/prisma/schema.prisma, packages/domain/src/index.ts, packages/domain/src/client.ts, packages/domain/src/server/index.ts, packages/ai/src/index.ts, apps/web/src/server, apps/web/src/shared/config/features.ts, worker bootstrap, root manifests/lockfile and .env.example. Publishing claims and queue payloads require joint review.
19. **Recommended branch:** feature/analytics.
