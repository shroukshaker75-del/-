# HTTP inventory and contracts

105 route files exist. This table is generated from current source. Exact Zod inputs, responses and error envelopes remain in each listed handler; this is not a claim that all planned APIs exist. [SOURCE-INVENTORY.json](SOURCE-INVENTORY.json) additionally lists 729 direct Prisma call sites (model/operation/file/line), 100 models, environment names and queue constants. Indirect/dynamic/raw SQL calls require source review beyond that static inventory.

Browser identity comes from NextAuth. Organization headers/body/cookie are selection hints, never proof of membership. Worker calls require a separate >=32-character shared secret and an allowlisted generation path. No machine approval/scheduling/dispatch. User, media and approval mutations validate ownership; the active organization switch is server-validated and HttpOnly.

Intentional changes: schedule and both dispatch endpoints require authenticated human identity plus x-human-publishing-approval: true; status APPROVED alone does not authorize adapters. Existing error shapes otherwise remain where practical. Anonymous media returns 401, forged workers return 401, foreign selection fails closed, CSRF origin mismatch returns 403, declared oversized bodies return 413. Streamed oversized/invalid bodies may map to the handler's existing 400. JSON is bounded to 1 MiB and multipart to 100 MiB with a 30-second read deadline. Generated media serving now requires a session; provider-accessible delivery must be designed before live Instagram certification.

New shared endpoints: GET /api/account returns real authenticated account/workspace state; POST /api/account/switch validates membership and persists the selected organization; GET /api/settings/usage reports existing entitlements and credits. No fake checkout or synthetic connected accounts.

Public auth registration/recovery endpoints remain rate-limited. /api/infra/health exposes boolean readiness only, not infrastructure hostnames or secrets. Login OAuth routes under /api/auth are distinct from missing social publishing callbacks. Broad error sanitization is still a hardening task; see KNOWN-ISSUES.

| Methods | URL | Handler |
|---|---|---|
| GET | /api/account | [source](../apps/web/src/app/api/account/route.ts) |
| POST | /api/account/switch | [source](../apps/web/src/app/api/account/switch/route.ts) |
| GET, POST | /api/approvals | [source](../apps/web/src/app/api/approvals/route.ts) |
| GET, PATCH, DELETE | /api/approvals/[id] | [source](../apps/web/src/app/api/approvals/[id]/route.ts) |
| GET, POST | /api/auth/[...nextauth] | [source](../apps/web/src/app/api/auth/[...nextauth]/route.ts) |
| POST | /api/auth/forgot-password | [source](../apps/web/src/app/api/auth/forgot-password/route.ts) |
| GET | /api/auth/me | [source](../apps/web/src/app/api/auth/me/route.ts) |
| POST | /api/auth/register | [source](../apps/web/src/app/api/auth/register/route.ts) |
| POST | /api/auth/reset-password | [source](../apps/web/src/app/api/auth/reset-password/route.ts) |
| GET, POST | /api/automation-schedules | [source](../apps/web/src/app/api/automation-schedules/route.ts) |
| PATCH, DELETE | /api/automation-schedules/[id] | [source](../apps/web/src/app/api/automation-schedules/[id]/route.ts) |
| GET, POST | /api/automations | [source](../apps/web/src/app/api/automations/route.ts) |
| PATCH, DELETE | /api/automations/[id] | [source](../apps/web/src/app/api/automations/[id]/route.ts) |
| POST | /api/automations/[id]/run | [source](../apps/web/src/app/api/automations/[id]/run/route.ts) |
| POST | /api/automations/trigger | [source](../apps/web/src/app/api/automations/trigger/route.ts) |
| GET, POST | /api/automations/workflows | [source](../apps/web/src/app/api/automations/workflows/route.ts) |
| GET, PATCH | /api/autopilot | [source](../apps/web/src/app/api/autopilot/route.ts) |
| POST, GET | /api/branding/book | [source](../apps/web/src/app/api/branding/book/route.ts) |
| POST | /api/branding/book/[id]/approve | [source](../apps/web/src/app/api/branding/book/[id]/approve/route.ts) |
| POST, GET | /api/branding/names | [source](../apps/web/src/app/api/branding/names/route.ts) |
| POST | /api/branding/names/[id]/approve | [source](../apps/web/src/app/api/branding/names/[id]/approve/route.ts) |
| GET | /api/business-brain/autofill-context | [source](../apps/web/src/app/api/business-brain/autofill-context/route.ts) |
| GET, PATCH | /api/business-brain/modes | [source](../apps/web/src/app/api/business-brain/modes/route.ts) |
| GET, POST | /api/business-brain/products | [source](../apps/web/src/app/api/business-brain/products/route.ts) |
| GET, PATCH, DELETE | /api/business-brain/products/[id] | [source](../apps/web/src/app/api/business-brain/products/[id]/route.ts) |
| POST | /api/business-brain/products/import | [source](../apps/web/src/app/api/business-brain/products/import/route.ts) |
| GET, POST | /api/business-brain/services | [source](../apps/web/src/app/api/business-brain/services/route.ts) |
| GET, PATCH, DELETE | /api/business-brain/services/[id] | [source](../apps/web/src/app/api/business-brain/services/[id]/route.ts) |
| GET, POST | /api/comments | [source](../apps/web/src/app/api/comments/route.ts) |
| DELETE | /api/comments/[id] | [source](../apps/web/src/app/api/comments/[id]/route.ts) |
| POST, GET | /api/content | [source](../apps/web/src/app/api/content/route.ts) |
| POST, GET | /api/content-calendar | [source](../apps/web/src/app/api/content-calendar/route.ts) |
| PATCH, DELETE | /api/content-calendar/[id] | [source](../apps/web/src/app/api/content-calendar/[id]/route.ts) |
| POST | /api/content-calendar/[id]/approve | [source](../apps/web/src/app/api/content-calendar/[id]/approve/route.ts) |
| GET | /api/content-calendar/readiness | [source](../apps/web/src/app/api/content-calendar/readiness/route.ts) |
| POST | /api/content/[id]/approve | [source](../apps/web/src/app/api/content/[id]/approve/route.ts) |
| POST | /api/content/[id]/publish-targets | [source](../apps/web/src/app/api/content/[id]/publish-targets/route.ts) |
| POST | /api/content/[id]/review | [source](../apps/web/src/app/api/content/[id]/review/route.ts) |
| POST | /api/content/[id]/schedule | [source](../apps/web/src/app/api/content/[id]/schedule/route.ts) |
| POST | /api/content/batch | [source](../apps/web/src/app/api/content/batch/route.ts) |
| GET | /api/creative-library | [source](../apps/web/src/app/api/creative-library/route.ts) |
| POST | /api/creative-library/[id]/tag | [source](../apps/web/src/app/api/creative-library/[id]/tag/route.ts) |
| POST | /api/creative-library/tag-batch | [source](../apps/web/src/app/api/creative-library/tag-batch/route.ts) |
| POST | /api/creative-library/upload | [source](../apps/web/src/app/api/creative-library/upload/route.ts) |
| GET | /api/infra/health | [source](../apps/web/src/app/api/infra/health/route.ts) |
| POST | /api/interview | [source](../apps/web/src/app/api/interview/route.ts) |
| GET | /api/media/file/[id] | [source](../apps/web/src/app/api/media/file/[id]/route.ts) |
| POST, GET | /api/media/image | [source](../apps/web/src/app/api/media/image/route.ts) |
| POST, GET | /api/media/upload | [source](../apps/web/src/app/api/media/upload/route.ts) |
| DELETE | /api/media/upload/[id] | [source](../apps/web/src/app/api/media/upload/[id]/route.ts) |
| POST, GET | /api/media/video | [source](../apps/web/src/app/api/media/video/route.ts) |
| GET, DELETE | /api/media/video/[id] | [source](../apps/web/src/app/api/media/video/[id]/route.ts) |
| POST | /api/media/video/[id]/dispatch | [source](../apps/web/src/app/api/media/video/[id]/dispatch/route.ts) |
| POST | /api/media/video/agnes | [source](../apps/web/src/app/api/media/video/agnes/route.ts) |
| POST, GET | /api/media/video/ai-shorts | [source](../apps/web/src/app/api/media/video/ai-shorts/route.ts) |
| POST | /api/media/video/ai-shorts/[id]/dispatch | [source](../apps/web/src/app/api/media/video/ai-shorts/[id]/dispatch/route.ts) |
| GET | /api/media/video/ai-shorts/[id]/download | [source](../apps/web/src/app/api/media/video/ai-shorts/[id]/download/route.ts) |
| POST | /api/media/video/ai-shorts/[id]/edit | [source](../apps/web/src/app/api/media/video/ai-shorts/[id]/edit/route.ts) |
| POST | /api/media/video/ai-shorts/[id]/insert | [source](../apps/web/src/app/api/media/video/ai-shorts/[id]/insert/route.ts) |
| POST | /api/media/video/clips/[id]/caption | [source](../apps/web/src/app/api/media/video/clips/[id]/caption/route.ts) |
| POST | /api/media/video/clips/[id]/restyle | [source](../apps/web/src/app/api/media/video/clips/[id]/restyle/route.ts) |
| POST | /api/media/video/edit/analyze | [source](../apps/web/src/app/api/media/video/edit/analyze/route.ts) |
| POST | /api/media/video/edit/music | [source](../apps/web/src/app/api/media/video/edit/music/route.ts) |
| POST | /api/media/video/edit/music/search | [source](../apps/web/src/app/api/media/video/edit/music/search/route.ts) |
| GET | /api/media/video/edit/preview | [source](../apps/web/src/app/api/media/video/edit/preview/route.ts) |
| POST | /api/media/video/edit/run | [source](../apps/web/src/app/api/media/video/edit/run/route.ts) |
| POST | /api/media/video/edit/search-broll | [source](../apps/web/src/app/api/media/video/edit/search-broll/route.ts) |
| GET | /api/media/video/edit/versions | [source](../apps/web/src/app/api/media/video/edit/versions/route.ts) |
| POST, GET | /api/media/video/pipeline | [source](../apps/web/src/app/api/media/video/pipeline/route.ts) |
| GET | /api/media/video/pipeline/[id] | [source](../apps/web/src/app/api/media/video/pipeline/[id]/route.ts) |
| GET | /api/media/video/reels | [source](../apps/web/src/app/api/media/video/reels/route.ts) |
| POST, GET | /api/media/video/repurpose | [source](../apps/web/src/app/api/media/video/repurpose/route.ts) |
| GET | /api/media/video/repurpose/[id] | [source](../apps/web/src/app/api/media/video/repurpose/[id]/route.ts) |
| POST, GET | /api/media/video/source | [source](../apps/web/src/app/api/media/video/source/route.ts) |
| GET | /api/media/video/source/[id] | [source](../apps/web/src/app/api/media/video/source/[id]/route.ts) |
| POST, GET | /api/media/video/youtube | [source](../apps/web/src/app/api/media/video/youtube/route.ts) |
| GET, POST | /api/recommendations | [source](../apps/web/src/app/api/recommendations/route.ts) |
| PATCH, DELETE | /api/recommendations/[id] | [source](../apps/web/src/app/api/recommendations/[id]/route.ts) |
| POST | /api/recommendations/[id]/approve | [source](../apps/web/src/app/api/recommendations/[id]/approve/route.ts) |
| GET, POST | /api/rules | [source](../apps/web/src/app/api/rules/route.ts) |
| PATCH, DELETE | /api/rules/[id] | [source](../apps/web/src/app/api/rules/[id]/route.ts) |
| GET, PATCH | /api/settings | [source](../apps/web/src/app/api/settings/route.ts) |
| POST | /api/settings/alert-checks | [source](../apps/web/src/app/api/settings/alert-checks/route.ts) |
| POST, GET | /api/settings/brand-assets | [source](../apps/web/src/app/api/settings/brand-assets/route.ts) |
| GET | /api/settings/export | [source](../apps/web/src/app/api/settings/export/route.ts) |
| POST | /api/settings/test-ping | [source](../apps/web/src/app/api/settings/test-ping/route.ts) |
| GET | /api/settings/usage | [source](../apps/web/src/app/api/settings/usage/route.ts) |
| DELETE | /api/settings/workspace | [source](../apps/web/src/app/api/settings/workspace/route.ts) |
| POST, GET | /api/strategy | [source](../apps/web/src/app/api/strategy/route.ts) |
| POST | /api/strategy/[id]/approve | [source](../apps/web/src/app/api/strategy/[id]/approve/route.ts) |
| GET | /api/strategy/[id]/budget | [source](../apps/web/src/app/api/strategy/[id]/budget/route.ts) |
| GET | /api/strategy/[id]/channels | [source](../apps/web/src/app/api/strategy/[id]/channels/route.ts) |
| POST | /api/strategy/[id]/evolve | [source](../apps/web/src/app/api/strategy/[id]/evolve/route.ts) |
| GET | /api/strategy/[id]/execution-plan | [source](../apps/web/src/app/api/strategy/[id]/execution-plan/route.ts) |
| GET | /api/strategy/[id]/plan | [source](../apps/web/src/app/api/strategy/[id]/plan/route.ts) |
| POST, GET | /api/strategy/[id]/share | [source](../apps/web/src/app/api/strategy/[id]/share/route.ts) |
| GET, POST | /api/workflows | [source](../apps/web/src/app/api/workflows/route.ts) |
| GET, PATCH, DELETE | /api/workflows/[id] | [source](../apps/web/src/app/api/workflows/[id]/route.ts) |
| POST | /api/workflows/[id]/dry-run | [source](../apps/web/src/app/api/workflows/[id]/dry-run/route.ts) |
| GET, POST | /api/workflows/[id]/runs | [source](../apps/web/src/app/api/workflows/[id]/runs/route.ts) |
| POST | /api/workflows/[id]/validate | [source](../apps/web/src/app/api/workflows/[id]/validate/route.ts) |
| POST | /api/workflows/dry-run-draft | [source](../apps/web/src/app/api/workflows/dry-run-draft/route.ts) |
| GET | /api/workflows/runs | [source](../apps/web/src/app/api/workflows/runs/route.ts) |
| GET, PATCH | /api/workflows/runs/[runId] | [source](../apps/web/src/app/api/workflows/runs/[runId]/route.ts) |
| POST | /api/workflows/validate-draft | [source](../apps/web/src/app/api/workflows/validate-draft/route.ts) |

Missing interfaces include social-account connection/callback management, publishing history/scheduler pages, analytics reporting, competitor/trend management, some Business Brain forms, capability discovery and activity/agent-usage consumers. Their existing clients and domain code remain for the owners; notices identify unfinished flows. Static checks validate literal links; dynamically assembled URLs and every missing consumer contract still need owner tests.
