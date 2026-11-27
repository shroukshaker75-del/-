import { z } from "zod";
import { VideoFormatSchema, VideoTypeSchema } from "../media/catalog";
import { AssetToneSchema } from "../content/catalog";

// ─── Feature 16: Script → Video pipeline types ───────────────────────────────
// One brief → 4 fixed hook variants (a emotional, b curiosity, c controversial,
// d educational) → per-variant scene plan → Veo render. The hook plan is the
// single structured call that also produces each variant's full script, so the
// pipeline creates one ContentAsset (type SCRIPT) per variant without a
// separate copywriter call.

/** The four fixed hook variants (order fixed: a, b, c, d). */
export const HOOK_VARIANTS = [
  { key: "a", hookType: "emotional" },
  { key: "b", hookType: "curiosity" },
  { key: "c", hookType: "controversial" },
  { key: "d", hookType: "educational" },
] as const;

export const HOOK_KEYS = ["a", "b", "c", "d"] as const;
export type HookKey = (typeof HOOK_KEYS)[number];

export const HOOK_TYPES = ["emotional", "curiosity", "controversial", "educational"] as const;
export type HookType = (typeof HOOK_TYPES)[number];

export const HookKeySchema = z.enum(HOOK_KEYS);
export const HookTypeSchema = z.enum(HOOK_TYPES);

/** The hook type each variant key is mandated to have. */
export const MANDATED_HOOK_TYPES: Record<HookKey, HookType> = {
  a: "emotional",
  b: "curiosity",
  c: "controversial",
  d: "educational",
};

// ─── Requests ────────────────────────────────────────────────────────────────

export const VideoProjectRequestSchema = z.object({
  /** Human label for the project. */
  name: z.string().trim().min(1).max(120),
  /** The campaign brief every variant is generated from. */
  brief: z.string().trim().min(3).max(2000),
  /** SHORT (vertical) or LONG (horizontal) — drives Veo aspect + duration. */
  format: VideoFormatSchema,
  /** Which video approach shapes every render (see media/catalog.ts). */
  videoType: VideoTypeSchema,
  organizationId: z.string().trim().min(1).optional(),
});

export type VideoProjectRequest = z.infer<typeof VideoProjectRequestSchema>;

// ─── Hook plan (structured output: 4 variants, one full script each) ─────────

export const VideoHookVariantSchema = z.object({
  /** a | b | c | d */
  key: HookKeySchema,
  /** Must equal the mandated type for this key (a=emotional, …). */
  hookType: HookTypeSchema,
  /** Scroll-stopping hook / first line, ≤120 chars. */
  hook: z.string().min(1).max(120),
  /** The full script body (10-4000 chars, read-aloud narration). */
  script: z.string().min(10).max(4000),
  /** Why this angle works for THIS business (never "it's popular"), ≤300 chars. */
  rationale: z.string().min(3).max(300),
  /** Exact strategy pillar this variant serves (validated per-request). */
  pillar: z.string().min(1),
  /** Tone the script voice is written in. */
  tone: AssetToneSchema,
});

export type VideoHookVariant = z.infer<typeof VideoHookVariantSchema>;

/**
 * Builds the hook-plan output schema for one request. Refinements need the
 * strategy's pillar names, so the schema is constructed per-request:
 *  (a) exactly one variant per key a-d (missing/duplicate keys both fail),
 *  (b) each variant's hookType matches its mandated type,
 *  (c) each pillar is an exact strategy pillar name.
 */
export function makeVideoHookPlanOutputSchema(pillars: string[]): z.ZodType<VideoHookPlanOutput> {
  const pillarSet = new Set(pillars);

  return z
    .object({
      variants: z.array(VideoHookVariantSchema).length(4),
    })
    .superRefine((output, ctx) => {
      const seen = new Set<HookKey>();
      for (const [index, variant] of output.variants.entries()) {
        if (seen.has(variant.key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["variants", index, "key"],
            message: `Duplicate variant key ${variant.key} — every key appears exactly once.`,
          });
        }
        seen.add(variant.key);
        if (variant.hookType !== MANDATED_HOOK_TYPES[variant.key]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["variants", index, "hookType"],
            message: `Variant ${variant.key} must be "${MANDATED_HOOK_TYPES[variant.key]}" (not "${variant.hookType}").`,
          });
        }
        if (!pillarSet.has(variant.pillar)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["variants", index, "pillar"],
            message: `Pillar "${variant.pillar}" is not one of the strategy pillars [${pillars.join(", ")}].`,
          });
        }
      }
      for (const key of HOOK_KEYS) {
        if (!seen.has(key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["variants"],
            message: `Variant ${key} is missing — every variant key a-d is required.`,
          });
        }
      }
    });
}

export interface VideoHookPlanOutput {
  variants: VideoHookVariant[];
}

// ─── Scene plan (structured output: beats the render + future assembly read) ──

export const VideoSceneSchema = z.object({
  /** 0-based scene order. */
  index: z.number().int().min(0).max(9),
  /** Short scene label, ≤60 chars. */
  title: z.string().min(1).max(60),
  /** Target length of this scene in seconds. */
  durationSeconds: z.number().int().min(1).max(30),
  /** What is on screen (subject, action, composition). */
  visual: z.string().min(3).max(500),
  /** The narration/voice for this scene. */
  narration: z.string().min(1).max(500),
  /** On-screen caption text for this beat. */
  caption: z.string().min(1).max(120),
  /** Optional extra on-screen text (brand name, stat, CTA…), ≤120 chars. */
  onScreenText: z.string().min(1).max(120).optional(),
});

export type VideoScene = z.infer<typeof VideoSceneSchema>;

export const ScenePlanSchema = z.object({
  scenes: z.array(VideoSceneSchema).min(3).max(8),
});

export type ScenePlan = z.infer<typeof ScenePlanSchema>;

// ─── Evidence trail (Learning Loop) ──────────────────────────────────────────

export const PipelineEvidenceSchema = z.object({
  /** The APPROVED strategy this pipeline maps onto. */
  strategyId: z.string(),
  /** The approved brand book whose voice shaped the variants. */
  brandBookId: z.string().optional(),
  /** Personas whose pains/goals informed the hook angles. */
  personaIds: z.array(z.string()),
  /** SHORT or LONG — the render format every variant used. */
  format: VideoFormatSchema,
  /** The catalog video type that shaped every render. */
  videoType: VideoTypeSchema,
});

export type PipelineEvidence = z.infer<typeof PipelineEvidenceSchema>;