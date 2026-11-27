import { z } from "zod";
import { AssetTypeSchema, AssetToneSchema } from "./catalog";
import { PublishTargetItemSchema } from "../social/types";

// ─── Canonical types for the Content domain (Features 12 + 13) ───────────────
// Every generated asset shares one core shape: hook + body + why + pillar.
// Type-specific structure lives in the free-form `meta` record (email subject,
// carousel slide count, CTA text) so the catalog stays extensible without a
// migration per type. Validation against the strategy is runtime data — the
// output schemas are built per-request via factories.

// ─── Asset core (the shared shape of every generated asset) ─────────────────

export const ContentAssetCoreSchema = z.object({
  /** Which generator produced this asset (catalog enum). */
  type: AssetTypeSchema,
  /** Which tone shaped the voice (catalog enum). */
  tone: AssetToneSchema,
  /** Scroll-stopping hook or angle, 1-120 chars. */
  hook: z.string().min(1).max(120),
  /** The copy itself, 10-4000 chars, type-appropriate (see TYPE_GUIDANCE). */
  body: z.string().min(10).max(4000),
  /** 1-3 sentences citing strategy/persona/brand-book evidence — never "it's popular". */
  why: z.string().min(10).max(800),
  /** The EXACT strategy pillar name this asset serves. */
  pillar: z.string().min(1),
  /** Type-specific structure (email subject, carousel slides, CTA text…). */
  meta: z
    .record(
      z.union([
        z.string(),
        z.number(),
        z.boolean(),
        z.null(),
        z.array(z.unknown()),
        z.record(z.unknown()),
      ]),
    )
    .optional(),
});

export type ContentAssetCore = z.infer<typeof ContentAssetCoreSchema>;

// ─── Output schemas (factories: strategy context baked in) ───────────────────

/** Strategy facts the output is validated against (exact pillar names). */
export interface ContentSchemaContext {
  /** Pillar names from the APPROVED strategy — assets must cite one exactly. */
  pillars: string[];
}

/** Single-asset context: pillar names plus the exact requested type/tone. */
export interface AssetRequestContext extends ContentSchemaContext {
  /** The requested generator — the returned asset's type must equal it. */
  type: string;
  /** The requested tone — the returned asset's tone must equal it. */
  tone: string;
}

/** Factory-batch context: the pillar names + the exact requested type set. */
export interface ContentFactorySchemaContext extends ContentSchemaContext {
  /** Every type the batch must contain, exactly once each. */
  requestedTypes: string[];
}

/**
 * Builds the single-asset output schema for one request. Zod refinements need
 * runtime strategy data (pillar names + the requested type/tone), so the schema
 * is constructed per-request and enforced via superRefine: the asset's `pillar`
 * must be an exact strategy pillar name, and its `type`/`tone` must match the
 * request exactly.
 */
export function makeContentAssetOutputSchema(
  context: AssetRequestContext,
): z.ZodType<ContentAssetOutput> {
  const { pillars, type, tone } = context;
  const pillarSet = new Set(pillars);

  return z
    .object({
      asset: ContentAssetCoreSchema,
    })
    .superRefine((output, ctx) => {
      const asset = output.asset;
      if (asset.type !== type) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["asset", "type"],
          message: `Asset type "${asset.type}" does not match the requested type "${type}".`,
        });
      }
      if (asset.tone !== tone) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["asset", "tone"],
          message: `Asset tone "${asset.tone}" does not match the requested tone "${tone}".`,
        });
      }
      if (!pillarSet.has(asset.pillar)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["asset", "pillar"],
          message: `Pillar "${asset.pillar}" is not one of the strategy pillars [${pillars.join(", ")}].`,
        });
      }
    });
}

export interface ContentAssetOutput {
  asset: ContentAssetCore;
}

/**
 * Builds the factory-batch output schema for one request. The output is
 * validated per-request against the strategy via superRefine:
 *  (a) every requested type is present EXACTLY once (counted, not just
 *      contained — duplicates and omissions both fail),
 *  (b) no asset of a non-requested type sneaks in,
 *  (c) every asset's `pillar` is an exact strategy pillar name.
 */
export function makeContentFactoryOutputSchema(
  context: ContentFactorySchemaContext,
): z.ZodType<ContentFactoryOutput> {
  const { pillars, requestedTypes } = context;
  const pillarSet = new Set(pillars);
  const requestedSet = new Set<string>(requestedTypes);

  return z
    .object({
      assets: z.array(ContentAssetCoreSchema).min(1).max(12),
    })
    .superRefine((output, ctx) => {
      // (a) each requested type present exactly once + (b) nothing unrequested.
      const counts = new Map<string, number>();
      for (const asset of output.assets) {
        counts.set(asset.type, (counts.get(asset.type) ?? 0) + 1);
      }
      for (const type of requestedSet) {
        const count = counts.get(type) ?? 0;
        if (count === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["assets"],
            message: `Requested type ${type} is missing from the batch.`,
          });
        } else if (count > 1) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["assets"],
            message: `Requested type ${type} appears ${count} times — each requested type must appear exactly once.`,
          });
        }
      }
      for (const [type, count] of counts) {
        if (!requestedSet.has(type)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["assets"],
            message: `Type ${type} was not requested but appears ${count} time(s).`,
          });
        }
      }

      // (c) per-asset pillar membership (exact strategy pillar name).
      for (const [index, asset] of output.assets.entries()) {
        if (!pillarSet.has(asset.pillar)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["assets", index, "pillar"],
            message: `Pillar "${asset.pillar}" is not one of the strategy pillars [${pillars.join(", ")}].`,
          });
        }
      }
    });
}

export interface ContentFactoryOutput {
  assets: ContentAssetCore[];
}

// ─── Variants output (N distinct takes on one brief, one call) ───────────────

/** Context for the batched-variants schema: pillars + the ONE requested type. */
export interface ContentVariantsSchemaContext extends ContentSchemaContext {
  /** The single generator every variant must use. */
  type: string;
  /** The tone every variant must use. */
  tone: string;
  /** How many variants must be returned (2 or 3). */
  count: number;
}

export interface ContentVariantsOutput {
  variants: { variant: number; asset: ContentAssetCore }[];
}

/**
 * Builds the batched-variants output schema.
 *
 * Batching three takes into one call is the whole point: it sends the ~1.4k
 * token evidence stack once instead of three times. The cost of that change is
 * that the model can now satisfy "3 variants" by emitting one asset three
 * times, which looks like a success and reaches the user as three identical
 * options to choose between — strictly worse than the three-call fan-out it
 * replaced, because the user paid one call's cost for one useful asset.
 *
 * So distinctness is enforced, not requested: hooks are compared
 * case-insensitively and two near-identical hooks fail validation, which drops
 * the run into the engine's repair pass with the exact collision named. This is
 * the guard that makes batching safe to ship.
 */
export function makeContentVariantsOutputSchema(
  context: ContentVariantsSchemaContext,
): z.ZodType<ContentVariantsOutput> {
  const { pillars, type, tone, count } = context;
  const pillarSet = new Set(pillars);

  return z
    .object({
      variants: z
        .array(
          z.object({
            variant: z.number().int().min(1).max(count),
            asset: ContentAssetCoreSchema,
          }),
        )
        .min(count)
        .max(count),
    })
    .superRefine((output, ctx) => {
      // Every variant slot 1..count present exactly once.
      const seen = new Set<number>();
      for (const [index, entry] of output.variants.entries()) {
        if (seen.has(entry.variant)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["variants", index, "variant"],
            message: `Variant ${entry.variant} appears more than once — each variant must be numbered exactly once.`,
          });
        }
        seen.add(entry.variant);

        const asset = entry.asset;
        if (asset.type !== type) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["variants", index, "asset", "type"],
            message: `Asset type "${asset.type}" does not match the requested type "${type}".`,
          });
        }
        if (asset.tone !== tone) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["variants", index, "asset", "tone"],
            message: `Asset tone "${asset.tone}" does not match the requested tone "${tone}".`,
          });
        }
        if (!pillarSet.has(asset.pillar)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["variants", index, "asset", "pillar"],
            message: `Pillar "${asset.pillar}" is not one of the strategy pillars [${pillars.join(", ")}].`,
          });
        }
      }
      for (let slot = 1; slot <= count; slot++) {
        if (!seen.has(slot)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["variants"],
            message: `Variant ${slot} is missing — return exactly ${count} variants numbered 1..${count}.`,
          });
        }
      }

      // Distinctness: the whole reason the guard exists.
      const normalize = (hook: string) => hook.trim().toLowerCase();
      for (let i = 0; i < output.variants.length; i++) {
        for (let j = i + 1; j < output.variants.length; j++) {
          const a = normalize(output.variants[i].asset.hook);
          const b = normalize(output.variants[j].asset.hook);
          if (a === b) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["variants", j, "asset", "hook"],
              message: `Variant ${j + 1} repeats variant ${i + 1}'s hook ("${a}"). Each variant needs a genuinely different hook angle — rewrite it.`,
            });
          }
        }
      }
    });
}

// ─── Requests ─────────────────────────────────────────────────────────────────

export const ContentRequestSchema = z
  .object({
    /** Which generator to run (one of the catalog types). */
    type: AssetTypeSchema,
    /** Which tone shapes the voice. */
    tone: AssetToneSchema,
    /** What to write — the campaign brief or message for this asset. */
    brief: z.string().trim().min(3).max(2000),
    /** Optional focus product/service name. */
    productName: z.string().trim().min(1).max(120).optional(),
    /** Optional sale to account for via ContentAsset (Feature 19). */
    publishTargets: z.array(PublishTargetItemSchema).min(0).max(20).optional(),
    organizationId: z.string().trim().min(1).optional(),
  })
  .superRefine((request, ctx) => {
    const seen = new Set<string>();
    for (const [index, target] of (request.publishTargets ?? []).entries()) {
      if (seen.has(target.accountId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["publishTargets", index, "accountId"],
          message: `Account ${target.accountId} is listed more than once — one entry per account.`,
        });
      }
      seen.add(target.accountId);
    }
  });

export type ContentRequest = z.infer<typeof ContentRequestSchema>;

export const ContentFactoryRequestSchema = z
  .object({
    /** The campaign brief the whole batch is generated from. */
    brief: z.string().trim().min(3).max(2000),
    /** Which asset types to generate — 3-12, each exactly once. */
    assets: z.array(AssetTypeSchema).min(3).max(12),
    /** Which tone shapes every asset in the batch. */
    tone: AssetToneSchema,
    /** Optional focus product/service name. */
    productName: z.string().trim().min(1).max(120).optional(),
    organizationId: z.string().trim().min(1).optional(),
  })
  .superRefine((request, ctx) => {
    const seen = new Set<string>();
    for (const [index, type] of request.assets.entries()) {
      if (seen.has(type)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["assets", index],
          message: `Duplicate asset type ${type} — each type appears at most once per batch.`,
        });
      }
      seen.add(type);
    }
  });

export type ContentFactoryRequest = z.infer<typeof ContentFactoryRequestSchema>;

// ─── Evidence trail (Learning Loop) ───────────────────────────────────────────

export const ContentEvidenceSchema = z.object({
  /** The APPROVED strategy this copy maps onto. */
  strategyId: z.string(),
  /** Personas whose pains/goals informed the copy angles. */
  personaIds: z.array(z.string()),
  /** The approved brand book whose voice is the base layer. */
  brandBookId: z.string().optional(),
  /** The tone that shaped the voice. */
  tone: AssetToneSchema,
  /** The type(s) generated in this call. */
  types: z.array(AssetTypeSchema),
});

export type ContentEvidence = z.infer<typeof ContentEvidenceSchema>;
