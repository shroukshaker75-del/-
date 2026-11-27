// ─── Workspace brand voice: one place for persona + integrity rules ─────────
// The Settings → Brand Voice card stores `persona`, `units`, `supportEmail`
// and `integrity` on the workspace preferences. This module turns those stored
// strings into (a) a prompt directive the AI gateway prepends to copy
// generation, and (b) the discount-depth integrity check the approval routes
// enforce. Keeping both here means the UI copy, the prompt text and the gate
// can never disagree about what "brand voice" means.

/** Persona labels offered by the settings UI (settings/page.tsx DEFAULTS). */
export const WORKSPACE_PERSONAS = [
  "Artisanal Authority & Specialty Sensory (Origin-focused, refined, direct-trade)",
  "Warm Neighborhood Cafe (Approachable, friendly, morning-ritual centered)",
  "High-Energy Direct-to-Consumer (Bold roast profiles, caffeine perks, fast conversion)",
] as const;

/** Short generation directives per persona label. Unknown strings pass through verbatim. */
const PERSONA_DIRECTIVES: Record<string, string> = {
  [WORKSPACE_PERSONAS[0]]:
    "Write as an artisanal authority: origin-focused, refined, specialty-grade language. Name regions and craft, never hype.",
  [WORKSPACE_PERSONAS[1]]:
    "Write as a warm neighborhood cafe: approachable, friendly, morning-ritual centered. Like a favorite barista talking to a regular.",
  [WORKSPACE_PERSONAS[2]]:
    "Write high-energy direct-to-consumer copy: bold roast profiles, caffeine perks, fast conversion. Punchy, confident, urgent.",
};

const UNIT_DIRECTIVES: Record<string, string> = {
  "Metric & Imperial Dual Mode (kg / 12oz)": "Express product weights in both metric and imperial (e.g. 340g / 12oz).",
  "Metric Only (kg / g)": "Express product weights in metric only (kg / g).",
  "Imperial Only (lb / oz)": "Express product weights in imperial only (lb / oz).",
};

export interface BrandVoiceInput {
  persona?: string | null;
  units?: string | null;
}

/**
 * Prompt directive for copy generation, or null when the workspace set
 * nothing. Null (not an empty string) so callers can skip the prompt edit
 * entirely for workspaces that never touched Brand Voice.
 */
export function buildBrandVoiceDirective(input: BrandVoiceInput): string | null {
  const persona = input.persona?.trim() ?? "";
  const units = input.units?.trim() ?? "";
  if (!persona && !units) return null;
  const lines = ["Brand voice (workspace default — follow it for all customer-facing copy):"];
  if (persona) {
    lines.push(`- Persona: ${PERSONA_DIRECTIVES[persona] ?? persona}`);
  }
  if (units) {
    lines.push(`- Units: ${UNIT_DIRECTIVES[units] ?? `Express product weights using: ${units}.`}`);
  }
  lines.push("- Never invent discounts, prices, or product claims not stated in the brief.");
  return lines.join("\n");
}

/** Discount depths at or below this are fine; above it the integrity gate blocks. */
export const MAX_ALLOWED_DISCOUNT_PERCENT = 20;

export interface DiscountViolation {
  /** The offending snippet, trimmed for display (≤120 chars). */
  snippet: string;
  /** The advertised percent-off that tripped the gate. */
  percent: number;
}

// Matches "30% off", "save 25%", "25 percent discount", "up to 40%",
// "extra 30 %". Requires a discount-adjacent word nearby OR the % sign
// directly attached to "off" phrasing, so "100% arabica" never matches.
const DISCOUNT_PATTERNS: RegExp[] = [
  /(\d{1,3})\s*%\s*(off|discount|savings|sale)\b/gi,
  /\b(up\s+to|save|get|take|extra|additional)\s+(\d{1,3})\s*%/gi,
  /\b(save|saving|discount(?:ed)?)\s+(\d{1,3})\s*percent\b/gi,
  /(\d{1,3})\s*percent\s*(off|discount)\b/gi,
];

function percentFromMatch(match: RegExpMatchArray): number | null {
  for (let i = 1; i < match.length; i++) {
    const n = Number(match[i]);
    if (Number.isFinite(n) && match[i].trim() !== "") return n;
  }
  return null;
}

/**
 * Finds advertised discounts deeper than MAX_ALLOWED_DISCOUNT_PERCENT.
 * Pure string scan — no LLM, no I/O — so approval routes can run it inline.
 */
export function findDiscountViolations(text: string): DiscountViolation[] {
  if (!text) return [];
  const out: DiscountViolation[] = [];
  // Overlapping patterns can match the same claim ("Get 30% off" hits both
  // the "Get N%" and the "N% off" patterns) — skip a match whose range
  // overlaps an already-recorded one with the same percent.
  const taken: { start: number; end: number; percent: number }[] = [];
  for (const pattern of DISCOUNT_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpMatchArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const percent = percentFromMatch(match);
      if (percent === null || percent <= MAX_ALLOWED_DISCOUNT_PERCENT || percent > 100) continue;
      const at = match.index ?? 0;
      const range = { start: at, end: at + match[0].length, percent };
      if (taken.some((t) => t.percent === percent && t.start < range.end && range.start < t.end)) continue;
      taken.push(range);
      const start = Math.max(0, at - 40);
      const snippet = text.slice(start, at + match[0].length + 20).trim();
      out.push({ snippet: snippet.length > 120 ? `${snippet.slice(0, 117)}…` : snippet, percent });
    }
  }
  return out;
}

export interface IntegrityCheckResult {
  ok: boolean;
  violations: DiscountViolation[];
}

/** True when the copy advertises no discount deeper than the allowed depth. */
export function checkBrandIntegrityCopy(text: string): IntegrityCheckResult {
  const violations = findDiscountViolations(text);
  return { ok: violations.length === 0, violations };
}
