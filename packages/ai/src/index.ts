export * from "./gateways/types";
export * from "./gateways/models";
export * from "./gateways/factory";
export * from "./gateways/openai";
export * from "./gateways/openai-whisper";
export * from "./gateways/local-whisper";
export * from "./gateways/anthropic";
export * from "./gateways/gemini";
export * from "./gateways/tokenrouter";
export * from "./gateways/nvidia";
export * from "./gateways/groq";
export * from "./gateways/openrouter";
export * from "./gateways/pollinations-text";
export * from "./gateways/opencode";
export * from "./gateways/gemini-media";
export * from "./gateways/pollinations-image";
export * from "./gateways/image-factory";
export * from "./gateways/json";
export * from "./gateways/jev";
export * from "./gateways/meter";
// NOTE: `gateways/token-budgets.ts` was removed. It was exported here but never
// called anywhere in the repo, and it was actively misleading:
//   - `estimateInputTokens` used the ~4 chars/token rule. Measured against real
//     BPE (o200k_base) on this codebase's prompts, English prose here runs ~11
//     chars/token, so it overstated token counts by roughly 3x — and the
//     docstring called the result an estimate for "logging/budgeting", which is
//     exactly where a 3x error does damage.
//   - Its `trimHistory` note claimed /interview "resends the full client-side
//     transcript, up to 200 messages, on every turn". False: the domain layer
//     already windows history to 3 turns x 150 chars
//     (`packages/domain/src/interview/prompts.ts`), measured at 523 input
//     tokens for a 100-message session.
//   - `TASK_TOKEN_BUDGETS` was never applied to a single call site.
// A token budget that exists only as an unused table is worse than none: it
// reads as coverage in review while changing nothing at runtime. Real caps live
// on the metered gateway (`MeterOptions.defaultMaxTokens`, per-feature) and in
// the domain engines' own `maxTokens`.
