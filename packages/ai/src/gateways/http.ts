/**
 * Shared HTTP limits for every hosted model call.
 *
 * The OpenAI SDK's own default is a 10-minute timeout with 2 automatic
 * retries, so a provider that accepts the connection and then stalls can hold
 * a route open for ~30 minutes. The user sees a disabled button and no error,
 * and the failover chain never gets a turn because the first provider never
 * fails — it just never answers.
 *
 * The default is deliberately the generous end (10 min): a measured full
 * marketing-strategy generation takes ~8 minutes end to end on the configured
 * reasoning model, and a shorter ceiling would turn a slow success into a hard
 * failure. The point of the limit is to bound *unbounded* waits, so that a
 * provider which accepts the connection and then goes quiet cannot hold a
 * route forever. Override with `AI_REQUEST_TIMEOUT_MS` per deployment.
 *
 * The real fix for multi-minute generations is to run them as background jobs
 * and poll, not to widen the HTTP timeout further.
 */
export const AI_REQUEST_TIMEOUT_MS = (() => {
  const raw = Number(process.env.AI_REQUEST_TIMEOUT_MS ?? 600_000);
  return Number.isFinite(raw) && raw >= 10_000 ? raw : 600_000;
})();

/**
 * One retry, not the SDK default of two: a retry is worth it for a transient
 * 5xx, but each attempt can burn the full timeout, so more than one retry
 * turns a single bad provider into a multi-minute wall.
 */
export const AI_MAX_RETRIES = 1;

/** Constructor options shared by every OpenAI-compatible gateway. */
export function openAICompatibleOptions(opts: {
  apiKey: string;
  baseURL?: string;
  timeoutMs?: number;
}) {
  return {
    apiKey: opts.apiKey,
    ...(opts.baseURL ? { baseURL: opts.baseURL } : {}),
    timeout: opts.timeoutMs ?? AI_REQUEST_TIMEOUT_MS,
    maxRetries: AI_MAX_RETRIES,
  };
}
