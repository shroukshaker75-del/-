# Social media publishing

1. **Purpose:** Publish reviewed content only to YouTube, Facebook, Instagram and LinkedIn through existing adapters.
2. **Status:** PARTIAL. Static implementation is separate from live integration verification.
3. **Exact source areas:** `apps/web/src/features/publishing`, `apps/web/src/features/approvals`, `apps/worker/src/publishing`, `packages/domain/src/publishing`, `packages/domain/src/approvals`, `packages/domain/src/server`, `packages/db/src/publishing-approval.ts`. A planned area without code is not an empty placeholder directory.
4. **Frontend pages/components:** `apps/web/src/features/publishing`, `apps/web/src/features/approvals` Next route wrappers remain in apps/web/src/app; see [API inventory](../API.md) and [move manifest](../FILE-MOVES.json).
5. **Backend services:** feature server/ modules in these areas when present; remaining HTTP/application operations are still in the route handlers listed below. Route decomposition is incremental, not claimed complete.
6. **API endpoints/contracts:**

- `GET|POST /api/approvals` — `apps/web/src/app/api/approvals/route.ts`
- `GET|PATCH|DELETE /api/approvals/[id]` — `apps/web/src/app/api/approvals/[id]/route.ts`
- `GET|POST /api/comments` — `apps/web/src/app/api/comments/route.ts`
- `DELETE /api/comments/[id]` — `apps/web/src/app/api/comments/[id]/route.ts`
- `POST /api/content/[id]/approve` — `apps/web/src/app/api/content/[id]/approve/route.ts`
- `POST /api/content/[id]/publish-targets` — `apps/web/src/app/api/content/[id]/publish-targets/route.ts`
- `POST /api/content/[id]/schedule` — `apps/web/src/app/api/content/[id]/schedule/route.ts`
- `POST /api/media/video/ai-shorts/[id]/dispatch` — `apps/web/src/app/api/media/video/ai-shorts/[id]/dispatch/route.ts`
- `POST /api/media/video/[id]/dispatch` — `apps/web/src/app/api/media/video/[id]/dispatch/route.ts`

Request/response schemas and error shapes in the linked source are authoritative. [API.md](../API.md) describes shared auth and intentional security changes.

7. **Database models:** `SocialAccount`, `PendingSocialConnection`, `SocialWarmupTask`, `PublishTarget`, `ApprovalRequest`, `Comment`, `ContentAsset`, `MediaAsset`. See packages/db/prisma/schema.prisma; schema changes require shared coordination.
8. **Domain dependencies:** `packages/domain/src/publishing`, `packages/domain/src/approvals`, `packages/domain/src/server`, `packages/db/src/publishing-approval.ts`. Keep evidence and historical compatibility even where management UI is excluded.
9. **AI/integrations:** Generated content is upstream; publishing adapters do not manufacture approval.
10. **Workers/queues:** apps/worker/src/publishing-worker.ts; apps/worker/src/publishing/token-guard.ts; registry.ts under publishing/platforms. Exact constant values and source locations are in [SOURCE-INVENTORY.json](../SOURCE-INVENTORY.json).
11. **Existing tests:** `apps/worker/src/publishing/outcome.test.ts`, `apps/worker/src/publishing/platforms/linkedin.test.ts`, `apps/worker/src/publishing/platforms/meta.test.ts`, `apps/worker/src/publishing/platforms/tiktok.test.ts`, `apps/worker/src/publishing/recovery.test.ts`, `apps/worker/src/publishing/shared.test.ts`, `apps/worker/src/publishing/target-validation.test.ts`, `apps/worker/src/publishing/token-refresh.test.ts`, `packages/db/src/publishing-approval.test.ts`, `packages/domain/src/approvals/approvals.test.ts`, `packages/domain/src/approvals/collaboration.test.ts`, `packages/domain/src/publishing/catalog.test.ts`, `packages/domain/src/publishing/dispatch.test.ts`, `packages/domain/src/publishing/heal.test.ts`, `packages/domain/src/publishing/review.test.ts`, `packages/domain/src/publishing/types.test.ts`, `packages/domain/src/server/security.test.ts` Shared regression files: packages/domain/src/server/security.test.ts, packages/db/src/publishing-approval.test.ts, apps/web/src/server/security/regressions.test.ts, anonymous.test.ts in that same directory and apps/web/src/server/http/body.test.ts.
12. **Missing tests:** authenticated two-tenant browser flow, Redis processor integration where applicable, provider fixture contract coverage and controlled failure/recovery tests. Live integration verification is separate from unit success.
13. **Known bugs/limitations:** OAuth connection/callback and social-account management interfaces are missing from this export; supported adapters and token refresh alone do not make the feature complete. Scheduler/published/failed pages are absent. Instagram remote-media access needs a secure approved delivery mechanism.
14. **Missing functionality:** covered by the limitations above; do not present incomplete interfaces as working. Review [KNOWN-ISSUES.md](../KNOWN-ISSUES.md) before adding shared dependencies.
15. **Prioritized owner tasks:**

- P0: complete authenticated OAuth state/callback/account contracts without exposing tokens
- P1: build review/account/published interfaces around existing API contracts
- P1: Redis/fake-adapter integration tests for retries, recovery and partial provider outcomes
- P1: decide provider-accessible reviewed media transport with storage/security owners

16. **Acceptance criteria:** No adapter call occurs without a signed human claim for exact content/media/destinations; forged identities, stale claims, rejection and revoked membership fail; repeated jobs obey provider idempotency limits; tokens never appear in client responses. Run typecheck, lint, tests, boundaries and routes; add targeted regressions for changed behavior. No paid services or real publishing in default tests.
17. **Feature dependencies:** Auth/tenancy, approved content, shared volume, environment keys and analytics reconciliation.
18. **Shared files requiring coordination:** packages/db/prisma/schema.prisma, packages/domain/src/index.ts, packages/domain/src/client.ts, packages/domain/src/server/index.ts, packages/ai/src/index.ts, apps/web/src/server, apps/web/src/shared/config/features.ts, worker bootstrap, root manifests/lockfile and .env.example. Publishing claims and queue payloads require joint review.
19. **Recommended branch:** feature/publishing.
