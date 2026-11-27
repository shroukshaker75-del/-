import { Worker } from "bullmq";
import type IORedis from "ioredis";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { getLLMGateway, GeminiGateway, hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import { REPORT_TYPE_LABELS, runResearch } from "@ai-marketing-os/domain";
import { onResearchCompleted } from "../automations/events";

// ─── Market-research worker ───────────────────────────────────────────────────
// Secondary/background path: runs a research report for an existing
// MarketReport row and persists the result. Idempotent per report: a row that
// is already COMPLETED is skipped, so re-running a job (or enqueuing the same
// research twice) does not redo the work.
//
// Token usage mirrors the sync route: phase 1 full tier (grounded), phase 2
// lite tier, and every call is recorded in the AiUsage metering table.

/** Prisma-backed usage sink (fire-and-forget). */
function recordUsage(organizationId: string, entry: {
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
}): void {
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
    .catch(() => {
      // Metering failures are swallowed by design.
    });
}

export const RESEARCH_QUEUE_NAME = "market-research";

export interface ResearchJobData {
  organizationId: string;
  businessBrainId: string;
  type: "MARKET" | "COMPETITOR" | "CUSTOMER" | "TREND" | "SEO";
  reportId: string;
}

export function createResearchWorker(
  connection: IORedis,
  queueName: string = RESEARCH_QUEUE_NAME,
): Worker<ResearchJobData> {
  const worker = new Worker<ResearchJobData>(
    queueName,
    async (job) => {
      const { organizationId, businessBrainId, type, reportId } = job.data;

      if (!organizationId || !businessBrainId) {
        throw new Error("market-research job requires organizationId and businessBrainId");
      }
      if (!reportId) {
        throw new Error("market-research job requires a reportId");
      }

      // Idempotency: skip if this report was already completed.
      const existing = await prisma.marketReport.findFirst({
        where: { id: reportId, status: "COMPLETED" },
        select: { id: true },
      });
      if (existing) {
        console.log(`[research] skipping report ${reportId}: already completed`);
        return;
      }

      if (!hasLLMProviderConfigured()) {
        throw new Error("LLM not configured — set AI_PROVIDER + provider key for the market-research worker");
      }
      // Phase 1 on the full tier (grounded narrative when the provider supports it).
      const phase1Gateway = getLLMGateway() as GeminiGateway;
      // Phase 2 on the lite tier (JSON synthesis).
      const phase2Gateway = getLLMGateway() as GeminiGateway;
      phase2Gateway.setLiteModel();
      // Only Gemini providers expose search grounding; everything downstream
      // falls back to plain generation (no citations) when it is absent.
      const supportsGrounding =
        typeof (phase1Gateway as GeminiGateway).generateTextWithSearch === "function";

      const feature = `research/${type.toLowerCase()}`;
      const meterText = (
        step: string,
        fn: () => ReturnType<GeminiGateway["generateTextWithSearch"]> | ReturnType<GeminiGateway["generateText"]>,
        grounded: boolean,
      ) => async () => {
        const started = Date.now();
        try {
          const response = await fn();
          recordUsage(organizationId, {
            feature,
            step,
            model: phase1Gateway.getCurrentModel(),
            grounded,
            promptTokens: response.usage?.promptTokens ?? 0,
            completionTokens: response.usage?.completionTokens ?? 0,
            totalTokens: response.usage?.totalTokens ?? 0,
            durationMs: Date.now() - started,
            success: true,
          });
          return response;
        } catch (error) {
          recordUsage(organizationId, {
            feature,
            step,
            model: phase1Gateway.getCurrentModel(),
            grounded,
            // Zero is the only honest value on a failed TEXT call: the usage
            // rides on the response, and there is no response. Deliberately not
            // falling back to `lastStructuredUsage`, which would attribute some
            // earlier structured call's tokens to this one. Matches what
            // `MeteredGateway.measure` records for the same case. The cost of a
            // text call that dies mid-flight is therefore still unmeasured —
            // see the worker-metering finding in TOKEN_OPTIMIZATION.md.
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            durationMs: Date.now() - started,
            success: false,
          });
          throw error;
        }
      };

      const brain = await prisma.businessBrain.findFirst({
        where: { id: businessBrainId, organizationId },
      });
      if (!brain) {
        throw new Error(`business brain ${businessBrainId} not found for org ${organizationId}`);
      }

      const result = await runResearch({
        type,
        brain,
        generateText: async (prompt, options) => {
          try {
            if (supportsGrounding) {
              return await meterText("phase1-narrative", () =>
                (phase1Gateway as GeminiGateway).generateTextWithSearch!(prompt, options),
                true,
              )();
            }
            return await meterText("phase1-narrative-ungrounded", () => phase1Gateway.generateText(prompt, options), false)();
          } catch (error) {
            // Grounding quota is separate from the base quota: fall back to
            // plain generation so the report still completes (no citations).
            if (error instanceof Error && /429|quota/i.test(error.message)) {
              console.warn("[research] grounding quota exceeded — falling back to ungrounded generation");
              return meterText("phase1-narrative-ungrounded", () => phase1Gateway.generateText(prompt, options), false)();
            }
            throw error;
          }
        },
        generateStructuredOutput: (prompt, schema, options) =>
          phase2Gateway.generateStructuredOutput(prompt, schema, options),
      });

      await prisma.marketReport.update({
        where: { id: reportId },
        data: {
          status: "COMPLETED",
          content: result.content as unknown as Prisma.InputJsonValue,
          summary: result.summary,
          sources: result.sources as unknown as Prisma.InputJsonValue,
          error: null,
          generatedAt: new Date(),
        },
      });

      // Fire automation trigger
      await onResearchCompleted({
        organizationId,
        businessBrainId,
        researchId: reportId,
        summary: result.summary,
      }).catch((e) => console.warn("[research] automation trigger failed:", e));

      console.log(
        `[research] completed report ${reportId} for brain ${businessBrainId} ` +
          `(${REPORT_TYPE_LABELS[type]}, ${result.sources.length} sources)`,
      );
    },
    { connection },
  );

  return worker;
}
