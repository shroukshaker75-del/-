import type { PersonaEvidence } from "./types";

// ─── Persona prompt builder ─────────────────────────────────────────────────
// Content here is promptware, not logic: it shapes the LLM's answer the same
// way the research/audit engines shape their prompts. The engine in
// persona-engine.ts owns all validation afterwards.

export const PERSONA_STRATEGIST_SYSTEM_PROMPT =
  "You are a customer research specialist with 15+ years of experience building " +
  "customer personas for marketing teams. You create personas that are specific, " +
  "evidence-grounded and immediately usable for content and ad targeting. You never " +
  "invent facts about the business: every persona must be plausible for this exact " +
  "business and its audience data. Objections are written in the persona's own " +
  "words. You keep personas distinct from each other — no near-duplicates.";

/**
 * Build the user prompt for one persona-generation run.
 *
 * `brain` is intentionally `unknown`: it can be a parsed BrainSnapshot, a raw
 * Prisma BusinessBrain row, or nothing. We defensively pick off the fields the
 * specialist needs. `report` (latest CUSTOMER MarketReport content) adds
 * evidence-first grounding when available.
 */
export function buildPersonaPrompt(
  count: number,
  brain?: unknown,
  report?: unknown,
): string {
  const brainContext = serializeBrainContext(brain);
  const reportContext = serializeReportContext(report);

  return [
    `Generate ${count} customer persona${count === 1 ? "" : "s"} for the following business.`,
    "",
    brainContext.length > 0
      ? "=== BUSINESS CONTEXT (from the Business Brain) ==="
      : "=== BUSINESS CONTEXT ===",
    brainContext.length > 0 ? brainContext : "(none provided)",
    "",
    reportContext.length > 0
      ? "=== CUSTOMER RESEARCH EVIDENCE (latest research report) ==="
      : "",
    reportContext.length > 0 ? reportContext : "",
    reportContext.length > 0 ? "" : "",
    "=== YOUR TASK ===",
    "Create " + count + " distinct, realistic customer personas for this business. " +
      "Each persona must have: a short archetype name (like \"Budget-conscious student\"), " +
      "a one-sentence tagline, an age range, 1-3 pains, 1-3 goals, 1-3 objections " +
      "written in the persona's own words, 1-3 preferred platforms, and a one/two-sentence " +
      "buying behavior description. Ground each persona in the business context and " +
      "(when provided) the customer research evidence above.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences, no commentary. " +
      "The JSON must have EXACTLY this shape:",
    "{",
    '  "personas": [',
    "    {",
    '      "name": "<string>",',
    '      "tagline": "<string>",',
    '      "ageRange": "<string>",',
    '      "pains": ["<string>"],',
    '      "goals": ["<string>"],',
    '      "objections": ["<string>"],',
    '      "platforms": ["<string>"],',
    '      "buyingBehavior": "<string>"',
    "    }",
    "  ]",
    "}",
  ].join("\n");
}

function serializeBrainContext(brain: unknown): string {
  if (brain === null || brain === undefined) return "";
  if (typeof brain !== "object") return "";

  const record = brain as Record<string, unknown>;

  const str = (key: string): string | null => {
    const value = record[key];
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
  };

  const lines: string[] = [];

  const businessName = str("businessName");
  const industry = str("industry");
  const businessDescription = str("businessDescription");
  const productsServices = Array.isArray(record.productsServices)
    ? record.productsServices.filter((p): p is string => typeof p === "string" && p.length > 0)
    : [];

  if (businessName) lines.push(`Business name: ${businessName}`);
  if (industry) lines.push(`Industry: ${industry}`);
  if (businessDescription) lines.push(`Business description: ${businessDescription}`);
  if (productsServices.length > 0) {
    lines.push(`Products/services: ${productsServices.join("; ")}`);
  }

  // Audience facts are the strongest persona evidence in the brain.
  if (Array.isArray(record.audiences)) {
    for (const audience of record.audiences) {
      if (audience === null || typeof audience !== "object") continue;
      const a = audience as Record<string, unknown>;
      const name = typeof a.name === "string" ? a.name : null;
      if (!name) continue;
      const parts: string[] = [];
      if (typeof a.ageMin === "number" || typeof a.ageMax === "number") {
        parts.push(`ages ${a.ageMin ?? "?"}–${a.ageMax ?? "?"}`);
      }
      if (typeof a.incomeRange === "string" && a.incomeRange) parts.push(`income ${a.incomeRange}`);
      if (Array.isArray(a.interests)) {
        const interests = a.interests.filter((i): i is string => typeof i === "string");
        if (interests.length > 0) parts.push(`interests: ${interests.join(", ")}`);
      }
      if (Array.isArray(a.problems)) {
        const problems = a.problems.filter((p): p is string => typeof p === "string");
        if (problems.length > 0) parts.push(`problems: ${problems.join(", ")}`);
      }
      if (Array.isArray(a.goals)) {
        const goals = a.goals.filter((g): g is string => typeof g === "string");
        if (goals.length > 0) parts.push(`goals: ${goals.join(", ")}`);
      }
      if (Array.isArray(a.objections)) {
        const objections = a.objections.filter((o): o is string => typeof o === "string");
        if (objections.length > 0) parts.push(`objections: ${objections.join(", ")}`);
      }
      if (parts.length > 0) lines.push(`Known audience "${name}": ${parts.join("; ")}`);
    }
  }

  return lines.join("\n");
}

/** Serialize the latest CUSTOMER research report content (already validated). */
function serializeReportContext(report: unknown): string {
  if (report === null || report === undefined) return "";
  if (typeof report !== "object") return "";

  const record = report as Record<string, unknown>;
  const lines: string[] = [];

  // Report content comes from the research engine's ReportContent shape.
  const segments = Array.isArray(record.customerSegments) ? record.customerSegments : [];
  for (const segment of segments) {
    if (segment === null || typeof segment !== "object") continue;
    const s = segment as Record<string, unknown>;
    const name = typeof s.name === "string" ? s.name : null;
    const description = typeof s.description === "string" ? s.description : null;
    if (name) lines.push(`Segment: ${name}${description ? ` — ${description}` : ""}`);
  }

  const pains = Array.isArray(record.painPoints) ? record.painPoints : [];
  for (const pain of pains) {
    if (pain === null || typeof pain !== "object") continue;
    const p = pain as Record<string, unknown>;
    if (typeof p.painPoint === "string") lines.push(`Pain point: ${p.painPoint}`);
  }

  const objections = Array.isArray(record.commonObjections) ? record.commonObjections : [];
  for (const objection of objections) {
    if (objection === null || typeof objection !== "object") continue;
    const o = objection as Record<string, unknown>;
    if (typeof o.objection === "string") lines.push(`Objection: ${o.objection}`);
  }

  return lines.join("\n");
}

/** Serialize the evidence trail stored on each generated persona row. */
export function serializeEvidence(evidence: PersonaEvidence): string {
  const lines: string[] = [];
  if (evidence.brainFacts.length > 0) {
    lines.push(`Brain facts: ${evidence.brainFacts.join("; ")}`);
  }
  if (evidence.reportIds.length > 0) {
    lines.push(`Research reports: ${evidence.reportIds.join(", ")}`);
  }
  if (evidence.model) {
    lines.push(`Model: ${evidence.model}`);
  }
  return lines.join("\n");
}
