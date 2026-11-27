# AI image generation

1. **Purpose:** Generate, upload, tag and reuse brand-aware creative assets.
2. **Status:** IMPLEMENTED (source); UNVERIFIED (live providers). Static implementation is separate from live integration verification.
3. **Exact source areas:** `apps/web/src/features/image-generation`, `packages/domain/src/media`, `packages/ai/src/gateways`. A planned area without code is not an empty placeholder directory.
4. **Frontend pages/components:** `apps/web/src/features/image-generation` Next route wrappers remain in apps/web/src/app; see [API inventory](../API.md) and [move manifest](../FILE-MOVES.json).
5. **Backend services:** feature server/ modules in these areas when present; remaining HTTP/application operations are still in the route handlers listed below. Route decomposition is incremental, not claimed complete.
6. **API endpoints/contracts:**

- `GET /api/creative-library` — `apps/web/src/app/api/creative-library/route.ts`
- `POST /api/creative-library/tag-batch` — `apps/web/src/app/api/creative-library/tag-batch/route.ts`
- `POST /api/creative-library/upload` — `apps/web/src/app/api/creative-library/upload/route.ts`
- `POST /api/creative-library/[id]/tag` — `apps/web/src/app/api/creative-library/[id]/tag/route.ts`
- `GET /api/media/file/[id]` — `apps/web/src/app/api/media/file/[id]/route.ts`
- `POST|GET /api/media/image` — `apps/web/src/app/api/media/image/route.ts`
- `POST|GET /api/media/upload` — `apps/web/src/app/api/media/upload/route.ts`
- `DELETE /api/media/upload/[id]` — `apps/web/src/app/api/media/upload/[id]/route.ts`

Request/response schemas and error shapes in the linked source are authoritative. [API.md](../API.md) describes shared auth and intentional security changes.

7. **Database models:** `MediaAsset`, `ProductImage`, `AiUsage`, `AiCreditWallet`, `AiCreditLedger`. See packages/db/prisma/schema.prisma; schema changes require shared coordination.
8. **Domain dependencies:** `packages/domain/src/media`, `packages/ai/src/gateways`. Keep evidence and historical compatibility even where management UI is excluded.
9. **AI/integrations:** packages/ai/src/gateways/image-factory.ts, pollinations-image.ts and existing provider fallbacks.
10. **Workers/queues:** Images are primarily request-driven; shared media and storage dependencies apply.. Exact constant values and source locations are in [SOURCE-INVENTORY.json](../SOURCE-INVENTORY.json).
11. **Existing tests:** `packages/ai/src/gateways/image-factory.test.ts`, `packages/ai/src/gateways/jev.test.ts`, `packages/ai/src/gateways/meter.test.ts`, `packages/ai/src/gateways/models.test.ts`, `packages/ai/src/gateways/pollinations-image.test.ts`, `packages/ai/src/gateways/zod-json-schema.test.ts`, `packages/domain/src/media/catalog.test.ts`, `packages/domain/src/media/prompt.test.ts`, `packages/domain/src/media/storage.test.ts`, `packages/domain/src/media/types.test.ts` Shared regression files: packages/domain/src/server/security.test.ts, packages/db/src/publishing-approval.test.ts, apps/web/src/server/security/regressions.test.ts, anonymous.test.ts in that same directory and apps/web/src/server/http/body.test.ts.
12. **Missing tests:** authenticated two-tenant browser flow, Redis processor integration where applicable, provider fixture contract coverage and controlled failure/recovery tests. Live integration verification is separate from unit success.
13. **Known bugs/limitations:** Live provider generation, reference-image authorization across all fallbacks and shared-volume deployment remain unverified. No new image provider was added.
14. **Missing functionality:** covered by the limitations above; do not present incomplete interfaces as working. Review [KNOWN-ISSUES.md](../KNOWN-ISSUES.md) before adding shared dependencies.
15. **Prioritized owner tasks:**

- P1: controlled provider contract tests for image bytes and failure refunds
- P1: authenticated two-tenant upload/download E2E
- P2: verify library tag/filter behavior against real fixtures

16. **Acceptance criteria:** An authenticated organization generates or uploads an image, sees its own library, is charged once, receives one refund on failure, and cannot retrieve another tenant's file. Run typecheck, lint, tests, boundaries and routes; add targeted regressions for changed behavior. No paid services or real publishing in default tests.
17. **Feature dependencies:** Business Brain brand context, shared media storage and AI credits.
18. **Shared files requiring coordination:** packages/db/prisma/schema.prisma, packages/domain/src/index.ts, packages/domain/src/client.ts, packages/domain/src/server/index.ts, packages/ai/src/index.ts, apps/web/src/server, apps/web/src/shared/config/features.ts, worker bootstrap, root manifests/lockfile and .env.example. Publishing claims and queue payloads require joint review.
19. **Recommended branch:** feature/image-generation.
