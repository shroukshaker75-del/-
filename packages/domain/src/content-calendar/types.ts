import { z } from "zod";
import { MonthSchema, monthDays, parseShareToNumber } from "../month";

// ─── Canonical types for the Content Calendar ────────────────────────────────
// Turns the APPROVED marketing strategy into an executable monthly plan: one
// entry per day, each mapped onto a strategy pillar (exact name + format) and
// an allowed platform. Validation against the strategy is runtime data — the
// output schema is built per-request via a factory.

// ─── Calendar entry ───────────────────────────────────────────────────────────

export const CalendarEntrySchema = z.object({
  /** Day this entry is published, "YYYY-MM-DD". */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Must be YYYY-MM-DD"),
  /** Where this entry runs — must be an allowed platform for the org. */
  platform: z.string().min(1),
  /** Strategy pillar this entry serves (exact strategy string). */
  pillar: z.string().min(1),
  /** Format from this pillar's formats[] list. */
  format: z.string().min(1),
  /** Scroll-stopping hook or angle, 1-120 chars. */
  hook: z.string().min(1).max(120),
  /** 1-3 sentences citing strategy/persona/history evidence — never "it's popular". */
  why: z.string().min(10).max(400),
});

export type CalendarEntry = z.infer<typeof CalendarEntrySchema>;

// ─── Output schema (factory: strategy context baked in) ──────────────────────

/** Strategy facts the calendar is validated against (pillar names + formats,
 *  pillar shares, allowed platforms and the requested month). */
export interface ContentCalendarSchemaContext {
  /** The month being planned, "YYYY-MM". */
  month: string;
  /** Strategy pillars: name, share (e.g. "40%") and allowed formats. */
  pillars: Array<{ pillar: string; share: string; formats: string[] }>;
  /** Allowed platforms: strategy channels ∪ persona platforms. */
  allowedPlatforms: string[];
}

/**
 * Builds the calendar output schema for one request. Zod refinements need
 * runtime strategy data (pillar names, shares, platforms, month), so the
 * schema is constructed per-request and enforced via superRefine:
 *  (a) unique dates, (b) dates within the requested month, (c) pillar ∈
 *  strategy pillars, (d) format ∈ that pillar's formats, (e) platform ∈
 *  allowed platforms, (f) per-pillar entry count matches share% ±1,
 *  (g) one entry per day — the calendar covers the full month.
 *
 * Platforms are canonicalized during parsing: the model sometimes paraphrases
 * an allowed platform ("Meta / Instagram" for the strategy channel "Paid
 * Social (Meta / Instagram)"). A paraphrase that unambiguously maps to
 * exactly one allowed platform is rewritten to that platform; anything
 * unmatched or ambiguous keeps its original value and fails the membership
 * check (genuinely invented platforms are never silently accepted).
 */
export function makeContentCalendarOutputSchema(
  context: ContentCalendarSchemaContext,
): z.ZodType<ContentCalendarOutput> {
  const { month, pillars, allowedPlatforms } = context;
  const pillarByName = new Map(pillars.map((p) => [p.pillar, p]));
  const canonicalPlatform = makePlatformCanonicalizer(allowedPlatforms);
  const platformSet = new Set(allowedPlatforms.map((p) => p.toLowerCase()));
  const validDates = new Set(monthDays(month));

  const EntrySchema = CalendarEntrySchema.extend({
    platform: z
      .string()
      .min(1)
      .transform((platform) => canonicalPlatform(platform)),
  });

  return z
    .object({
      entries: z.array(EntrySchema).min(15).max(31),
    })
    .superRefine((output, ctx) => {
      // (g) full-month coverage — exactly one entry per day of the month.
      const totalDays = validDates.size;
      if (output.entries.length !== totalDays) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["entries"],
          message: `Month ${month} has ${totalDays} days but the calendar has ${output.entries.length} entries — exactly one entry per day is required.`,
        });
      }

      const seenDates = new Set<string>();

      for (const [index, entry] of output.entries.entries()) {
        // (a) unique dates — one entry per day, no doubles.
        if (seenDates.has(entry.date)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["entries", index, "date"],
            message: `Duplicate date ${entry.date} — each day appears once.`,
          });
        }
        seenDates.add(entry.date);

        // (b) every date is a real day of the requested month.
        if (!validDates.has(entry.date)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["entries", index, "date"],
            message: `Date ${entry.date} is not a day of ${month}.`,
          });
        }

        // (c) pillar must be a strategy pillar (exact string).
        const pillar = pillarByName.get(entry.pillar);
        if (!pillar) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["entries", index, "pillar"],
            message: `Pillar "${entry.pillar}" is not one of the strategy pillars [${pillars.map((p) => p.pillar).join(", ")}].`,
          });
          continue;
        }

        // (d) format must come from that pillar's formats[].
        if (!pillar.formats.includes(entry.format)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["entries", index, "format"],
            message: `Format "${entry.format}" is not one of pillar "${pillar.pillar}" formats [${pillar.formats.join(", ")}].`,
          });
        }

        // (e) platform must be allowed (strategy channels ∪ persona platforms).
        if (!platformSet.has(entry.platform.toLowerCase())) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["entries", index, "platform"],
            message: `Platform "${entry.platform}" is not one of the allowed platforms [${allowedPlatforms.join(", ")}].`,
          });
        }
      }

      // (f) per-pillar entry counts match share% of total within ±1.
      const total = output.entries.length;
      const counts = new Map<string, number>();
      for (const entry of output.entries) {
        counts.set(entry.pillar, (counts.get(entry.pillar) ?? 0) + 1);
      }
      for (const pillar of pillars) {
        const shareNumber = parseShareToNumber(pillar.share);
        const count = counts.get(pillar.pillar) ?? 0;
        const target = (shareNumber / 100) * total;
        if (Math.abs(count - target) > 1 + 1e-9) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["entries"],
            message: `Pillar "${pillar.pillar}" has ${count} entries but its ${pillar.share} share of ${total} entries requires ${Math.round(target)} (±1).`,
          });
        }
      }
    });
}

export interface ContentCalendarOutput {
  entries: CalendarEntry[];
}

/** Validated calendar output type (what the factory schema parses into). */
export type ContentCalendar = ContentCalendarOutput;

// ─── Repair output (delta pass) ──────────────────────────────────────────────

/**
 * Shape of the delta repair pass: only the broken entries, each carrying the
 * index it replaces. Validated on its own (a repair that drops an entry or
 * returns junk is caught here, not after the merge) and then merged back into
 * the original array by index.
 */
export const ContentCalendarRepairSchema = z.object({
  entries: z
    .array(
      z.object({
        /** Index of the entry in the original `entries` array being replaced. */
        index: z.number().int().nonnegative(),
        date: CalendarEntrySchema.shape.date,
        platform: z.string().min(1),
        pillar: z.string().min(1),
        format: z.string().min(1),
        hook: z.string().min(1).max(120),
        why: z.string().min(10).max(400),
      }),
    )
    .min(1),
});

export type ContentCalendarRepair = z.infer<typeof ContentCalendarRepairSchema>;

// ─── Request ──────────────────────────────────────────────────────────────────

export const ContentCalendarRequestSchema = z.object({
  /** Which month to plan, "YYYY-MM". Defaults to the current month. */
  month: MonthSchema.optional(),
  organizationId: z.string().trim().min(1).optional(),
});

export type ContentCalendarRequest = z.infer<typeof ContentCalendarRequestSchema>;

// ─── Evidence trail (Learning Loop) ───────────────────────────────────────────

export const ContentCalendarEvidenceSchema = z.object({
  /** The APPROVED strategy this calendar maps onto. */
  strategyId: z.string(),
  /** Personas whose platforms informed the allowed platform list. */
  personaIds: z.array(z.string()),
  /** The approved brand book whose voice/tone the entries follow. */
  brandBookId: z.string().optional(),
  /** Which month was planned. */
  month: z.string(),
});

export type ContentCalendarEvidence = z.infer<typeof ContentCalendarEvidenceSchema>;

// ─── Platform canonicalization ────────────────────────────────────────────────

/** Loose token form of a platform name for matching: "Paid Social (Meta /
 *  Instagram)" → "paid social meta instagram". */
function platformTokens(platform: string): string[] {
  return platform
    .toLowerCase()
    .replace(/[()[\]/,·&>-]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1 && !["the", "and", "or"].includes(token));
}

/**
 * Builds a paraphrase → exact-platform canonicalizer. A model paraphrase maps
 * to an allowed platform only when unambiguous: its tokens are a subset of
 * exactly one allowed platform's tokens — single-token paraphrases included,
 * empty token lists never match. Ambiguous or invented platforms ("TikTok"
 * for an org with no TikTok presence) stay unmatched.
 */
function makePlatformCanonicalizer(allowedPlatforms: string[]): (input: string) => string {
  const exact = new Map(allowedPlatforms.map((p) => [p.toLowerCase(), p]));
  const tokenSets = allowedPlatforms.map((p) => ({ platform: p, tokens: new Set(platformTokens(p)) }));

  return (input: string): string => {
    const exactMatch = exact.get(input.toLowerCase());
    if (exactMatch) return exactMatch;

    const inputTokens = platformTokens(input);
    if (inputTokens.length === 0) return input;

    // Subset match: every input token appears in the allowed platform's
    // tokens (a single unambiguous token counts; empty token sets never
    // match). A subset of 2+ platforms is ambiguous → input unchanged.
    const matches = tokenSets.filter(
      ({ tokens }) => tokens.size > 0 && inputTokens.every((token) => tokens.has(token)),
    );
    if (matches.length === 1) return matches[0].platform;
    return input;
  };
}
