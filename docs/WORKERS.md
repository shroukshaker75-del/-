# Workers and queues

Run `pnpm worker` from the root with the same root environment as web. Full entrypoint: apps/worker/src/bootstrap/index.ts. The historical reduced bootstrap/mvp.ts is retained for compatibility, not the default start. tsx is an existing dependency now classified as runtime because production start executes TypeScript workspace source; compilation alone does not create a self-contained worker artifact.

Processor ownership:

- publishing-worker.ts and publishing/: due dispatch, adapters, tokens, rate limits, retry, heal and aggregate status.
- media/: media-video, video-pipeline, source-video and repurpose jobs.
- automations/: automation events and workflow runs/steps.
- schedulers/: recurring automation/autopilot ticks. Autopilot generates drafts only; human approval and scheduling remain separate.
- analytics/: organic polling, analyst processing and plan jobs.
- intelligence/: website research/scanning, competitor scans and trends.

Exact queue constants and declaration locations are in [SOURCE-INVENTORY.json](SOURCE-INVENTORY.json). Existing queue names and payload field contracts were preserved during moves; [FILE-MOVES.json](FILE-MOVES.json) maps consumers. BullMQ retries, delayed recovery and per-account token refresh are retained. Old scheduler removal in bootstrap remains intentional compatibility maintenance, not an instruction to flush Redis or delete persisted jobs.

Redis connection parsing is shared through domain/server/redis-options.ts and retains ACL usernames, password, database selection and rediss TLS. Web producers and worker use compatible connection settings. Do not treat a malformed Redis URL as permission to fall back to localhost.

Worker readiness stays 503 until database connectivity, processor readiness and scheduler registrations succeed. Shutdown closes processors and Redis. This path has not been tested against a live Redis here. Do not start the worker against copied production credentials: due jobs may perform real network actions. Local tests never start live processors with social tokens.

Use a shared durable MEDIA_STORAGE_DIR mounted identically in web and worker. Current storage is filesystem-backed, not a new object-storage service. Install/configure FFmpeg and ffprobe; source ingestion can require yt-dlp. Playwright and Remotion need browser binaries and the existing composition bundle (REMOTION_BUNDLE_DIR where used). Agnes/MCP/TTS/transcription integrations have their own configuration. These binary/render prerequisites were unavailable or unverified in this environment.

Publishing workers enforce current signed human review before any adapter.publish call, including retry and recovery paths. Old scheduled targets without proof now fail closed. Retired TikTok/X/Snapchat/Threads adapters remain as unregistered compatibility source/tests. Supported registry is YouTube, Facebook, Instagram and LinkedIn. Preserve persisted enum values and historical job payloads; review old jobs rather than deleting them.

Owner verification backlog: Redis-backed duplicate tick claims, stalled job recovery, pause/resume/shutdown, token-refresh fixtures, scheduler registration failures and queue payload upgrade tests. Fake adapters must prove rejected/changed/revoked content never publishes; provider idempotency limits mean an ambiguous remote timeout can still require reconciliation instead of blind retries.
