import { Worker } from "bullmq";
import type IORedis from "ioredis";
import { prisma, Prisma } from "@ai-marketing-os/db";
import { getLLMGateway, GeminiGateway, hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import { normalizeUrl, runAudit, scrapeSite } from "@ai-marketing-os/domain";
import { onScanCompleted } from "../automations/events";

// ─── Website-scan worker ─────────────────────────────────────────────────────
// Secondary/background path: scrapes a site, runs the audit, persists a
// MarketingAudit. Idempotent per brain+URL within a dedupe window so re-running
// a job (or enqueuing the same scan twice) does not create duplicate audits.

export const WEBSITE_SCAN_QUEUE_NAME = "website-scan";

export interface WebsiteScanJobData {
  url: string;
  organizationId: string;
  businessBrainId: string;
}

const DEDUPE_WINDOW_MS = 60 * 60 * 1000; // 1 hour

export function createWebsiteScanWorker(
  connection: IORedis,
  queueName: string = WEBSITE_SCAN_QUEUE_NAME,
): Worker<WebsiteScanJobData> {
  const worker = new Worker<WebsiteScanJobData>(
    queueName,
    async (job) => {
      const { url, organizationId, businessBrainId } = job.data;

      if (!url?.trim()) {
        throw new Error("website-scan job requires a url");
      }
      if (!organizationId || !businessBrainId) {
        throw new Error("website-scan job requires organizationId and businessBrainId");
      }

      const normalizedUrl = normalizeUrl(url);

      // Idempotency: skip if this brain already has a recent audit for this URL.
      const recent = await prisma.marketingAudit.findFirst({
        where: {
          businessBrainId,
          sourceUrl: normalizedUrl,
          generatedAt: { gte: new Date(Date.now() - DEDUPE_WINDOW_MS) },
        },
        select: { id: true },
      });
      if (recent) {
        console.log(
          `[scanner] skipping ${normalizedUrl}: recent audit exists (brain ${businessBrainId})`,
        );
        return;
      }

      if (!hasLLMProviderConfigured()) {
        throw new Error("LLM not configured — set AI_PROVIDER + provider key for the website-scan worker");
      }
      // Lite tier: the audit is structured JSON extraction over scraped data.
      const gateway = getLLMGateway() as GeminiGateway;
      gateway.setLiteModel();

      const scraped = await scrapeSite(normalizedUrl);

      const audit = await runAudit({
        scraped,
        generateStructuredOutput: (prompt, schema) =>
          gateway.generateStructuredOutput(prompt, schema),
      });

      await prisma.marketingAudit.create({
        data: {
          organizationId,
          businessBrainId,
          sourceUrl: scraped.finalUrl,
          scores: audit.scores as unknown as Prisma.InputJsonValue,
          biggestOpportunity: audit.biggestOpportunity,
          summary: audit.summary,
          generatedAt: new Date(),
        },
      });

      // Fire automation trigger
      const scan = await prisma.marketingAudit.findFirst({
        where: { businessBrainId, sourceUrl: scraped.finalUrl },
        orderBy: { generatedAt: "desc" },
        select: { id: true },
      });
      // Calculate average score
      const scoreValues = Object.values(audit.scores).filter((v): v is number => typeof v === "number");
      const avgScore = scoreValues.length > 0 ? Math.round(scoreValues.reduce((a, b) => a + b, 0) / scoreValues.length) : undefined;
      await onScanCompleted({
        organizationId,
        businessBrainId,
        scanId: scan?.id ?? "",
        score: avgScore,
      }).catch((e) => console.warn("[scanner] automation trigger failed:", e));

      console.log(
        `[scanner] audited ${scraped.finalUrl} for brain ${businessBrainId} ` +
          `(brand=${audit.scores.brand} content=${audit.scores.content} ` +
          `website=${audit.scores.website} seo=${audit.scores.seo} ` +
          `conversion=${audit.scores.conversion} social=${audit.scores.social})`,
      );
    },
    { connection },
  );

  return worker;
}