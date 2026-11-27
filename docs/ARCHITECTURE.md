# Architecture

The application is a feature-oriented modular monolith: one Next.js HTTP/UI application, one BullMQ worker application and three shared packages. PostgreSQL is authoritative persistence; Redis holds queues, scheduler state and rate limits. No new workspace, framework or service was introduced.

```text
apps/web/src/
  app/                 Next pages, layouts and 105 HTTP route files
  features/            feature components, hooks, contracts and application services
  server/              auth, tenancy, security, AI, queues and HTTP utilities
  shared/              browser-safe configuration, utilities and hooks
  components/          shared layout and UI primitives
apps/web/remotion/     existing composition source and rendering configuration
apps/worker/src/
  bootstrap/           environment, connection and processor registration
  publishing/          supported adapters, tokens, recovery and rate policies
  publishing-worker.ts authoritative publishing queue consumer
  media/               render, source-video and repurpose processors
  automations/         event/workflow processors
  schedulers/          recurring generation ticks
  analytics/           metric polling, analysis and plans
  intelligence/        website research, competitor and trend scans
packages/ai/src/       provider adapters, gateways, metering and fallback
packages/db/           Prisma client, token encryption, credits, approval persistence
packages/domain/src/  reusable business rules, schemas, prompts and engines
scripts/              verification and guarded local database initialization
docs/                 architecture, feature ownership and measured limitations
```

Workspace graph (actual manifest edges):

```mermaid
graph TD
  web[Next.js web] --> domain[domain]
  web --> db[db]
  web --> ai[ai]
  worker[BullMQ worker] --> domain
  worker --> db
  worker --> ai
  db --> domain
```

The complete source/manifest inventory is [SOURCE-INVENTORY.json](SOURCE-INVENTORY.json); exact original-to-final moves are [FILE-MOVES.json](FILE-MOVES.json). Domain and AI exports still include substantial retained supporting business logic. No claim is made that all unused exports are proven removable.

Pages retain framework paths and render feature components. HTTP handlers own identity, validation and response mapping. Complex duplicate video dispatch now lives in features/publishing/server/dispatch.ts. Other large route handlers remain an incremental decomposition task; moving page bodies alone does not finish use-case extraction.

Browser consumers use feature contracts, shared utilities or the domain/client entrypoint. Node-only policies use domain/server; db and ai are server dependencies. The boundary script traverses imports from every 'use client' root, resolves workspace/local imports and detects cycles. It is a source-graph check, not a proof against arbitrary runtime imports. No lib compatibility barrels were retained after moving consumers.

Publishing follows: draft generation → authenticated human review and approve/schedule → signed ApprovalRequest snapshot of exact content, destination and media bytes → queue → current approval/membership check → isolated copy of reviewed media → adapter. The worker has the final gate, including retries and recovery. Automations cannot supply a human identity or self-approve.

Prisma remains directly usable in cohesive services; no generic repository layer was added. Shared idempotent refunds and approval persistence live in db. Common cryptographic/authentication policies live in domain/server. Web-specific NextAuth and organization selection remain in web/server.

Feature owners can change their feature directories independently. Coordinate Prisma schema/migrations, root manifests/lockfile, domain exports, queue contracts, shared security policies and worker bootstrap. Existing API paths, queue names and job payloads are retained except explicitly documented security restrictions.
