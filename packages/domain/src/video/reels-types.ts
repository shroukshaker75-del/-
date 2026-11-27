import { z } from "zod";

// ─── Feature 17: Existing Video → Reels types ────────────────────────────────
// Source video (upload | YouTube) → Whisper transcript (segments with
// timestamps) → LLM key-moment picker → ffmpeg vertical cuts. Statuses mirror
// the Prisma enums so the worker and API can toggle rows with the same words.

export const SOURCE_VIDEO_KINDS = ["UPLOAD", "YOUTUBE"] as const;
export type SourceVideoKind = (typeof SOURCE_VIDEO_KINDS)[number];
export const SourceVideoKindSchema = z.enum(SOURCE_VIDEO_KINDS);

/** Lifecycle reflected on the SourceVideo row (mirrors Prisma SourceVideoStatus). */
export const SOURCE_VIDEO_STATUSES = [
  "PENDING",
  "DOWNLOADING",
  "INGESTING",
  "TRANSCRIBING",
  "PLANNING",
  "COMPLETED",
  "FAILED",
] as const;
export type SourceVideoStatus = (typeof SOURCE_VIDEO_STATUSES)[number];
export const SourceVideoStatusSchema = z.enum(SOURCE_VIDEO_STATUSES);

/** One reel cut's lifecycle (mirrors Prisma ClipStatus). */
export const CLIP_STATUSES = ["PENDING", "CUTTING", "COMPLETED", "FAILED"] as const;
export type ClipStatus = (typeof CLIP_STATUSES)[number];
export const ClipStatusSchema = z.enum(CLIP_STATUSES);

// ─── Requests ────────────────────────────────────────────────────────────────

export const SourceVideoRequestSchema = z
  .object({
    /** UPLOAD (multipart file) or YOUTUBE (url). */
    kind: SourceVideoKindSchema,
    /** YouTube URL — required when kind is YOUTUBE. */
    url: z.string().trim().url().optional(),
    organizationId: z.string().trim().min(1).optional(),
  })
  .superRefine((request, ctx) => {
    if (request.kind === "YOUTUBE" && !request.url) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["url"],
        message: "A YouTube URL is required when kind is YOUTUBE.",
      });
    }
  });

export type SourceVideoRequest = z.infer<typeof SourceVideoRequestSchema>;

/** A YouTube URL is only trusted when it points at youtube.com / youtu.be. */
export function isTrustedYouTubeUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "youtube.com" ||
      host === "www.youtube.com" ||
      host === "m.youtube.com" ||
      host === "youtu.be" ||
      host.endsWith(".youtube.com")
    );
  } catch {
    return false;
  }
}

// ─── Transcript (Whisper output, persisted as evidence) ──────────────────────

export const TranscriptSegmentSchema = z.object({
  /** 0-based segment order. */
  index: z.number().int().min(0),
  /** Segment start in ms within the source video. */
  startMs: z.number().int().min(0),
  /** Segment end in ms within the source video. */
  endMs: z.number().int().min(0),
  /** Transcribed words. */
  text: z.string().min(1).max(2000),
});

export type TranscriptSegment = z.infer<typeof TranscriptSegmentSchema>;

export const TranscriptSchema = z.array(TranscriptSegmentSchema).min(1).max(4000);
export type Transcript = z.infer<typeof TranscriptSchema>;

// ─── Key moments (LLM picker output: which slices become reels) ──────────────

export const KeyMomentSchema = z.object({
  /** 0-based clip order. */
  index: z.number().int().min(0),
  /** Clip start in ms within the source video. */
  startMs: z.number().int().min(0),
  /** Clip end in ms within the source video. */
  endMs: z.number().int().min(0),
  /** Short human title, ≤60 chars. */
  title: z.string().min(1).max(60),
  /** Reel hook/caption, ≤120 chars. */
  hook: z.string().min(1).max(120),
  /** Full caption text for the future caption-burn step, ≤200 chars. */
  caption: z.string().min(1).max(200),
});

export type KeyMoment = z.infer<typeof KeyMomentSchema>;

export const KeyMomentsPlanSchema = z.object({
  segments: z.array(KeyMomentSchema).min(3).max(4),
});

export type KeyMomentsPlan = z.infer<typeof KeyMomentsPlanSchema>;

/**
 * Key-moment schema with the video's real duration baked in: every clip must
 * sit inside [0, durationMs] and span at least one second (reel floor).
 */
export function makeKeyMomentsPlanOutputSchema(durationMs: number): z.ZodType<KeyMomentsPlan> {
  return z
    .object({
      segments: z.array(KeyMomentSchema).min(3).max(4),
    })
    .superRefine((plan, ctx) => {
      for (const [index, segment] of plan.segments.entries()) {
        if (segment.startMs >= segment.endMs) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["segments", index, "startMs"],
            message: `startMs (${segment.startMs}) must be less than endMs (${segment.endMs}).`,
          });
        }
        if (segment.endMs - segment.startMs < 1000) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["segments", index],
            message: "Clips must span at least 1 second.",
          });
        }
        if (segment.startMs < 0 || segment.endMs > durationMs) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["segments", index],
            message: `Clip [${segment.startMs}, ${segment.endMs}] is outside the video duration (0-${durationMs}ms).`,
          });
        }
      }
    });
}