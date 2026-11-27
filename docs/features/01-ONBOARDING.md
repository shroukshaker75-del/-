# Business interview and onboarding

1. **Purpose:** Capture real business context and initialize the organization Business Brain.
2. **Status:** PARTIAL. Static implementation is separate from live integration verification.
3. **Exact source areas:** `apps/web/src/features/onboarding`, `apps/web/src/features/business-brain`, `packages/domain/src/interview`, `packages/domain/src/business-brain`, `packages/domain/src/schemas`, `packages/domain/src/scraper`. A planned area without code is not an empty placeholder directory.
4. **Frontend pages/components:** `apps/web/src/features/onboarding`, `apps/web/src/features/business-brain` Next route wrappers remain in apps/web/src/app; see [API inventory](../API.md) and [move manifest](../FILE-MOVES.json).
5. **Backend services:** feature server/ modules in these areas when present; remaining HTTP/application operations are still in the route handlers listed below. Route decomposition is incremental, not claimed complete.
6. **API endpoints/contracts:**

- `GET /api/business-brain/autofill-context` — `apps/web/src/app/api/business-brain/autofill-context/route.ts`
- `GET|PATCH /api/business-brain/modes` — `apps/web/src/app/api/business-brain/modes/route.ts`
- `POST /api/business-brain/products/import` — `apps/web/src/app/api/business-brain/products/import/route.ts`
- `GET|POST /api/business-brain/products` — `apps/web/src/app/api/business-brain/products/route.ts`
- `GET|PATCH|DELETE /api/business-brain/products/[id]` — `apps/web/src/app/api/business-brain/products/[id]/route.ts`
- `GET|POST /api/business-brain/services` — `apps/web/src/app/api/business-brain/services/route.ts`
- `GET|PATCH|DELETE /api/business-brain/services/[id]` — `apps/web/src/app/api/business-brain/services/[id]/route.ts`
- `POST /api/interview` — `apps/web/src/app/api/interview/route.ts`

Request/response schemas and error shapes in the linked source are authoritative. [API.md](../API.md) describes shared auth and intentional security changes.

7. **Database models:** `OnboardingSession`, `BusinessBrain`, `BusinessBrainCompleteness`, `Product`, `ProductImage`, `Service`, `Audience`, `Brand`, `Competitor`, `MarketingHistory`. See packages/db/prisma/schema.prisma; schema changes require shared coordination.
8. **Domain dependencies:** `packages/domain/src/interview`, `packages/domain/src/business-brain`, `packages/domain/src/schemas`, `packages/domain/src/scraper`. Keep evidence and historical compatibility even where management UI is excluded.
9. **AI/integrations:** Interview LLM and autofill use the shared gateway; website extraction uses guarded HTTP/Playwright.
10. **Workers/queues:** apps/worker/src/intelligence/scanner-worker.ts; apps/worker/src/intelligence/research-worker.ts. Exact constant values and source locations are in [SOURCE-INVENTORY.json](../SOURCE-INVENTORY.json).
11. **Existing tests:** `packages/domain/src/schemas/autofill-context.test.ts`, `packages/domain/src/schemas/autofill-prompt.test.ts`, `packages/domain/src/schemas/autofill.test.ts`, `packages/domain/src/schemas/service.test.ts` Shared regression files: packages/domain/src/server/security.test.ts, packages/db/src/publishing-approval.test.ts, apps/web/src/server/security/regressions.test.ts, anonymous.test.ts in that same directory and apps/web/src/server/http/body.test.ts.
12. **Missing tests:** authenticated two-tenant browser flow, Redis processor integration where applicable, provider fixture contract coverage and controlled failure/recovery tests. Live integration verification is separate from unit success.
13. **Known bugs/limitations:** Several profile, audience, brand, competitor and marketing-history form APIs are absent. The legacy onboarding wizard is incomplete; signup now enters /interview.
14. **Missing functionality:** covered by the limitations above; do not present incomplete interfaces as working. Review [KNOWN-ISSUES.md](../KNOWN-ISSUES.md) before adding shared dependencies.
15. **Prioritized owner tasks:**

- P1: finish missing Business Brain form APIs with tenant-scoped Zod schemas
- P1: verify interview persistence and resumability with authenticated sessions
- P2: reconcile the legacy wizard and interview against one completion contract

16. **Acceptance criteria:** A new member can complete and resume an interview, save each exposed profile form, and cannot read or attach another organization's entities. Run typecheck, lint, tests, boundaries and routes; add targeted regressions for changed behavior. No paid services or real publishing in default tests.
17. **Feature dependencies:** Auth/workspace, provider configuration and schema ownership.
18. **Shared files requiring coordination:** packages/db/prisma/schema.prisma, packages/domain/src/index.ts, packages/domain/src/client.ts, packages/domain/src/server/index.ts, packages/ai/src/index.ts, apps/web/src/server, apps/web/src/shared/config/features.ts, worker bootstrap, root manifests/lockfile and .env.example. Publishing claims and queue payloads require joint review.
19. **Recommended branch:** feature/onboarding.
