# AI integration and usage safeguards

packages/ai/src/gateways owns the existing provider adapters and typed factory/fallback behavior. Web application wiring is in apps/web/src/server/ai/ai-gateway.ts; reusable prompts/engines remain in domain feature directories. Short-video provider/TTS/transcription/render integrations live under features/short-video/server and worker/media. No provider, SDK version or new AI service was introduced.

Configure only required providers from .env.example. AI_PROVIDER, AI_MODEL, AI_LITE_MODEL and AI_FALLBACK_CHAIN retain existing routing semantics. Text credentials do not imply image/video/speech access. Existing Anthropic, Google/Gemini, OpenAI-compatible gateways, Pollinations, OpenRouter and other configured adapters remain available. Read factory.ts and image-factory.ts for exact accepted provider keys; default tests use controlled fakes.

Credits are a usage safeguard even though commercial checkout is excluded. Web credits.ts reserves a wallet deduction and ledger receipt atomically under a per-organization transaction advisory lock. Monthly allocation/rollover uses that same lock. db/src/credits.ts performs one idempotent refund per original reservation; worker failures and web failures share it. Concurrent duplicate refunds were tested against the disposable database.

The web gateway captures the exact reservation ID with AsyncLocalStorage before an asynchronous usage sink runs; it no longer guesses the latest unlinked spend. AiUsage association is tenant-scoped. The server AI cache/spend guard, domain entitlement policies and Plan/Subscription reads remain supporting dependencies. Billing UI removal is not permission to remove them.

This does not establish a universal hard monetary ceiling. Historical worker paths and provider-specific metering still need owner coverage; some guards use cached/estimated information and async usage delivery can fail. Consolidate remaining direct provider/worker usage paths carefully, preserve fallback semantics and test failure refunds, cache hits, timeout/retry usage and concurrent grants. There is no claim that all AI calls are perfectly metered.

Live provider credentials, cost, generated quality and paid integrations were not exercised. No paid AI call was made. Provider contract tests and domain tests passed; that verifies controlled behavior rather than external service availability. Preserve music, stock media and source attribution when exporting generated assets.
