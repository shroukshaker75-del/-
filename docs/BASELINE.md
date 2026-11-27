> Historical baseline/planning record. The later master implementation request authorized phases A–I. Current results and instructions are in [IMPLEMENTATION-REPORT.md](IMPLEMENTATION-REPORT.md), [SETUP.md](SETUP.md) and [TEAM-HANDOFF.md](TEAM-HANDOFF.md). Earlier phase-only authorization statements below are historical.

# Implementation Phase 1 baseline

Measured on 2026-11-27 (Africa/Cairo). This records implementation Phase 1,
following the approved static repository and authoritative product-scope audits.
It does not replace those audits or claim that the application is team-ready.

## Scope and safety

- Installed the existing frozen lockfile; did not update dependencies or manifests.
- Validated Prisma and generated its local client without querying a database.
- Ran existing local/mocked tests and workspace typechecks; attempted safe builds.
- Did not execute migrations, db push, seed scripts, workers, live AI calls, or
  real social publishing. No production database was configured or contacted.
- Did not implement security corrections, missing features, or later phases.
- Preserved the pre-existing untracked `.vscode/` directory.
- The only intended reviewable additions are this report and the roadmap.

## Environment

| Item | Observed baseline |
| --- | --- |
| OS/shell | Windows, PowerShell |
| Node | 24.18.1; README requests Node 22, which was not verified in this run |
| pnpm | Repository-pinned 10.0.0, invoked through Corepack 0.35.0 |
| TypeScript | 5.9.3 from the lockfile |
| Next.js | 15.5.29 from the lockfile |
| Prisma/client | 6.19.3 from the lockfile |
| Installation | Successful frozen-lockfile installation, 315 packages |
| PostgreSQL | PostgreSQL 17 client tooling found on PATH; no service readiness/connection check |
| Redis | No URL configured; service readiness not verified |
| Docker | Not found on PATH |
| Media executables | ffmpeg, ffprobe, and yt-dlp not found on PATH |
| Local secrets | No root `.env` or `apps/web/.env.local`; DATABASE_URL, REDIS_URL, NEXTAUTH_SECRET absent from initial process environment |

Package versions above are measured resolutions, not recommended upgrades.
No credentials are necessary for the offline checks below. Processes that need
datasource syntax received only this non-service placeholder:

```text
postgresql://baseline:baseline@127.0.0.1:1/baseline?connect_timeout=1
```

The web build additionally received a disposable non-deployment auth secret,
AUTH_REQUIRED=true, APP_URL=http://localhost:3000, and NEXT_TELEMETRY_DISABLED=1.
These values were process-local; no environment file was created.

## Measured results

| Check | Result | Meaning |
| --- | --- | --- |
| Frozen installation | PASS | Existing lockfile accepted without resolution changes |
| Prisma validate | PASS WITH WARNING | Required AudienceSegment.businessBrainId uses SetNull; validation does not reject this PostgreSQL configuration |
| Prisma generate | PASS | Generated client 6.19.3 under ignored node_modules |
| Web typecheck | PASS | Checked before Next build generated route declarations |
| Worker typecheck | PASS | Existing worker project checked without emission |
| AI package typecheck | PASS | Existing project checked, including its tests |
| DB package typecheck | PASS | Existing project checked, including its tests |
| Domain package typecheck | FAIL | Nine pre-existing test-type diagnostics; details below |
| Domain tests, explicit installed runner | PASS | 474 tests, 0 failures |
| AI tests, explicit installed runner | PASS | 65 tests, 0 failures |
| Worker package test script | PASS outside sandbox | 35 tests, 0 failures; mocked/local HTTP adapters |
| DB tests, explicit installed runner | PASS | 25 tests, 0 failures; crypto tests do not connect to PostgreSQL |
| Declared domain/AI/web test scripts | FAIL before test execution | tsx is not declared/available in those workspaces |
| Web tests | NO COVERAGE | No web test files found; the failing script is not an application assertion failure |
| Web lint command | FAIL | next lint reports that ESLint is not installed |
| Worker TypeScript emission | PASS | Existing tsc configuration emits dist; runtime bootstrap was not started |
| Web production build | FAIL at standalone packaging | Compilation, Next type validation, and static-page generation succeeded; Windows symlink EPERM persisted outside the sandbox |

Total executed test assertions: **599 passed, 0 failed**. This is not end-to-end
coverage or proof that publishing approval, OAuth, migrations, Redis, or the
application's missing interfaces work.

### Web build result

Both the sandbox attempt and the outside-sandbox retry exited 1. Compilation,
Next's type validation, and generation of 97 static-page tasks completed. Lint
was skipped by the existing Next configuration; it was tested separately above.
Standalone output tracing/copying failed with EPERM on Windows symlink creation,
including the @jridgewell/sourcemap-codec dependency. No output mode, dependency,
or Windows security setting was changed to bypass the failure. The result is a
packaging/environment blocker, not a successful production build.

The build also logged caught "Dynamic server usage" session-read messages during
prerendering. Those did not stop compilation/page generation, but their runtime
and logging behavior should be reviewed. No authenticated browser behavior was
verified by the build.

### Generated artifacts and final diff

- Dependency installation and Prisma generation wrote ignored node_modules data.
- Worker emission wrote ignored `apps/worker/dist` output; its index passed
  `node --check`, but no consumers or schedulers were started.
- Next wrote ignored `.next` output, including incomplete standalone packaging.
- Next also generated `apps/web/next-env.d.ts`, which did not exist initially.
  This generated declaration is recreated by Next, is an optional tsconfig
  include, and has no pre-existing user content. Only this newly generated file
  was removed after checking it, to retain a documentation-only review diff.
- Existing tracked application/configuration/schema/lockfile contents are
  unchanged. No original files were moved or deleted. New reviewable files are
  `docs/BASELINE.md` and `docs/IMPLEMENTATION-ROADMAP.md`.

### Domain typecheck failures

- `packages/domain/src/publishing/review.test.ts:36,49,57`: TS2322; test doubles
  return concrete payloads where ReviewGenerateStructuredOutput requires a
  generic `<T>(...) => Promise<T>` contract.
- `packages/domain/src/revenue-intel/revenue-intel.test.ts:3,4,5,6,7,8`: TS5097;
  `.ts` import suffixes are used without allowImportingTsExtensions.

No test casts, compiler exclusions, or source fixes were introduced to conceal
these failures.

### Execution-environment failures separated from source failures

- Restricted-network attempts to download pnpm and the Prisma Windows engine
  failed. Authorized escalated retries succeeded. These were setup restrictions,
  not lockfile or schema-generation defects.
- tsx initially failed in the sandbox with ENOMEM at uv_os_get_passwd, originating
  in its Windows user-identity lookup. Local/mocked test reruns outside the
  sandbox succeeded. Do not classify the initial launcher failure as failing
  application assertions.
- Domain and AI tests used the worker's already-installed tsx directly to measure
  their test bodies without modifying dependency declarations. Their declared
  package test scripts remain broken.

## Reproduction commands

Run from the repository root after selecting the runtime to be verified. On this
machine `pnpm` was not on PATH, so the executable was
`C:\Program Files\nodejs\corepack.cmd` with `pnpm` as its first argument.
On other installations `corepack pnpm` is equivalent; no global enable/update is
needed. The two cache directories used here were under the system temp folder.

```powershell
$env:COREPACK_HOME = Join-Path $env:TEMP 'hackathon-marketing-corepack'
$env:COREPACK_ENABLE_DOWNLOAD_PROMPT = '0'
corepack pnpm install --frozen-lockfile --store-dir (Join-Path $env:TEMP 'hackathon-marketing-pnpm-store')

# Syntax/client checks only: these commands do not execute migrations.
$env:DATABASE_URL = 'postgresql://baseline:baseline@127.0.0.1:1/baseline?connect_timeout=1'
node packages/db/node_modules/prisma/build/index.js validate --schema packages/db/prisma/schema.prisma
node packages/db/node_modules/prisma/build/index.js generate --schema packages/db/prisma/schema.prisma

node node_modules/typescript/bin/tsc --noEmit --incremental false -p apps/web/tsconfig.json
node node_modules/typescript/bin/tsc --noEmit -p apps/worker/tsconfig.json
node node_modules/typescript/bin/tsc --noEmit --incremental false -p packages/ai/tsconfig.json
node node_modules/typescript/bin/tsc --noEmit --incremental false -p packages/db/tsconfig.json
node node_modules/typescript/bin/tsc --noEmit --incremental false -p packages/domain/tsconfig.json

$env:NODE_ENV = 'test'
node apps/worker/node_modules/tsx/dist/cli.mjs --test --test-concurrency=1 "packages/domain/src/**/*.test.ts"
node apps/worker/node_modules/tsx/dist/cli.mjs --test --test-concurrency=1 "packages/ai/src/**/*.test.ts"
corepack pnpm --filter @ai-marketing-os/worker test
node apps/worker/node_modules/tsx/dist/cli.mjs --test --test-concurrency=1 "packages/db/src/**/*.test.ts"

# Emit worker files without starting consumers or schedulers.
node node_modules/typescript/bin/tsc -p apps/worker/tsconfig.json
```

Run the web production build in a separate terminal from `apps/web`, with the
process-local placeholder settings described above:

```powershell
$env:DATABASE_URL = 'postgresql://baseline:baseline@127.0.0.1:1/baseline?connect_timeout=1'
$env:NEXTAUTH_SECRET = 'baseline-only-placeholder-not-a-deployment-secret'
$env:AUTH_REQUIRED = 'true'
$env:APP_URL = 'http://localhost:3000'
$env:NEXT_TELEMETRY_DISABLED = '1'
node node_modules/next/dist/bin/next build
```

The measured lint failure can be reproduced from `apps/web` with
`node node_modules/next/dist/bin/next lint`. The measured test-script failures
can be reproduced with `corepack pnpm --filter @ai-marketing-os/domain test`
and the analogous AI/web package names. Direct runner commands are diagnostic
workarounds, not the final team-facing script design.

Detailed local console logs were saved as
`$env:TEMP/hackathon-baseline-*.log`. They are temporary diagnostic artifacts,
not committed documentation or a portable evidence store; substantive results
and failures are recorded in this file.

## Shared prerequisites and unresolved handoff gates

1. Verify the documented Node 22 runtime, or separately approve/document a
   supported-runtime change. This baseline measures Node 24 only.
2. Repair test/lint tooling declarations and domain test typings in a separately
   approved baseline-repair step. Re-run affected checks afterward.
3. Reconcile web and worker environment ownership. README currently configures
   only web `.env.local`; worker loading searches root/CWD `.env` locations.
4. Use isolated PostgreSQL and Redis for integration work. Database connectivity,
   fresh migrations, upgrades, queue operation, and worker startup are unverified.
5. Resolve the confirmed migration drift/order and referential-action findings
   in Phase 3, without dropping data or silently rewriting history.
6. Establish media executables, browser binaries, Remotion bundle generation,
   and web/worker storage compatibility before claiming media runtime readiness.
   Resolve Windows standalone-output symlink permissions in a supported local or
   build environment; successful compilation alone is insufficient.
7. Fix critical tenant/identity defects and human-approval bypasses in Phase 2.
   Passing existing tests does not cover those defects.
8. Preserve all nine feature areas. Missing account/OAuth, Business Brain,
   reporting, competitor, and trend interfaces remain team backlog work, subject
   to separate implementation approval.

## Review boundary

Phase 1 establishes a measured baseline, not successful completion of the
team-readiness criteria. No later phase is authorized by this report. See
[IMPLEMENTATION-ROADMAP.md](IMPLEMENTATION-ROADMAP.md) for the proposed sequence.
