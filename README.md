# AI Marketing OS - hackathon export

Trimmed copy of the app for the hackathon team. Private repo. No git history, no secrets.

## What is in it
- Business interview and onboarding, strategy, content calendar
- Content generation, image generation, video generation (Remotion editor, AI shorts)
- AI agents, automations, approvals
- Login / signup / password reset
- Background worker (apps/worker): BullMQ jobs on Redis
- Shared packages: ai (multi-provider router), db (Prisma), domain

## Not in it
Ads, CRM, billing, landing pages, funnels, admin, social publishing pages. A few links inside kept pages point to removed pages and will 404.

## Needs to run
- PostgreSQL (DATABASE_URL)
- Redis for the worker and rate limiting (REDIS_URL)
- One AI provider key (see .env.example). Image and video features need the provider/model keys they call; without them those buttons fail.
- NEXTAUTH_SECRET (openssl rand -base64 32)

## Run
1. Node 22 and pnpm.
2. pnpm install
3. cp .env.example apps/web/.env.local and fill it in
4. pnpm db:generate && pnpm db:push
5. pnpm dev (web, http://localhost:3000) and in another terminal: pnpm worker
6. Sign up, then use the interview.

## Status
Typechecks. Not yet tested end to end from a clean install.
