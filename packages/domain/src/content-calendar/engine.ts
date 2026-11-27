import {
  ContentCalendarRepairSchema,
  makeContentCalendarOutputSchema,
  type CalendarEntry,
  type ContentCalendarOutput,
  type ContentCalendarSchemaContext,
} from "./types";
import {
  CONTENT_PLANNER_SYSTEM_PROMPT,
  buildContentCalendarPrompt,
  buildDeltaRepairPrompt,
  buildFullRepairPrompt,
  type BrokenCalendarEntry,
  type ContentCalendarPromptLayers,
} from "./prompt";

// ─── Content calendar engine ──────────────────────────────────────────────────
// Provider-agnostic (Zod only, mirroring the strategy engine): the caller
// injects a generateStructuredOutput function, usually backed by an
// LLMGateway. Single structured call — the calendar is a mapping task with a
// fixed output shape (30 entries ≈ 6k tokens < the 8192 cap).

/** Matches the signature of LLMGateway.generateStructuredOutput so the gateway
 *  can be passed directly (no adapter needed). */
export type ContentCalendarGenerateStructuredOutput = <T>(
  prompt: string,
  schema: unknown,
) => Promise<T>;

/** A Zod issue reduced to the two fields the repair prompts need. */
interface RepairIssue {
  path: (string | number)[];
  message: string;
}

export class ContentCalendarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContentCalendarError";
  }
}

export interface RunContentCalendarParams {
  /** The month being planned + every evidence layer, validated against the strategy. */
  layers: ContentCalendarPromptLayers;
  /** Strategy context the output is validated against (pillars, platforms, month). */
  schemaContext: ContentCalendarSchemaContext;
  generateStructuredOutput: ContentCalendarGenerateStructuredOutput;
}

export interface ContentCalendarResult {
  /** Validated, structured calendar (one entry per day of the month). */
  calendar: ContentCalendarOutput;
  /** Prerequisite warnings carried through to the stored row. */
  warnings: string[];
}

/** Generate the monthly content calendar. Validates + shapes the LLM output.
 *
 *  30+ entries per call means occasional validation drift (a paraphrased
 *  platform, a miscounted pillar). Rather than failing the whole request, the
 *  engine makes ONE repair attempt, and it picks the cheaper of two shapes:
 *
 *  - **Delta repair** (per-entry failures: bad platform/format/pillar/date)
 *    asks for ONLY the broken entries, tagged by index, and merges them back.
 *    Prompt ≈ 200 tokens against ≈ 3,000 for the original, and the ~25 entries
 *    that were already right are never re-written.
 *  - **Full regeneration** (structural failures: wrong entry count, wrong
 *    per-pillar allocation) cannot be patched entry by entry, so the whole
 *    calendar is returned — but still without the evidence layers, which the
 *    model no longer needs to re-read.
 *
 *  Either way the merged result is validated against the FULL schema, and the
 *  call budget stays at two. A second failure throws (502 at the route) — no
 *  partial persist.
 */
export async function runContentCalendar(
  params: RunContentCalendarParams,
): Promise<ContentCalendarResult> {
  const prompt = [
    CONTENT_PLANNER_SYSTEM_PROMPT,
    "",
    buildContentCalendarPrompt(params.layers),
  ].join("\n");

  // The refinement needs runtime strategy data (pillars, platforms, month),
  // so the output schema is built per-request from the schema context.
  const outputSchema = makeContentCalendarOutputSchema(params.schemaContext);

  let firstFailure: RepairIssue[] | null = null;
  let firstFailureText = "";
  let firstRaw: unknown = null;

  try {
    const raw = await params.generateStructuredOutput(prompt, outputSchema);
    firstRaw = raw;
    const parsed = outputSchema.safeParse(raw);
    if (parsed.success) {
      return { calendar: parsed.data, warnings: params.layers.warnings ?? [] };
    }
    firstFailure = parsed.error.issues;
    firstFailureText = formatIssues(parsed.error.issues);
  } catch (error) {
    // Unparseable / schema-invalid at the gateway, or a provider error: there
    // is no entry list to patch, so this can only take the full-regeneration
    // path.
    firstFailureText = error instanceof Error ? error.message : String(error);
  }

  const broken = firstFailure ? collectBrokenEntries(firstFailure, firstRaw) : null;

  // ─── ONE repair pass: cheapest shape that can actually fix this ──────────
  let repairedRaw: unknown;
  try {
    repairedRaw = broken
      ? await params.generateStructuredOutput(
          buildDeltaRepairPrompt(params.schemaContext, broken),
          ContentCalendarRepairSchema,
        )
      : await params.generateStructuredOutput(
          buildFullRepairPrompt(
            params.schemaContext,
            firstFailureText,
            extractEntries(firstRaw),
          ),
          outputSchema,
        );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ContentCalendarError(`Calendar generation failed: ${message}`);
  }

  const candidate = broken
    ? mergeRepairs(firstRaw, repairedRaw, broken)
    : repairedRaw;

  const repaired = outputSchema.safeParse(candidate);
  if (!repaired.success) {
    throw new ContentCalendarError(
      `Calendar output failed validation (after repair): ${formatIssues(repaired.error.issues)}`,
    );
  }

  return {
    calendar: repaired.data,
    warnings: params.layers.warnings ?? [],
  };
}

/** The `entries` array of a raw model response, or `[]` when unusable. */
function extractEntries(raw: unknown): unknown[] {
  if (typeof raw !== "object" || raw === null) return [];
  const entries = (raw as Record<string, unknown>).entries;
  return Array.isArray(entries) ? entries : [];
}

/**
 * Groups validation issues by the entry they belong to, returning only the
 * entries that need patching — or `null` when at least one issue is structural
 * (`path: ["entries"]`: wrong entry count, wrong per-pillar allocation), which
 * no per-entry patch can fix.
 */
function collectBrokenEntries(
  issues: RepairIssue[],
  raw: unknown,
): BrokenCalendarEntry[] | null {
  const entries = extractEntries(raw);
  if (entries.length === 0) return null;

  const byIndex = new Map<number, string[]>();
  for (const issue of issues) {
    const [collection, index, field] = issue.path;
    if (collection !== "entries" || typeof index !== "number" || typeof field !== "string") {
      // Structural (path ["entries"]) or root-level: needs a full rebuild.
      return null;
    }
    const problems = byIndex.get(index) ?? [];
    problems.push(`${field}: ${issue.message}`);
    byIndex.set(index, problems);
  }

  const broken: BrokenCalendarEntry[] = [];
  for (const [index, problems] of [...byIndex.entries()].sort((a, b) => a[0] - b[0])) {
    const entry = entries[index];
    if (typeof entry !== "object" || entry === null) return null;
    broken.push({ index, entry: entry as Record<string, unknown>, problems });
  }
  return broken.length > 0 ? broken : null;
}

/**
 * Splices the repaired entries into the original array by index. The
 * structural object rules (unique dates, full-month coverage, per-pillar
 * counts) are deliberately NOT re-checked here — a delta patch only ever
 * rewrites the listed fields, so they either still hold or the merged result
 * fails the same full-schema validation below, which is the real gate.
 */
function mergeRepairs(
  raw: unknown,
  repairRaw: unknown,
  broken: BrokenCalendarEntry[],
): { entries: CalendarEntry[] } {
  const entries = extractEntries(raw).map((entry) => entry as CalendarEntry);
  const repair = ContentCalendarRepairSchema.safeParse(repairRaw);
  if (!repair.success) return { entries };

  const wanted = new Set(broken.map((b) => b.index));
  for (const patch of repair.data.entries) {
    if (!wanted.has(patch.index) || patch.index >= entries.length) continue;
    entries[patch.index] = {
      date: patch.date,
      platform: patch.platform,
      pillar: patch.pillar,
      format: patch.format,
      hook: patch.hook,
      why: patch.why,
    };
  }
  return { entries };
}

/** Compact one-line-per-issue Zod error list for the repair prompt. */
function formatIssues(issues: { path: (string | number)[]; message: string }[]): string {
  return issues
    .slice(0, 10)
    .map((issue) => `- ${issue.path.length > 0 ? issue.path.join(".") : "output"}: ${issue.message}`)
    .join("\n");
}
