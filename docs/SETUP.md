# Local setup

Use Node 22.22.3 (.node-version) and pnpm 10.0.0 (packageManager). Node 22 was tested using an ignored project-local runtime; global Node 24, npm, pnpm, PATH and Windows security settings were not changed. Use your own version manager or invoke an isolated Node explicitly. Do not copy another developer's environment or database URL.

1. From the repository root, run `corepack pnpm install --frozen-lockfile` (or the pinned pnpm). Do not refresh dependency versions.
2. Copy `.env.example` to repository-root `.env`, not apps/web/.env.local. Web config and worker bootstrap locate the workspace root; Prisma root commands load the same file. Existing shell environment takes precedence. Avoid competing app-level environment files.
3. Set local POSTGRES_PASSWORD and REDIS_PASSWORD, and use matching credentials in DATABASE_URL and REDIS_URL. The Compose ports are intentionally 25432 and 26379, bound to loopback. URL-encode passwords in URLs.
4. Set APP_URL to http://localhost:3000. NEXTAUTH_URL and OAUTH_BASE_URL are derived from it by web boot. The worker must reach this origin. Set NEXTAUTH_SECRET, WORKER_SECRET and PUBLISHING_APPROVAL_SECRET to separate random values of at least 32 characters. Generate each with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. TOKEN_ENCRYPTION_KEY must be 32 random bytes encoded as 64 hex characters or canonical base64. Keep that encryption key stable for existing tokens.
5. With Docker Compose installed, run `docker compose up -d postgres redis`. This environment has no Docker, so the Compose path has not been executed here. Redis is mandatory for login limits and jobs; an unreachable Redis must not be bypassed by weakening authentication.
6. Run `pnpm db:generate` and `pnpm db:validate`. For a new, empty project-local database only, set CONFIRM_EMPTY_LOCAL_DATABASE=yes in that command's environment and run `pnpm db:init`. See [DATABASE.md](DATABASE.md) before using an existing database. Never run db:push or db:migrate blindly against an existing schema.
7. Start `pnpm dev` and, in a separate root terminal, `pnpm worker`. Set WORKER_HEALTH_PORT=9091 if you want its readiness HTTP endpoint. Worker startup registers all existing processors, not only the reduced historical MVP subset. Use a disposable development database with no live social credentials when testing jobs.
8. Sign up, complete /interview and approve a strategy before generating strategy-dependent content. Some profile forms and social connections remain unfinished; see [FEATURES.md](FEATURES.md).

At least one supported AI credential/configuration is needed for live generation. Text fallback configuration is not interchangeable with image, speech and video credentials. SMTP or Resend configuration is necessary for real recovery emails; responses deliberately do not disclose whether an email is registered. Configure login OAuth credentials only for providers you offer. Publishing OAuth is a separate unfinished interface.

Media operations additionally need FFmpeg, ffprobe, source-download tools where used, Chromium/Playwright and the existing Remotion bundle. See [WORKERS.md](WORKERS.md). Web and worker must share MEDIA_STORAGE_DIR and the same encryption/approval keys. No real AI or publishing call is part of default verification.

Verification commands:

```text
pnpm db:generate
pnpm db:validate
pnpm typecheck
pnpm test
pnpm lint
pnpm check:boundaries
pnpm check:routes
pnpm smoke:local
pnpm build
```

Tests default to no external database; explicitly guarded integration cases skip without TEAM_READY_TEST_DATABASE_URL. That variable is intentionally accepted only for the owned disposable test database on 127.0.0.1:55439/team_ready_baseline. See test source for fixture cleanup and restrictions. smoke:local owns port 3039 temporarily and uses unreachable database/Redis placeholders; it checks anonymous HTTP behavior and stops its own child. It is not authenticated browser E2E.

The worker uses the existing tsx source entrypoint because shared workspaces export TypeScript source. Compile with its build command; deploying dist alone is insufficient. The production web build still hits Windows standalone symlink EPERM after successful compilation/types/page generation. Validate packaging on a suitable isolated Linux environment before release; no Windows policy changes were made to hide it.
