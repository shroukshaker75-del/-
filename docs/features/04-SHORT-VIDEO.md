# Short video generation

1. **Purpose:** Generate and edit short media through existing AI, Remotion, FFmpeg, source-video and repurpose pipelines.
2. **Status:** PARTIAL. Static implementation is separate from live integration verification.
3. **Exact source areas:** `apps/web/src/features/short-video`, `apps/web/remotion`, `packages/domain/src/video`, `packages/domain/src/repurpose`, `packages/domain/src/media`, `packages/domain/src/publishing`. A planned area without code is not an empty placeholder directory.
4. **Frontend pages/components:** `apps/web/src/features/short-video`, `apps/web/remotion` Next route wrappers remain in apps/web/src/app; see [API inventory](../API.md) and [move manifest](../FILE-MOVES.json).
5. **Backend services:** feature server/ modules in these areas when present; remaining HTTP/application operations are still in the route handlers listed below. Route decomposition is incremental, not claimed complete.
6. **API endpoints/contracts:**

- `POST /api/media/video/agnes` — `apps/web/src/app/api/media/video/agnes/route.ts`
- `POST|GET /api/media/video/ai-shorts` — `apps/web/src/app/api/media/video/ai-shorts/route.ts`
- `POST /api/media/video/ai-shorts/[id]/dispatch` — `apps/web/src/app/api/media/video/ai-shorts/[id]/dispatch/route.ts`
- `GET /api/media/video/ai-shorts/[id]/download` — `apps/web/src/app/api/media/video/ai-shorts/[id]/download/route.ts`
- `POST /api/media/video/ai-shorts/[id]/edit` — `apps/web/src/app/api/media/video/ai-shorts/[id]/edit/route.ts`
- `POST /api/media/video/ai-shorts/[id]/insert` — `apps/web/src/app/api/media/video/ai-shorts/[id]/insert/route.ts`
- `POST /api/media/video/clips/[id]/caption` — `apps/web/src/app/api/media/video/clips/[id]/caption/route.ts`
- `POST /api/media/video/clips/[id]/restyle` — `apps/web/src/app/api/media/video/clips/[id]/restyle/route.ts`
- `POST /api/media/video/edit/analyze` — `apps/web/src/app/api/media/video/edit/analyze/route.ts`
- `POST /api/media/video/edit/music` — `apps/web/src/app/api/media/video/edit/music/route.ts`
- `POST /api/media/video/edit/music/search` — `apps/web/src/app/api/media/video/edit/music/search/route.ts`
- `GET /api/media/video/edit/preview` — `apps/web/src/app/api/media/video/edit/preview/route.ts`
- `POST /api/media/video/edit/run` — `apps/web/src/app/api/media/video/edit/run/route.ts`
- `POST /api/media/video/edit/search-broll` — `apps/web/src/app/api/media/video/edit/search-broll/route.ts`
- `GET /api/media/video/edit/versions` — `apps/web/src/app/api/media/video/edit/versions/route.ts`
- `POST|GET /api/media/video/pipeline` — `apps/web/src/app/api/media/video/pipeline/route.ts`
- `GET /api/media/video/pipeline/[id]` — `apps/web/src/app/api/media/video/pipeline/[id]/route.ts`
- `GET /api/media/video/reels` — `apps/web/src/app/api/media/video/reels/route.ts`
- `POST|GET /api/media/video/repurpose` — `apps/web/src/app/api/media/video/repurpose/route.ts`
- `GET /api/media/video/repurpose/[id]` — `apps/web/src/app/api/media/video/repurpose/[id]/route.ts`
- `POST|GET /api/media/video` — `apps/web/src/app/api/media/video/route.ts`
- `POST|GET /api/media/video/source` — `apps/web/src/app/api/media/video/source/route.ts`
- `GET /api/media/video/source/[id]` — `apps/web/src/app/api/media/video/source/[id]/route.ts`
- `POST|GET /api/media/video/youtube` — `apps/web/src/app/api/media/video/youtube/route.ts`
- `POST /api/media/video/[id]/dispatch` — `apps/web/src/app/api/media/video/[id]/dispatch/route.ts`
- `GET|DELETE /api/media/video/[id]` — `apps/web/src/app/api/media/video/[id]/route.ts`

Request/response schemas and error shapes in the linked source are authoritative. [API.md](../API.md) describes shared auth and intentional security changes.

7. **Database models:** `VideoProject`, `VideoVariant`, `SourceVideo`, `VideoClip`, `RepurposeProject`, `MediaAsset`. See packages/db/prisma/schema.prisma; schema changes require shared coordination.
8. **Domain dependencies:** `packages/domain/src/video`, `packages/domain/src/repurpose`, `packages/domain/src/media`, `packages/domain/src/publishing`. Keep evidence and historical compatibility even where management UI is excluded.
9. **AI/integrations:** Agnes/video provider, Gemini TTS, existing transcription, Pexels/B-roll and music integrations; no paid calls executed.
10. **Workers/queues:** apps/worker/src/media (media-worker.ts, video-pipeline-worker.ts, source-video-worker.ts, repurpose-worker.ts). Exact constant values and source locations are in [SOURCE-INVENTORY.json](../SOURCE-INVENTORY.json).
11. **Existing tests:** `packages/domain/src/media/catalog.test.ts`, `packages/domain/src/media/prompt.test.ts`, `packages/domain/src/media/storage.test.ts`, `packages/domain/src/media/types.test.ts`, `packages/domain/src/publishing/catalog.test.ts`, `packages/domain/src/publishing/dispatch.test.ts`, `packages/domain/src/publishing/heal.test.ts`, `packages/domain/src/publishing/review.test.ts`, `packages/domain/src/publishing/types.test.ts`, `packages/domain/src/repurpose/types.test.ts`, `packages/domain/src/video/ffmpeg.test.ts`, `packages/domain/src/video/pipeline-engine.test.ts`, `packages/domain/src/video/pipeline-types.test.ts`, `packages/domain/src/video/prompt.test.ts`, `packages/domain/src/video/reels-engine.test.ts`, `packages/domain/src/video/reels-types.test.ts` Shared regression files: packages/domain/src/server/security.test.ts, packages/db/src/publishing-approval.test.ts, apps/web/src/server/security/regressions.test.ts, anonymous.test.ts in that same directory and apps/web/src/server/http/body.test.ts.
12. **Missing tests:** authenticated two-tenant browser flow, Redis processor integration where applicable, provider fixture contract coverage and controlled failure/recovery tests. Live integration verification is separate from unit success.
13. **Known bugs/limitations:** FFmpeg/ffprobe/yt-dlp and browser/render bundles need installation/validation. Real rendering and authenticated downloads are unverified. Public provider media retrieval conflicts with private authenticated media URLs unless an approved transport is supplied.
14. **Missing functionality:** covered by the limitations above; do not present incomplete interfaces as working. Review [KNOWN-ISSUES.md](../KNOWN-ISSUES.md) before adding shared dependencies.
15. **Prioritized owner tasks:**

- P1: document and validate exact media binary and browser prerequisites in deployment
- P1: fixture-driven render/edit/repurpose E2E without paid services
- P1: verify immutable reviewed media and approved dispatch for both dispatch routes

16. **Acceptance criteria:** A deterministic local fixture completes render/edit/download; both dispatch routes require a recorded human claim; edits invalidate the previous claim; retries preserve queue payloads. Run typecheck, lint, tests, boundaries and routes; add targeted regressions for changed behavior. No paid services or real publishing in default tests.
17. **Feature dependencies:** Image assets, credits, shared storage, queues and publishing owner.
18. **Shared files requiring coordination:** packages/db/prisma/schema.prisma, packages/domain/src/index.ts, packages/domain/src/client.ts, packages/domain/src/server/index.ts, packages/ai/src/index.ts, apps/web/src/server, apps/web/src/shared/config/features.ts, worker bootstrap, root manifests/lockfile and .env.example. Publishing claims and queue payloads require joint review.
19. **Recommended branch:** feature/short-video.
