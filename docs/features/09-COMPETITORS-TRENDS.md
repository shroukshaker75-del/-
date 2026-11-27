# Competitor intelligence and trend analysis

1. **Purpose:** Maintain competitor snapshots and trend signals that support strategy and content decisions.
2. **Status:** PARTIAL. Static implementation is separate from live integration verification.
3. **Exact source areas:** `apps/worker/src/intelligence`, `apps/web/src/features/business-brain/components/competitors`, `packages/domain/src/competitor-intel`, `packages/domain/src/trends`. A planned area without code is not an empty placeholder directory.
4. **Frontend pages/components:** `apps/web/src/features/business-brain/components/competitors` Next route wrappers remain in apps/web/src/app; see [API inventory](../API.md) and [move manifest](../FILE-MOVES.json).
5. **Backend services:** feature server/ modules in these areas when present; remaining HTTP/application operations are still in the route handlers listed below. Route decomposition is incremental, not claimed complete.
6. **API endpoints/contracts:**

- `GET /api/business-brain/autofill-context` — `apps/web/src/app/api/business-brain/autofill-context/route.ts`

Request/response schemas and error shapes in the linked source are authoritative. [API.md](../API.md) describes shared auth and intentional security changes.

7. **Database models:** `Competitor`, `CompetitorSnapshot`, `Trend`, `MarketReport`, `Recommendation`, `Evidence`. See packages/db/prisma/schema.prisma; schema changes require shared coordination.
8. **Domain dependencies:** `packages/domain/src/competitor-intel`, `packages/domain/src/trends`. Keep evidence and historical compatibility even where management UI is excluded.
9. **AI/integrations:** Competitor/trend scanners use existing gateway and public-web extraction paths.
10. **Workers/queues:** apps/worker/src/intelligence/competitors/intel-scan.ts; apps/worker/src/intelligence/trends/trend-scan.ts; research-worker.ts. Exact constant values and source locations are in [SOURCE-INVENTORY.json](../SOURCE-INVENTORY.json).
11. **Existing tests:** `packages/domain/src/competitor-intel/competitor-intel.test.ts`, `packages/domain/src/trends/trends.test.ts` Shared regression files: packages/domain/src/server/security.test.ts, packages/db/src/publishing-approval.test.ts, apps/web/src/server/security/regressions.test.ts, anonymous.test.ts in that same directory and apps/web/src/server/http/body.test.ts.
12. **Missing tests:** authenticated two-tenant browser flow, Redis processor integration where applicable, provider fixture contract coverage and controlled failure/recovery tests. Live integration verification is separate from unit success.
13. **Known bugs/limitations:** Competitor management and intelligence/trend APIs/pages are missing. getTrendingTopics is still an unimplemented source hook; generated text is not proof of observed external trends.
14. **Missing functionality:** covered by the limitations above; do not present incomplete interfaces as working. Review [KNOWN-ISSUES.md](../KNOWN-ISSUES.md) before adding shared dependencies.
15. **Prioritized owner tasks:**

- P1: define real competitor CRUD and trend-read contracts with tenant validation
- P1: select/configure existing supported evidence sources and implement the missing trend-source hook
- P1: build fixture-only scanner tests for provenance, deduplication and private-network rejection

16. **Acceptance criteria:** All reported signals have source, timestamp and organization; no invented telemetry; scans reject private destinations, have bounded fetches, and preserve evidence relationships consumed by strategy. Run typecheck, lint, tests, boundaries and routes; add targeted regressions for changed behavior. No paid services or real publishing in default tests.
17. **Feature dependencies:** Business Brain, safe web fetching, shared provider usage and analytics/strategy evidence contracts.
18. **Shared files requiring coordination:** packages/db/prisma/schema.prisma, packages/domain/src/index.ts, packages/domain/src/client.ts, packages/domain/src/server/index.ts, packages/ai/src/index.ts, apps/web/src/server, apps/web/src/shared/config/features.ts, worker bootstrap, root manifests/lockfile and .env.example. Publishing claims and queue payloads require joint review.
19. **Recommended branch:** feature/intelligence.
