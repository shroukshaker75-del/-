import { z } from "zod";
import { AssetToneSchema, AssetTypeSchema } from "../content/catalog";

// ─── Feature 18: YouTube URL → Content Factory types ──────────────────────────
// Runs on a COMPLETED SourceVideo: LLM summary → clip pack (3-10 moments with
// full marketing metadata) → ffmpeg 9:16 cuts → channel pack (ContentBatch +
// ContentAsset rows, pillar = derived source topic, strategyId NULL).

/** Lifecycle reflected on the RepurposeProject row (mirrors Prisma RepurposeStatus). */
export const REPURPOSE_STATUSES = ["RUNNING", "COMPLETED", "FAILED"] as const;
export type RepurposeStatus = (typeof REPURPOSE_STATUSES)[number];
export const RepurposeStatusSchema = z.enum(REPURPOSE_STATUSES);

/** Terminal project states — the worker never reruns a finished repurpose. */
export function isRepurposeTerminal(status: string): boolean {
  return status === "COMPLETED" || status === "FAILED";
}

/** Terminal clip states — a cut clip is never re-cut. */
export function isClipTerminal(status: string): boolean {
  return status === "COMPLETED" || status === "FAILED";
}

// ─── Requests ────────────────────────────────────────────────────────────────

/** The 5 explicit Feature 18 channel outputs; the UI preselects these. */
export const REPURPOSE_PRESET_TYPES = [
  "INSTAGRAM_CAROUSEL",
  "LINKEDIN_POST",
  "X_POST",
  "BLOG_POST",
  "NEWSLETTER",
] as const;

export type RepurposePresetType = (typeof REPURPOSE_PRESET_TYPES)[number];

// ─── Omnichannel Multiplier recipes ──────────────────────────────────────────
// Clips (VideoClip rows cut by ffmpeg) are NOT channel-pack asset types — the
// clip count travels separately as `clipCount`. Each recipe maps to real
// backend AssetTypes (each exactly once, 0-12) + a clip count (1-10).

export const REPURPOSE_RECIPES = {
  FULL_OMNICHANNEL: {
    label: "Full Omnichannel Pack",
    clipCount: 4,
    assetTypes: [
      "INSTAGRAM_CAROUSEL",
      "LINKEDIN_ARTICLE",
      "NEWSLETTER",
      "X_THREAD",
      "SEO_BLOG",
      "QUOTE_CARD",
    ],
  },
  SHORTS_ONLY: {
    label: "Shorts Only",
    clipCount: 4,
    assetTypes: [],
  },
  EDITORIAL_ONLY: {
    label: "Editorial Only",
    clipCount: 0,
    assetTypes: ["LINKEDIN_ARTICLE", "NEWSLETTER", "SEO_BLOG"],
  },
  SOCIAL_ONLY: {
    label: "Social Only",
    clipCount: 2,
    assetTypes: ["INSTAGRAM_CAROUSEL", "X_THREAD", "QUOTE_CARD"],
  },
} as const;

export type RepurposeRecipeKey = keyof typeof REPURPOSE_RECIPES;

export const RepurposeRequestSchema = z
  .object({
    /** The COMPLETED SourceVideo to repurpose. */
    sourceVideoId: z.string().trim().min(1),
    /** Channel asset types to generate — 0-12, each exactly once (default: the 5 presets). Empty = clips only. */
    assetTypes: z
      .array(AssetTypeSchema)
      .min(0)
      .max(12)
      .default([...REPURPOSE_PRESET_TYPES]),
    /** How many vertical clips to cut (0 = editorial-only, no clips). */
    clipCount: z.number().int().min(0).max(10).default(4),
    /** Recipe key — when supplied, the server resolves assetTypes + clipCount from it unless explicitly overridden. */
    recipe: z.enum(["FULL_OMNICHANNEL", "SHORTS_ONLY", "EDITORIAL_ONLY", "SOCIAL_ONLY"]).optional(),
    /** Tone that shapes the channel pack (default PROFESSIONAL). */
    tone: AssetToneSchema.default("PROFESSIONAL"),
    organizationId: z.string().trim().min(1).optional(),
  })
  .superRefine((request, ctx) => {
    const seen = new Set<string>();
    for (const [index, type] of request.assetTypes.entries()) {
      if (seen.has(type)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["assetTypes", index],
          message: `Duplicate asset type ${type} — each type appears at most once per pack.`,
        });
      }
      seen.add(type);
    }
  });

export type RepurposeRequest = z.infer<typeof RepurposeRequestSchema>;

// ─── Summary (LLM output, persisted on SourceVideo.summary) ─────────────────

export const RepurposeSummarySchema = z.object({
  /** One-sentence essence of the video, 10-300 chars. */
  oneLiner: z.string().min(10).max(300),
  /** 3-8 standalone value highlights, each ≤180 chars. */
  highlights: z.array(z.string().min(10).max(180)).min(3).max(8),
  /** The derived topic label — becomes the channel-pack pillar, ≤80 chars. */
  topic: z.string().min(2).max(80),
  /** ≤10 searchable keywords, each ≤40 chars. */
  keywords: z.array(z.string().min(2).max(40)).min(0).max(10),
});

export type RepurposeSummary = z.infer<typeof RepurposeSummarySchema>;

// ─── Clip pack (LLM output: 3-10 moments with full marketing metadata) ──────

export const ClipPackItemSchema = z.object({
  /** 0-based clip order. */
  index: z.number().int().min(0),
  /** Clip start in ms within the source video. */
  startMs: z.number().int().min(0),
  /** Clip end in ms within the source video. */
  endMs: z.number().int().min(0),
  /** Short human title, ≤60 chars. */
  title: z.string().min(1).max(60),
  /** Scroll-stopping hook, ≤120 chars. */
  hook: z.string().min(1).max(120),
  /** Full social caption with CTA + hashtags, ≤500 chars. */
  caption: z.string().min(10).max(500),
  /** Publish description (platform-native), ≤300 chars. */
  description: z.string().min(10).max(300),
  /** ≤8 hashtags, each ≤40 chars. */
  hashtags: z.array(z.string().max(40)).min(0).max(8),
});

export type ClipPackItem = z.infer<typeof ClipPackItemSchema>;

export const ClipPackSchema = z.object({
  clips: z.array(ClipPackItemSchema).min(1).max(10),
});

export type ClipPack = z.infer<typeof ClipPackSchema>;

/**
 * Clip-pack schema with the video's real duration baked in: every clip must
 * sit inside [0, durationMs] and span at least one second (the reel floor).
 * Allows 1-10 clips so recipes can request 2 (Social) or 4 (Full) — the prompt
 * asks for exactly `clipCount`, validation stays flexible.
 */
export function makeClipPackOutputSchema(durationMs: number): z.ZodType<ClipPack> {
  return z
    .object({
      clips: z.array(ClipPackItemSchema).min(1).max(10),
    })
    .superRefine((pack, ctx) => {
      for (const [index, clip] of pack.clips.entries()) {
        if (clip.startMs >= clip.endMs) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["clips", index, "startMs"],
            message: `startMs (${clip.startMs}) must be less than endMs (${clip.endMs}).`,
          });
        }
        if (clip.endMs - clip.startMs < 1000) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["clips", index],
            message: "Clips must span at least 1 second.",
          });
        }
        if (clip.startMs < 0 || clip.endMs > durationMs) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["clips", index],
            message: `Clip [${clip.startMs}, ${clip.endMs}] is outside the video duration (0-${durationMs}ms).`,
          });
        }
      }
    });
}

// ─── Evidence ────────────────────────────────────────────────────────────────

/** Evidence trail for a repurpose run (recorded on the project + channel assets). */
export const RepurposeEvidenceSchema = z.object({
  sourceVideoId: z.string().min(1),
  sourceTopic: z.string().min(1),
  tone: AssetToneSchema,
  types: z.array(AssetTypeSchema),
  /** Always false for repurposing — assets derive from the source, not a strategy. */
  strategyId: z.string().optional(),
});

export type RepurposeEvidence = z.infer<typeof RepurposeEvidenceSchema>;