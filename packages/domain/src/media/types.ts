import { z } from "zod";
import {
  ImageTypeSchema,
  REQUIRES_SOURCE,
  VideoFormatSchema,
  VideoTypeSchema,
} from "./catalog";

// ─── Canonical types for the Media domain (Features 14 + 15) ────────────────
// Image generation is synchronous; video runs through the worker. The two
// request schemas carry the catalog type plus the user brief/product, and
// superRefine encodes the per-type rules: photo types require a source
// upload, graphic types require a brief.

// ─── Requests ────────────────────────────────────────────────────────────────

/** Which image backend to route a generation through. */
export const MediaImageProviderSchema = z.enum(["gemini", "pollinations"]);

export type MediaImageProvider = z.infer<typeof MediaImageProviderSchema>;

/** Human-friendly labels for the image providers (client-safe). */
export const MEDIA_IMAGE_PROVIDER_LABELS: Record<MediaImageProvider, string> = {
  gemini: "Gemini (Nano Banana free tier)",
  pollinations: "Pollinations.ai (FLUX.1 Schnell)",
};

export const MediaImageRequestSchema = z
  .object({
    /** Which image generator to run (one of the 15 catalog types). */
    type: ImageTypeSchema,
    /** Which free image backend to route through (defaults to Gemini). */
    provider: MediaImageProviderSchema.default("gemini"),
    /** Optional provider-specific model override (e.g. a Nano Banana variant). */
    model: z.string().trim().min(1).max(120).optional(),
    /** What to render — required for social graphics, optional for photo types. */
    brief: z.string().trim().min(3).max(2000).optional(),
    /** Optional user-supplied creative direction appended to the prompt. */
    instructions: z.string().trim().min(1).max(500).optional(),
    /** The uploaded product photo photo types are generated from. */
    sourceImageId: z.string().min(1).optional(),
    /** Optional focus product/service name. */
    productName: z.string().trim().min(1).max(120).optional(),
    organizationId: z.string().trim().min(1).optional(),
  })
  .superRefine((request, ctx) => {
    if (REQUIRES_SOURCE[request.type] && !request.sourceImageId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sourceImageId"],
        message:
          "Product photo types require a source image (upload a product photo first).",
      });
    }
    if (!REQUIRES_SOURCE[request.type] && !request.brief) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["brief"],
        message: "Social graphics require a brief.",
      });
    }
  });

export type MediaImageRequest = z.infer<typeof MediaImageRequestSchema>;

export const MediaVideoRequestSchema = z.object({
  /** Which video generator to run (one of the 11 catalog types). */
  type: VideoTypeSchema,
  /** SHORT (vertical) or LONG (horizontal). */
  format: VideoFormatSchema,
  /** What the video must show/say. */
  brief: z.string().trim().min(3).max(2000),
  /** Optional focus product/service name. */
  productName: z.string().trim().min(1).max(120).optional(),
  organizationId: z.string().trim().min(1).optional(),
});

export type MediaVideoRequest = z.infer<typeof MediaVideoRequestSchema>;

// ─── Evidence trail (Learning Loop) ─────────────────────────────────────────

export const MediaEvidenceSchema = z.object({
  /** The APPROVED strategy this media maps onto. */
  strategyId: z.string(),
  /** The approved brand book whose visual identity shaped the asset. */
  brandBookId: z.string().optional(),
  /** Personas whose pains/goals informed the visual angles. */
  personaIds: z.array(z.string()),
  /** IMAGE or VIDEO. */
  kind: z.enum(["IMAGE", "VIDEO"]),
  /** The catalog type generated in this call. */
  type: z.string(),
});

export type MediaEvidence = z.infer<typeof MediaEvidenceSchema>;
