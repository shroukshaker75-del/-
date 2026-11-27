# AI Marketing OS

Standalone team application for business onboarding, marketing strategy/content planning, AI images and short videos, reviewed agents/automations, publishing to YouTube/Facebook/Instagram/LinkedIn, reports and competitor/trend intelligence. Several required capabilities remain partial; this is a shared development foundation, not a completed product.

The existing stack is Next.js, React, TypeScript, NextAuth, PostgreSQL/Prisma, Redis/BullMQ, Zod, pnpm/Turborepo, existing AI gateways, Remotion and FFmpeg. There are five workspaces: apps/web, apps/worker, packages/ai, packages/db and packages/domain. The web app contains feature UI/services plus shared server infrastructure; workers execute background jobs separately. See [architecture](docs/ARCHITECTURE.md).

Use Node 22.22.3 and pnpm 10.0.0. From the root:

1. Install with pnpm install --frozen-lockfile.
2. Copy .env.example to root .env and configure local-only database/Redis passwords and URLs, APP_URL, NEXTAUTH_SECRET, TOKEN_ENCRYPTION_KEY, WORKER_SECRET and PUBLISHING_APPROVAL_SECRET. The web and worker must share keys and media storage. Configure provider/email credentials only when needed. Generate independent strong secrets as described in [setup](docs/SETUP.md).
3. With Docker Compose available, docker compose up -d postgres redis starts loopback-only services on ports 25432 and 26379. Redis is required for login rate limits and workers.
4. Run pnpm db:generate and pnpm db:validate. For a confirmed empty project-local database only, set CONFIRM_EMPTY_LOCAL_DATABASE=yes for pnpm db:init. Historical migration deployment is blocked pending reconciliation; read [database safety](docs/DATABASE.md) first. Do not run an automatic push/reset against existing data.
5. Start pnpm dev and pnpm worker in separate root terminals. Sign up and complete /interview, then approve a strategy before dependent content generation.

Verification: pnpm typecheck, pnpm test, pnpm lint, pnpm check:boundaries, pnpm check:routes, pnpm smoke:local and pnpm build. [SETUP.md](docs/SETUP.md) explains guarded database tests, provider prerequisites, media binaries and the source-based worker deployment contract.

Publishing always requires recorded human review of exact content, destinations and media; agents and workflows generate drafts and cannot self-approve. No real social publishing or paid AI is exercised by the default tests.

[Feature status and nine ownership records](docs/FEATURES.md) ? [API inventory](docs/API.md) ? [Security](docs/SECURITY.md) ? [Workers](docs/WORKERS.md) ? [AI integration](docs/AI-INTEGRATION.md) ? [Contributing](CONTRIBUTING.md) ? [Team handoff](docs/TEAM-HANDOFF.md)

Measured verification: 621 passing assertions (original 599 retained), eight local HTTP smoke checks, five workspace typechecks and lint pass. Production compilation/types/page generation pass, but Windows standalone packaging fails symlink EPERM. Redis/Docker, authenticated browser E2E, live OAuth/AI/media/publishing and upgrades of existing databases remain unverified or blocked. See [known issues](docs/KNOWN-ISSUES.md) and [implementation report](docs/IMPLEMENTATION-REPORT.md).

Ads/CRM management, commercial billing, landing/funnel builders and administration products are outside scope. Supporting evidence, usage safeguards and historical data/contracts remain. Preserve original source attribution, notices, third-party licenses and media credits; this refactor does not claim new ownership or grant a new license.
