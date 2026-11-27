import {
  capPromptText,
  sanitizePromptArray,
  sanitizePromptField,
} from "../prompt-utils";
import { monthDays, parseShareToNumber } from "../month";
import type { ContentCalendarSchemaContext } from "./types";

// ─── Content calendar prompt builder ─────────────────────────────────────────
// Content here is promptware, not logic: it shapes the LLM's answer. The
// engine in engine.ts owns all validation afterwards — every constraint stated
// below (pillar names, formats, platforms, share math, unique dates) is
// enforced by the Zod refinement, trust but verify.

export const CONTENT_PLANNER_SYSTEM_PROMPT =
  "You are a senior content strategist with 15+ years of experience planning " +
  "monthly content calendars for small and medium businesses. You plan " +
  "BOTTOM-UP from evidence: the approved marketing strategy's content pillars, " +
  "customer personas, brand voice and past performance — never from generic " +
  "playbooks. Every entry must cite the evidence behind it. Never say " +
  "'it's popular' — say WHO this reaches, WHICH strategy pillar it serves and " +
  "WHAT the business's own data shows. You invent nothing: pillars, formats " +
  "and platforms come only from the provided strategy. BREVITY IS MANDATORY: " +
  "every `why` is 1-3 sentences; every `hook` is one line under 120 " +
  "characters.";

/** Every evidence layer the calendar is planned from, sanitized + capped. */
export interface ContentCalendarPromptLayers {
  brain?: unknown;
  strategy?: unknown;
  personas?: unknown;
  brandBook?: unknown;
  history?: unknown;
  warnings?: string[];
  /** The month being planned, "YYYY-MM". */
  month: string;
  /** Allowed platforms (strategy channels ∪ persona platforms). */
  allowedPlatforms: string[];
}

export function buildContentCalendarPrompt(layers: ContentCalendarPromptLayers): string {
  const days = monthDays(layers.month);
  const brainCtx = serializeBrain(layers.brain);
  const strategyCtx = serializeStrategy(layers.strategy);
  const personaCtx = serializePersonas(layers.personas);
  const brandCtx = serializeBrandBook(layers.brandBook);
  const historyCtx = serializeHistory(layers.history);

  const shareLines = pillarSummaries(layers.strategy, layers.month).map(
    (p) => `- ${p.pillar}: EXACTLY ${p.exactCount} entries (share ${p.share}) — formats: ${p.formats.join(", ")}`,
  );

  const sections: string[] = [];
  if (brainCtx !== "(none provided)") {
    sections.push("=== BUSINESS CONTEXT ===", brainCtx, "");
  }
  if (strategyCtx !== "(none)") {
    sections.push("=== APPROVED MARKETING STRATEGY ===", strategyCtx, "");
  }
  if (personaCtx !== "(none)") {
    sections.push("=== CUSTOMER PERSONAS ===", personaCtx, "");
  }
  if (brandCtx !== "(none)") {
    sections.push("=== APPROVED BRAND BOOK ===", brandCtx, "");
  }
  if (historyCtx !== "(none)") {
    sections.push("=== MARKETING HISTORY ===", historyCtx, "");
  }
  if (layers.warnings && layers.warnings.length > 0) {
    sections.push(
      "=== PREREQUISITE WARNINGS ===",
      layers.warnings.map((w) => `- ${w}`).join("\n"),
      "",
    );
  }
  sections.push(
    `Plan ${layers.month}.`,
    "",
    "=== YOUR TASK ===",
    `Plan ${layers.month}: one content entry per day for all ${days.length} days ` +
      `(${days[0]} through ${days[days.length - 1]}), each serving exactly one ` +
      "strategy pillar.",
    "",
    "Entry counts per pillar are EXACT (largest-remainder allocation of the",
    "strategy shares — do not deviate):",
    ...shareLines,
    "",
    "Rules:",
    `- Every entry's "pillar" is the EXACT pillar name from the strategy above.`,
    `- Every entry's "format" comes from that pillar's formats list.`,
    `- Every entry's "platform" is copied VERBATIM from this list — do not`,
    `  paraphrase, shorten or rename: ${layers.allowedPlatforms.join(" | ")}.`,
    "- Dates are unique and every date is a real day of the month.",
    "- `hook` is the scroll-stopper (max 120 chars); `why` cites strategy,",
    "  persona or history evidence (1-3 sentences) — never 'it's popular'.",
    "- Sequence entries so campaigns/buildup flow across the month; vary",
    "  formats within each pillar.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences. The JSON must " +
      "have EXACTLY these keys:",
    [
      "{",
      '  "entries": [',
      '    { "date": "YYYY-MM-DD", "platform": "<string>", "pillar": "<exact strategy pillar>", "format": "<one of that pillar formats>", "hook": "<string, 1-120 chars>", "why": "<string, 1-3 sentences>" }',
      "  ]",
      "}",
    ].join("\n"),
  );

  return sections.join("\n");
}

// ─── Delta repair prompt ─────────────────────────────────────────────────────

/** One entry that failed validation, plus why. */
export interface BrokenCalendarEntry {
  index: number;
  entry: Record<string, unknown>;
  problems: string[];
}

/**
 * Rules-only constraint block, stripped of the evidence layers. Shared by both
 * repair shapes (delta and full): once the creative writing is done, fixing a
 * bad platform/format/pillar is a lookup against the strategy, not a
 * re-read of the business brain, personas and history. Dropping those layers
 * is what makes the retry cheap — the delta prompt is ~200 tokens against
 * ~3,000 for the original.
 */
function repairConstraintBlock(context: ContentCalendarSchemaContext): string {
  const pillarLines = context.pillars.map(
    (p) => `- ${p.pillar}: ${p.share} → EXACTLY ${expectedCount(p.share, monthDays(context.month).length)} entries, formats: ${p.formats.join(" | ")}`,
  );
  return [
    "Rules (unchanged from the original brief):",
    `- Every "pillar" is EXACTLY one of: ${context.pillars.map((p) => p.pillar).join(" | ")}.`,
    `- Every "format" comes from that pillar's formats list.`,
    `- Every "platform" is copied VERBATIM from: ${context.allowedPlatforms.join(" | ")}.`,
    `- Every "date" is a unique YYYY-MM-DD that is a real day of ${context.month}.`,
    `- "hook" is max 120 chars; "why" is 1-3 sentences citing evidence.`,
    "",
    "Target entry counts per pillar:",
    ...pillarLines,
  ].join("\n");
}

/** Largest-remainder count for one pillar, mirroring `pillarSummaries`. */
function expectedCount(share: string, totalDays: number): number {
  return Math.round((parseShareToNumber(share) / 100) * totalDays);
}

/**
 * Prompt for the delta repair: returns ONLY the broken entries, each tagged
 * with the `index` it replaces. Every other entry is kept verbatim from the
 * first attempt, so the model never re-writes the 25+ entries that were
 * already right.
 */
export function buildDeltaRepairPrompt(
  context: ContentCalendarSchemaContext,
  broken: BrokenCalendarEntry[],
): string {
  const cases = broken.map(({ index, entry, problems }) =>
    [
      `--- entry ${index} ---`,
      ...problems.map((problem) => `problem: ${problem}`),
      `current: ${JSON.stringify(entry)}`,
    ].join("\n"),
  );

  return [
    `A content calendar was generated and ${broken.length} of its entries failed validation.`,
    "The other entries are already correct and will be kept EXACTLY as they are.",
    "",
    "=== YOUR TASK ===",
    "Return ONLY the broken entries below, corrected. Keep every field that is",
    "not listed as a problem byte-identical — you are patching, not rewriting.",
    "",
    repairConstraintBlock(context),
    "",
    "=== BROKEN ENTRIES ===",
    ...cases,
    "",
    "=== OUTPUT FORMAT ===",
    "Respond with STRICT JSON only. No markdown, no code fences. Return an object",
    'with one key, "entries", holding ONLY the corrected entries above, each',
    'carrying its "index" so it can be placed back:',
    '{ "entries": [ { "index": 0, "date": "YYYY-MM-DD", "platform": "<verbatim allowed platform>", "pillar": "<exact pillar>", "format": "<that pillar\'s format>", "hook": "<max 120 chars>", "why": "<1-3 sentences>" } ] }',
    "Do not apologize, explain, or return any entry that was not listed above.",
  ].join("\n");
}

/**
 * Prompt for the full regeneration, used when the failure is structural (wrong
 * number of entries, wrong per-pillar counts) and cannot be patched entry by
 * entry. Still evidence-free: the failure is about allocation, and the model
 * is asked to redistribute rather than re-research.
 */
export function buildFullRepairPrompt(
  context: ContentCalendarSchemaContext,
  failure: string,
  previousEntries: unknown,
): string {
  return [
    "A content calendar was generated and failed validation.",
    "",
    "=== YOUR TASK ===",
    "Return the FULL corrected calendar. Keep the hooks, dates and rationales from",
    "your previous attempt wherever they were valid — only fix what the failure",
    "below requires.",
    "",
    repairConstraintBlock(context),
    "",
    "=== PREVIOUS FAILURE ===",
    failure,
    "",
    "=== YOUR PREVIOUS ATTEMPT (fix the problems, keep the rest) ===",
    JSON.stringify(previousEntries),
    "",
    "=== OUTPUT FORMAT ===",
    "Respond with STRICT JSON only. No markdown, no code fences. The JSON must " +
      "have EXACTLY these keys:",
    "{",
    '  "entries": [',
    '    { "date": "YYYY-MM-DD", "platform": "<string>", "pillar": "<exact strategy pillar>", "format": "<one of that pillar formats>", "hook": "<string, 1-120 chars>", "why": "<string, 1-3 sentences>" }',
    "  ]",
    "}",
    "Do not apologize or explain.",
  ].join("\n");
}

// ─── Evidence serializers (defensive, capped) ─────────────────────────────────

function serializeBrain(brain: unknown): string {
  if (typeof brain !== "object" || brain === null) return "(none provided)";
  const record = brain as Record<string, unknown>;
  const lines: string[] = [];
  const businessName = sanitizePromptField(record.businessName as string | undefined);
  const industry = sanitizePromptField(record.industry as string | undefined);
  const description = sanitizePromptField(record.businessDescription as string | undefined);
  const goalDesc = sanitizePromptField(record.primaryGoalDescription as string | undefined);
  const primaryGoal = sanitizePromptField(record.primaryGoal as string | undefined);
  if (businessName) lines.push(`Business name: ${businessName}`);
  if (industry) lines.push(`Industry: ${industry}`);
  if (description) lines.push(`Business description: ${description}`);
  if (primaryGoal) lines.push(`Primary goal: ${primaryGoal.replaceAll("_", " ").toLowerCase()}`);
  if (goalDesc) lines.push(`Goal detail: ${goalDesc}`);
  return lines.length > 0 ? lines.join("\n") : "(none provided)";
}

function serializeStrategy(strategy: unknown): string {
  if (typeof strategy !== "object" || strategy === null) return "(none)";
  const record = strategy as Record<string, unknown>;

  const lines: string[] = [];
  if (record.objective && typeof record.objective === "object") {
    const objective = record.objective as Record<string, unknown>;
    const statement = sanitizePromptField(objective.statement as string | undefined);
    if (statement) lines.push(`Objective: ${statement}`);
  }
  if (Array.isArray(record.channels)) {
    const channels = record.channels
      .slice(0, 8)
      .map((channel) =>
        channel && typeof channel === "object"
          ? sanitizePromptField((channel as Record<string, unknown>).channel as string | undefined)
          : null,
      )
      .filter((c): c is string => c !== null);
    if (channels.length > 0) lines.push(`Channels: ${channels.join(", ")}`);
  }
  if (Array.isArray(record.contentPillars)) {
    lines.push("Content pillars (the calendar is built from these):");
    for (const pillar of record.contentPillars.slice(0, 5)) {
      if (pillar === null || typeof pillar !== "object") continue;
      const p = pillar as Record<string, unknown>;
      const name = sanitizePromptField(p.pillar as string | undefined);
      if (!name) continue;
      const description = sanitizePromptField(p.description as string | undefined) ?? "";
      const formats = sanitizePromptArray(p.formats, 5);
      const share = sanitizePromptField(p.share as string | undefined) ?? "";
      lines.push(
        `- Pillar "${name}" (share ${share}): ${description}${formats.length > 0 ? ` Formats: ${formats.join(", ")}` : ""}`,
      );
    }
  }
  if (Array.isArray(record.campaigns)) {
    const campaigns = record.campaigns
      .slice(0, 4)
      .map((campaign) =>
        campaign && typeof campaign === "object"
          ? sanitizePromptField((campaign as Record<string, unknown>).name as string | undefined)
          : null,
      )
      .filter((c): c is string => c !== null);
    if (campaigns.length > 0) lines.push(`Campaigns to weave in: ${campaigns.join(", ")}`);
  }
  return lines.length > 0 ? capPromptText(lines.join("\n"), 3500) : "(none)";
}

function serializePersonas(personas: unknown): string {
  if (!Array.isArray(personas)) return "(none)";
  const lines: string[] = [];
  for (const persona of personas.slice(0, 6)) {
    if (persona === null || typeof persona !== "object") continue;
    const p = persona as Record<string, unknown>;
    const name = sanitizePromptField(p.name as string | undefined);
    if (!name) continue;
    const parts: string[] = [];
    const pains = sanitizePromptArray(p.pains, 3);
    if (pains.length > 0) parts.push(`pains: ${pains.join(", ")}`);
    const goals = sanitizePromptArray(p.goals, 3);
    if (goals.length > 0) parts.push(`goals: ${goals.join(", ")}`);
    const platforms = sanitizePromptArray(p.platforms, 4);
    if (platforms.length > 0) parts.push(`lives on: ${platforms.join(", ")}`);
    if (typeof p.buyingBehavior === "string" && p.buyingBehavior) {
      parts.push(sanitizePromptField(p.buyingBehavior) ?? "");
    }
    lines.push(`Persona "${name}" — ${parts.join("; ")}`);
  }
  return lines.length > 0 ? lines.join("\n") : "(none)";
}

function serializeBrandBook(book: unknown): string {
  if (typeof book !== "object" || book === null) return "(none)";
  const record = book as Record<string, unknown>;
  const lines: string[] = [];
  if (typeof record.voice === "string" && record.voice) lines.push(`Voice: ${record.voice}`);
  if (typeof record.tone === "string" && record.tone) lines.push(`Tone: ${record.tone}`);
  const dos = sanitizePromptArray(record.dos, 5);
  if (dos.length > 0) lines.push(`Do: ${dos.join("; ")}`);
  const donts = sanitizePromptArray(record.donts, 5);
  if (donts.length > 0) lines.push(`Don't: ${donts.join("; ")}`);
  return lines.length > 0 ? lines.join("\n") : "(none)";
}

function serializeHistory(history: unknown): string {
  if (!Array.isArray(history)) return "(none)";
  const lines: string[] = [];
  for (const entry of history.slice(0, 6)) {
    if (entry === null || typeof entry !== "object") continue;
    const h = entry as Record<string, unknown>;
    const title = sanitizePromptField(h.title as string | undefined);
    if (!title) continue;
    const type = typeof h.type === "string" ? h.type.toLowerCase() : "campaign";
    const metrics =
      h.metrics && typeof h.metrics === "object"
        ? Object.entries(h.metrics as Record<string, unknown>)
            .map(([key, value]) => `${key}=${value}`)
            .join(", ")
        : "";
    lines.push(`${type} "${title}"${metrics ? ` (${metrics})` : ""}`);
  }
  return lines.length > 0 ? lines.join("\n") : "(none)";
}

// ─── Share math (guidance only; the Zod refinement enforces) ──────────────────

interface PillarSummary {
  pillar: string;
  share: string;
  formats: string[];
  exactCount: number;
}

/**
 * Deterministic entry allocation per pillar: largest-remainder method on the
 * strategy shares, always summing to the month's day count. E.g. 30%/30%/40%
 * over 31 days → 9 + 9 + 13 = 31. The Zod refinement's ±1 tolerance still
 * guards the model's output; this gives it exact targets instead of asking
 * it to compute "30% of 31".
 */
function pillarSummaries(strategy: unknown, month: string): PillarSummary[] {
  if (typeof strategy !== "object" || strategy === null) return [];
  const record = strategy as Record<string, unknown>;
  if (!Array.isArray(record.contentPillars)) return [];
  const total = monthDays(month).length;
  const summaries: PillarSummary[] = [];
  for (const pillar of record.contentPillars.slice(0, 5)) {
    if (pillar === null || typeof pillar !== "object") continue;
    const p = pillar as Record<string, unknown>;
    const name = sanitizePromptField(p.pillar as string | undefined);
    const share = sanitizePromptField(p.share as string | undefined) ?? "";
    if (!name) continue;
    summaries.push({
      pillar: name,
      share,
      formats: sanitizePromptArray(p.formats, 5),
      exactCount: 0,
    });
  }
  // Largest-remainder pass: floor each pillar's share of the total, then hand
  // the leftover days to the pillars with the biggest fractional remainders.
  const raw = summaries.map((summary) => {
    const exact = (parseShareToNumber(summary.share) / 100) * total;
    return { summary, floor: Math.floor(exact), remainder: exact % 1 };
  });
  let leftover = total - raw.reduce((sum, r) => sum + r.floor, 0);
  const byRemainder = [...raw].sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; leftover > 0 && byRemainder.length > 0; i = (i + 1) % byRemainder.length) {
    byRemainder[i].floor += 1;
    leftover -= 1;
  }
  for (const r of raw) {
    r.summary.exactCount = r.floor;
  }
  return summaries;
}
