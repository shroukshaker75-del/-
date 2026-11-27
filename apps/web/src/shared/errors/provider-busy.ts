/**
 * Is this LLM failure worth retrying against a different provider?
 *
 * Split out of `ai-gateway.ts` so it can be unit-tested. The gateway module
 * imports `next/server` and `@ai-marketing-os/db`, which do not resolve under
 * plain `node --test`, and a classifier that decides whether the user sees
 * "retry" or a raw provider dump is exactly the kind of code that should not
 * only be verified by hand.
 *
 * This file must stay dependency-free for the same reason `lib/autofill.ts` is
 * free of React: no imports, no globals, no I/O.
 */

/**
 * Raw provider signals that mean "busy, retry shortly" (not a bad request).
 *
 * Every entry is a decision to *retry elsewhere* rather than to fail the
 * request, so the bar for inclusion is "would this plausibly succeed against a
 * different provider?" A 400 or a schema violation would not, and must not be
 * added here.
 *
 * `402` is the one that was missing, and its absence was a real (if narrower
 * than it first looked) bug. Note the division of labour: `isBusyForFailover` in
 * `packages/ai/src/gateways/meter.ts` already matched 402 via `/\b40[1239]\b/`,
 * so the chain *was* walking providers. What was missing was here — the
 * user-facing classification. A 402 that exhausted the whole chain therefore
 * surfaced as a raw 502 carrying the provider's own text
 * ("Persona generation failed: 402 status code (no body)") with
 * `retryable: false`, instead of the intended 503 "The AI provider is busy or out
 * of quota" with `retryable: true`. The message told the user to check provider
 * logs for something the app already knew how to name.
 *
 * `504` is here for the same reason as 502/503: a gateway timeout is a
 * transient upstream state, not a malformed request. The failover side covers
 * it already via `/\b50[0-9]\b/`; the classification side did not.
 *
 * Known imprecision: the status patterns are bare `\bNNN\b` matches, so any
 * standalone occurrence counts. "used 402 completion tokens" is therefore
 * classified as busy. That is deliberate — a false positive costs one extra
 * provider call on a request that was failing anyway, while a false negative
 * loses the request *and* the failover. Requiring a status-ish word after the
 * digits would fix the false positive and break "Error: 402", which is a shape
 * the OpenAI SDK really produces. See `provider-busy.test.ts`.
 */
const PROVIDER_BUSY_PATTERNS: RegExp[] = [
  /\b402\b/,
  /\b429\b/,
  /\b502\b/,
  /\b503\b/,
  /\b504\b/,
  /quota/i,
  /payment required/i,
  /insufficient credit/i,
  /rate.?limit/i,
  /no available channel/i,
  /UnknownError/i,
  /overloaded/i,
  /capacity/i,
  /temporarily unavailable/i,
];

/**
 * True when the error text looks like a transient provider-busy failure.
 *
 * Accepts `unknown` because it is called from several catch blocks that may
 * hold anything, so it has to survive a non-Error without throwing.
 */
export function isProviderBusyError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return PROVIDER_BUSY_PATTERNS.some((pattern) => pattern.test(message));
}
