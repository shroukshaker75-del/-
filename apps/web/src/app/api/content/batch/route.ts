import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma, prisma } from "@ai-marketing-os/db";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import {
  AssetToneSchema,
  AssetTypeSchema,
  ContentError,
  runContentAsset,
  runContentVariants,
  type AssetRequestContext,
  type ContentEvidence,
  type ContentPromptLayers,
  type ContentVariantsSchemaContext,
} from "@ai-marketing-os/domain";
import { getBusinessBrain, brainMissingResponse } from "@/features/business-brain/server/brain";
import { resolveOrganizationId } from "@/server/tenancy/org";
import { getMeteredGateway, isProviderBusyError, toSpendCapResponse } from "@/server/ai/ai-gateway";
import { isSpendCapError } from "@/server/ai/spend-guard";
import { gatherContentEvidence } from "@/features/content/server/evidence";

// POST /api/content/batch — generate 2-3 distinct variants of ONE asset type
// in a single endpoint call, grouped under one ContentBatch row (batchId =
// variant_group_id) so the studio can track, re-rank and A/B them together.
//
// Body: { type, tone, brief, productName?, count? (2-3, default 3),
//         referenceAssetId? (creative-library passthrough), organizationId? }
//
// Token model: the variants used to fan out to N concurrent runContentAsset
// calls, and every one of them rebuilt and resent the identical evidence stack.
// Measured against a realistic workspace that stack is ~1.44k tokens and a
// variant prompt ~1.85k, so three variants spent ~5.56k input tokens to carry
// ~4.3k of text the model had already been given. That was 78% of this
// endpoint's input budget spent on duplication.
//
// They are now produced by ONE call (runContentVariants) that returns an array
// of N variants against a shared evidence block: ~1.9k input tokens, a ~66%
// cut, and one round-trip instead of three (latency improves too).
//
// The fan-out is NOT deleted. It stays as the fallback because batching trades
// per-variant independence for context reuse: a model handed three angles at
// once can converge on one idea, and a repair failure on the array schema
// fails the whole request. If the batched call throws for any reason the route
// silently retries per-variant, so behaviour is preserved — only cheaper.
//
// This endpoint still buys: one request, one batchId, per-variant retry, and
// partial success (one variant failing never kills the others — never cosmetic
// duplication).

const BatchRequestSchema = z.object({
  type: AssetTypeSchema,
  tone: AssetToneSchema,
  brief: z.string().trim().min(3).max(2000),
  productName: z.string().trim().min(1).max(120).optional(),
  count: z.number().int().min(2).max(3).optional(),
  referenceAssetId: z.string().trim().min(1).max(128).optional(),
  organizationId: z.string().trim().min(1).optional(),
});

const VARIATION_DIRECTIVES = [
  "Lead with the boldest, most contrarian hook angle that fits the brief.",
  "Lead with a curiosity-gap hook that teaches something surprising in the first line.",
  "Lead with a concrete, specific proof point or number tied to the offer.",
];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function POST(req: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  // Authorize before validating: an unauthenticated caller must not be able to
  // probe the request schema (or enumerate which fields exist) — match the
  // other generation routes, where 403 comes first.
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const parsed = BatchRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const brain = await getBusinessBrain(organizationId);
  if (!brain) return brainMissingResponse();

  if (!hasLLMProviderConfigured()) {
    return NextResponse.json(
      { error: "LLM_NOT_CONFIGURED", message: "AI not configured — set GEMINI_API_KEY" },
      { status: 503 },
    );
  }

  const { type, tone, brief, productName, referenceAssetId } = parsed.data;
  const count = parsed.data.count ?? 3;
  // Pin the narrowed org id: narrowing is reset inside nested closures.
  const orgId: string = organizationId;

  const gathered = await gatherContentEvidence(organizationId, {
    failureCode: "CONTENT_BATCH_FAILED",
  });
  if (!gathered.ok) {
    return gathered.response;
  }
  const { strategy, pillarNames, personas, brandBook, history, products, warnings } =
    gathered.data;

  const referenceContext = referenceAssetId
    ? `\n\n[Reference creative asset for tone/visual alignment: ${referenceAssetId}. It is context only — the copy must still satisfy every constraint above.]`
    : "";

  const evidence: ContentEvidence = {
    strategyId: strategy.id,
    personaIds: personas.map((p) => p.id),
    brandBookId: brandBook?.id,
    tone,
    types: [type],
  };

  // maxTokens: the batched call returns up to 3 full assets in ONE response.
  // Worst case is 3 bodies at the 4000-char schema ceiling (~3k tokens) plus
  // hooks, `why` and meta, so 8192 carries roughly 2.7x headroom without
  // leaving the old 16384 cap, where a runaway generation had double the
  // room it could ever need. Too small a cap is not a saving — an output cut
  // mid-JSON fails validation and the whole prompt is already paid for.
  const gateway = getMeteredGateway({
    organizationId: orgId,
    feature: "content-batch",
    step: "generate-variants",
    maxTokens: 8192,
  });

  async function generateStructuredOutput<T>(prompt: string, schema: unknown): Promise<T> {
    try {
      return await gateway.generateStructuredOutput<T>(prompt, schema);
    } catch (error) {
      if (error instanceof Error && /429|quota/i.test(error.message)) {
        console.warn("[content-batch] full tier quota exceeded — degrading to lite tier");
        const liteGateway = getMeteredGateway({
          organizationId: orgId,
          feature: "content-batch",
          step: "generate-lite-fallback",
          maxTokens: 8192,
          lite: true,
        });
        return liteGateway.generateStructuredOutput<T>(prompt, schema);
      }
      throw error;
    }
  }

  // The evidence layers are identical for the batched call and every fallback
  // variant; only the brief's variation clause differs.
  function baseLayers(): Omit<ContentPromptLayers, "brief"> {
    return {
      brain,
      strategy,
      personas,
      brandBook: brandBook ?? undefined,
      history,
      products,
      warnings,
      productName,
      type,
      tone,
      pillars: pillarNames,
    };
  }

  // One retry with backoff per variant: a transient failure on variant 2 must
  // not kill variants 1 and 3.
  async function runVariant(index: number) {
    const layers: ContentPromptLayers = {
      ...baseLayers(),
      brief: `${brief}${referenceContext}\n\n[Batch variation ${index + 1} of ${count}: ${VARIATION_DIRECTIVES[index % VARIATION_DIRECTIVES.length]} Keep the same pillar, persona and tone as the brief — differentiate through the hook angle and opening, not cosmetic rewording.]`,
    };
    const schemaContext: AssetRequestContext = { pillars: pillarNames, type, tone };
    try {
      return await runContentAsset({ layers, schemaContext, generateStructuredOutput });
    } catch (_error) {
      await sleep(800);
      return await runContentAsset({ layers, schemaContext, generateStructuredOutput });
    }
  }

  // Create the batch row first so every variant shares one variant_group_id
  // even if a later variant fails.
  const batch = await prisma.contentBatch.create({
    data: {
      organizationId,
      businessBrainId: brain.id,
      strategyId: strategy.id,
      brief,
      tone,
      assetTypes: Array(count).fill(type) as unknown as Prisma.InputJsonValue,
      status: "DRAFT",
      warnings: warnings as unknown as Prisma.InputJsonValue,
      evidence: evidence as unknown as Prisma.InputJsonValue,
    },
    select: { id: true },
  });

  type VariantSuccess = { index: number; asset: Awaited<ReturnType<typeof runVariant>>["asset"] };

  // ─── Path A (default): ONE batched call for all variants ──────────────────
  let successes: VariantSuccess[] = [];
  let failures: { index: number; message: string }[] = [];
  /**
   * The first real Error (not its message string) seen on this request.
   * Kept because the failure list flattens errors to text, and only the
   * Error object can be identified as a spend-cap refusal — which must not be
   * reported as a generic generation failure, and must certainly not be
   * retried by the studio's "try again" button.
   */
  let firstError: unknown = null;

  try {
    const variantsSchemaContext: ContentVariantsSchemaContext = {
      pillars: pillarNames,
      type,
      tone,
      count,
    };
    const result = await runContentVariants({
      layers: {
        ...baseLayers(),
        brief: `${brief}${referenceContext}`,
        directives: Array.from(
          { length: count },
          (_, index) => VARIATION_DIRECTIVES[index % VARIATION_DIRECTIVES.length],
        ),
      },
      schemaContext: variantsSchemaContext,
      generateStructuredOutput,
    });
    successes = result.variants.map((entry) => ({
      index: entry.variant - 1,
      asset: entry.asset,
    }));
  } catch (error) {
    // Any failure — schema rejection after repair, provider error, a converged
    // batch the model could not differentiate — degrades to the original
    // per-variant fan-out. Slower and dearer, but it is the behaviour that
    // shipped before, so the user still gets three options.
    //
    // A spend cap is the one failure that must NOT fan out: the per-variant
    // retries would each be refused at the gateway, turning one policy refusal
    // into `count` more, and the cap is there to stop exactly that.
    // `isSpendCapError` (not `instanceof`) because the engine wraps the
    // gateway's error in a ContentError, keeping it as `cause`.
    if (isSpendCapError(error)) {
      await prisma.contentBatch.delete({ where: { id: batch.id } }).catch(() => {});
      return toSpendCapResponse(error)!;
    }
    const message = error instanceof Error ? error.message : String(error);
    firstError = error;
    console.warn(
      `[content-batch] batched generation unavailable (${message}) — falling back to per-variant calls`,
    );

    const settled = await Promise.allSettled(
      Array.from({ length: count }, (_, index) => runVariant(index)),
    );
    successes = [];
    failures = [];
    settled.forEach((result, index) => {
      if (result.status === "fulfilled") {
        successes.push({ index, asset: result.value.asset });
      } else {
        if (firstError === null) firstError = result.reason;
        const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
        if (!(result.reason instanceof ContentError)) {
          console.error(`[content-batch] variant ${index + 1} failed:`, msg);
        }
        failures.push({ index, message: msg });
      }
    });
  }

  successes.sort((a, b) => a.index - b.index);

  if (successes.length === 0) {
    await prisma.contentBatch.delete({ where: { id: batch.id } }).catch(() => {});
    const spend = toSpendCapResponse(firstError);
    if (spend) return spend;
    const firstMessage = failures[0]?.message ?? "Batch generation failed";
    if (isProviderBusyError(firstMessage)) {
      return NextResponse.json(
        {
          error: "CONTENT_BATCH_FAILED",
          message:
            "The AI service is busy right now — please wait a moment and retry.",
          detail: firstMessage,
          retryable: true,
          failures,
        },
        { status: 503 },
      );
    }
    return NextResponse.json(
      {
        error: "CONTENT_BATCH_FAILED",
        message: firstMessage,
        failures,
      },
      { status: 502 },
    );
  }

  // Persist each successful variant with the shared batchId (no transaction
  // across the whole batch: partial persistence is the point — one variant
  // failing never kills the others).
  const stored = await Promise.all(
    successes.map(async ({ index, asset }) => {
      const meta =
        referenceAssetId || asset.meta
          ? ({ ...(asset.meta ?? {}), ...(referenceAssetId ? { referenceAssetId } : {}) } as Record<string, string>)
          : undefined;
      const row = await prisma.contentAsset.create({
        data: {
          organizationId,
          businessBrainId: brain.id,
          strategyId: strategy.id,
          batchId: batch.id,
          type: asset.type,
          tone: asset.tone,
          hook: asset.hook,
          body: asset.body,
          why: asset.why,
          pillar: asset.pillar,
          meta: (meta ?? undefined) as unknown as Prisma.InputJsonValue,
          status: "DRAFT",
          evidence: evidence as unknown as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      return { index, assetId: row.id, asset: { ...asset, ...(meta ? { meta } : {}) } };
    }),
  );

  // Keep request order (variation 1, 2, 3) for stable OPTION 01/02/03 display.
  stored.sort((a, b) => a.index - b.index);
  const assets = stored.map(({ assetId, asset }) => ({ assetId, asset }));

  return NextResponse.json(
    {
      batchId: batch.id,
      assets,
      warnings,
      evidence,
      ...(failures.length > 0 ? { failures } : {}),
    },
    { status: 200 },
  );
}
