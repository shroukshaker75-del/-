import type IORedis from "ioredis";
import { prisma } from "@ai-marketing-os/db";

export function recordUsage(
  organizationId: string,
  entry: {
    feature: string;
    step?: string;
    model: string;
    grounded: boolean;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    durationMs: number;
    success: boolean;
    /** Provider stop reason, when reported. */
    finishReason?: string;
  },
): void {
  void prisma.aiUsage
    .create({
      data: {
        organizationId,
        feature: entry.feature,
        step: entry.step ?? null,
        model: entry.model,
        grounded: entry.grounded,
        cached: false,
        promptTokens: entry.promptTokens,
        completionTokens: entry.completionTokens,
        totalTokens: entry.totalTokens,
        durationMs: entry.durationMs,
        success: entry.success,
        finishReason: entry.finishReason ?? null,
      },
    })
    .catch(() => {});
}

/**
 * Token counts of the last STRUCTURED call made on `gateway`, for the worker's
 * own `recordUsage` rows.
 *
 * Why this exists: these workers call `getLLMGateway()` raw instead of wrapping
 * it in `MeteredGateway`, so nothing else fills the `AiUsage` ledger for them.
 * Every one of those call sites passed a hardcoded `promptTokens: 0`, which made
 * the whole worker side of the ledger read as free — so `/ai-usage` undercounted
 * by 100% of worker spend, and the daily/monthly spend caps (which sum the same
 * column) could not fire on worker traffic at all. They were floors, not
 * ceilings.
 *
 * Reading it off the gateway is safe here, and only here, because
 * `getLLMGateway()` returns a NEW instance per call (see `factory.ts`) and each
 * worker scopes its gateway to one job with one structured call. So the value
 * can only have been written by the call being reported — there is no
 * cross-job staleness to defend against. A shared/singleton gateway would need
 * a model-id guard here instead.
 *
 * Returns zeros (not `undefined`) when the gateway reports nothing, which is
 * the honest answer when a call threw before the provider ever saw it.
 *
 * Note the deliberate difference from `MeteredGateway`: on a failure row the
 * meter zeroes `completionTokens`, because it cannot tell "provider died
 * mid-answer" from "app rejected a finished answer". Here the numbers are
 * measured, so they are reported as-is — a schema-validation failure still cost
 * a full prompt and a full completion, and those are exactly the rows that
 * justify the retry budgets elsewhere.
 */
export function lastStructuredUsage(gateway: unknown): {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
} {
  const usage = (gateway as { lastStructuredUsage?: Record<string, unknown> } | null | undefined)
    ?.lastStructuredUsage;
  const promptTokens = Number(usage?.promptTokens);
  const completionTokens = Number(usage?.completionTokens);
  // A provider that reports partial usage leaves the rest undefined; `NaN`
  // would poison the Prisma Int column, so anything non-finite becomes 0.
  const finite = (value: number) => (Number.isFinite(value) ? value : 0);
  return {
    promptTokens: finite(promptTokens),
    completionTokens: finite(completionTokens),
    // Only trust a reported total; otherwise the two halves are the whole truth.
    totalTokens: finite(Number(usage?.totalTokens)) || finite(promptTokens) + finite(completionTokens),
  };
}

export function llmModelLabel(): string {
  const provider = process.env.AI_PROVIDER?.trim();
  const providerModel = provider ? process.env[`${provider.toUpperCase()}_MODEL`] : undefined;
  return providerModel?.trim() || process.env.AI_MODEL?.trim() || "default";
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createConnection(): IORedis {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("REDIS_URL is not set — cannot create queue producer connection");
  return new (require("ioredis"))(url, { maxRetriesPerRequest: null }) as IORedis;
}

export async function fallbackBrainId(organizationId: string): Promise<string | null> {
  const brain = await prisma.businessBrain.findFirst({
    where: { organizationId },
    select: { id: true },
  });
  return brain?.id ?? null;
}
