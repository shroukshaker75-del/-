import type { PositioningEvidence } from "./types";

// ─── Positioning prompt builder ──────────────────────────────────────────────
// Content here is promptware, not logic: it shapes the LLM's answer the same
// way the research/persona engines shape their prompts. The engine in
// positioning-engine.ts owns all validation afterwards.

export const POSITIONING_STRATEGIST_SYSTEM_PROMPT =
  "You are a senior brand strategist with 15+ years of experience in positioning " +
  "and value-proposition design for small and medium businesses. You answer one " +
  "question above all: why should someone buy from this company instead of a " +
  "competitor? You write specific, concrete positioning — never generic claims " +
  "like 'high quality' or 'great service'. Every line must be grounded in the " +
  "business's actual facts and competitors' actual weaknesses. You write benefits " +
  "customers care about, proof points that survive skepticism, and taglines " +
  "sharp enough to remember.";

/**
 * Build the user prompt for one positioning run.
 *
 * `brain` is intentionally `unknown` (raw Prisma row or snapshot); `competitors`
 * and `report` are optional evidence layers. All are defensively serialized so
 * the prompt never depends on a DB shape.
 */
export function buildPositioningPrompt(
  brain?: unknown,
  competitors?: unknown,
  report?: unknown,
  audit?: unknown,
): string {
  const brainContext = serializeBrainContext(brain);
  const competitorContext = serializeCompetitors(competitors);
  const reportContext = serializeReportContext(report);
  const auditContext = serializeAuditContext(audit);

  const sections: string[] = [
    "Develop the core positioning for the following business.",
    "",
    brainContext.length > 0
      ? "=== BUSINESS CONTEXT (from the Business Brain) ==="
      : "=== BUSINESS CONTEXT ===",
    brainContext.length > 0 ? brainContext : "(none provided)",
    "",
  ];

  if (competitorContext.length > 0) {
    sections.push("=== KNOWN COMPETITORS (Business Brain records) ===", competitorContext, "");
  }
  if (reportContext.length > 0) {
    sections.push("=== COMPETITOR RESEARCH EVIDENCE (latest research report) ===", reportContext, "");
  }
  if (auditContext.length > 0) {
    sections.push("=== WEBSITE AUDIT EVIDENCE (latest marketing audit) ===", auditContext, "");
  }

  sections.push(
    "=== YOUR TASK ===",
    "Answer the core question — why should someone buy from this company instead " +
      "of a competitor? — with seven outputs:",
    "",
    "1. uvp — Unique Value Proposition: ONE sentence naming WHO the product is " +
      "for and WHAT makes it the right choice. Format inspiration: 'Minimalist " +
      "everyday shoes designed for people who hate uncomfortable formal " +
      "footwear' — audience + specific differentiator, never 'high quality X'.",
    "2. statement — Positioning statement: 'For [target audience], [brand] is " +
      "the [category] that [key benefit], unlike [main competitor type/alternative].'",
    "3. taglines — 3 to 5 short, memorable taglines (max ~10 words each).",
    "4. keyBenefits — 3 to 5 benefits written as outcomes for the customer, " +
      "not product features.",
    "5. reasonsToBelieve — 3 to 5 proof points that make the claims credible " +
      "(craft, materials, process, guarantees, history — use real facts from the context).",
    "6. brandPromise — ONE sentence the business commits to delivering every time.",
    "7. differentiators — 3 to 5 concrete differences vs. the named competitors, " +
      "each ideally naming which competitor/alternative it beats and how.",
    "",
    "Rules:",
    "- Never use generic filler ('high quality', 'great service', 'best in class').",
    "- Ground every claim in the provided context; do not invent facts.",
    "- If competitors are provided, position against their actual weaknesses.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences. The JSON must " +
      "have EXACTLY this shape:",
    POSITIONING_JSON_SHAPE,
  );

  return sections.join("\n");
}

const POSITIONING_JSON_SHAPE = [
  "{",
  '  "uvp": "<string>",',
  '  "statement": "<string>",',
  '  "taglines": ["<string>", "<string>", "<string>"],',
  '  "keyBenefits": ["<string>", "<string>", "<string>"],',
  '  "reasonsToBelieve": ["<string>", "<string>", "<string>"],',
  '  "brandPromise": "<string>",',
  '  "differentiators": ["<string>", "<string>", "<string>"]',
  "}",
].join("\n");

/** Section regeneration instructions (atomic generation: the user regenerates
 *  only the section they dislike instead of paying for all seven again). */
const SECTION_SPECS: Record<string, string> = {
  uvp: '  "uvp": "<string>" — ONE sentence: WHO it is for + the specific differentiator. Never "high quality X".',
  statement: '  "statement": "<string>" — For [audience], [brand] is the [category] that [benefit], unlike [alternative].',
  taglines: '  "taglines": ["<string>", "<string>", "<string>"] — 3-4 memorable taglines, max ~10 words each, fresh angles (not rewording the old ones).',
  keyBenefits: '  "keyBenefits": ["<string>", "<string>", "<string>"] — 3-5 customer OUTCOMES, not features.',
  reasonsToBelieve: '  "reasonsToBelieve": ["<string>", "<string>", "<string>"] — 3-5 proof points grounded in real facts from the context.',
  brandPromise: '  "brandPromise": "<string>" — ONE sentence the business commits to every time.',
  differentiators: '  "differentiators": ["<string>", "<string>", "<string>"] — 3-5 concrete differences, naming the competitor/alternative each beats.',
};

/**
 * Build the prompt for regenerating ONE positioning section. `previous` is the
 * current output (to avoid repeating rejected angles); `rejected` is what the
 * user just disliked.
 */
export function buildPositioningSectionPrompt(
  section: string,
  rejected: string,
  brain?: unknown,
  competitors?: unknown,
  report?: unknown,
  audit?: unknown,
  previous?: unknown,
): string {
  const base = buildPositioningPrompt(brain, competitors, report, audit);
  const previousContext =
    previous && typeof previous === "object"
      ? JSON.stringify(previous).slice(0, 2000)
      : "(none)";

  return [
    base,
    "",
    "=== SECTION REGENERATION TASK ===",
    `Regenerate ONLY the "${section}" section. The user rejected this version:`,
    `"${rejected.slice(0, 500)}"`,
    "",
    "The current full positioning (do NOT repeat its other sections — and take a clearly different angle on this one):",
    previousContext,
    "",
    "Respond with STRICT JSON containing ONLY this key:",
    `{`,
    SECTION_SPECS[section] ?? `  "${section}": "<string>"`,
    `}`,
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
  const primaryGoal = str("primaryGoalDescription");
  const productsServices = Array.isArray(record.productsServices)
    ? record.productsServices.filter((p): p is string => typeof p === "string" && p.length > 0)
    : [];

  if (businessName) lines.push(`Business name: ${businessName}`);
  if (industry) lines.push(`Industry: ${industry}`);
  if (businessDescription) lines.push(`Business description: ${businessDescription}`);
  if (productsServices.length > 0) {
    lines.push(`Products/services: ${productsServices.join("; ")}`);
  }
  if (primaryGoal) lines.push(`Primary marketing goal: ${primaryGoal}`);

  // Product records give the strategist concrete features/benefits to work with.
  if (Array.isArray(record.products)) {
    for (const product of record.products) {
      if (product === null || typeof product !== "object") continue;
      const p = product as Record<string, unknown>;
      const name = typeof p.name === "string" ? p.name : null;
      if (!name) continue;
      const parts: string[] = [];
      if (typeof p.description === "string" && p.description) parts.push(p.description);
      const benefits = Array.isArray(p.benefits)
        ? p.benefits.filter((b): b is string => typeof b === "string" && b.length > 0)
        : [];
      if (benefits.length > 0) parts.push(`benefits: ${benefits.join(", ")}`);
      const features = Array.isArray(p.features)
        ? p.features.filter((f): f is string => typeof f === "string" && f.length > 0)
        : [];
      if (features.length > 0) parts.push(`features: ${features.join(", ")}`);
      if (parts.length > 0) lines.push(`Product "${name}": ${parts.join("; ")}`);
    }
  }

  // Brand facts (if the owner already wrote positioning/voice manually).
  if (Array.isArray(record.brands)) {
    for (const brand of record.brands) {
      if (brand === null || typeof brand !== "object") continue;
      const b = brand as Record<string, unknown>;
      const parts: string[] = [];
      if (typeof b.brandName === "string" && b.brandName) parts.push(`name: ${b.brandName}`);
      if (typeof b.positioning === "string" && b.positioning) parts.push(`positioning: ${b.positioning}`);
      if (typeof b.tone === "string" && b.tone) parts.push(`tone: ${b.tone}`);
      if (typeof b.voice === "string" && b.voice) parts.push(`voice: ${b.voice}`);
      if (parts.length > 0) lines.push(`Existing brand facts — ${parts.join("; ")}`);
    }
  }

  // Audience pains/goals sharpen the "who" in the positioning.
  if (Array.isArray(record.audiences)) {
    for (const audience of record.audiences) {
      if (audience === null || typeof audience !== "object") continue;
      const a = audience as Record<string, unknown>;
      const name = typeof a.name === "string" ? a.name : null;
      if (!name) continue;
      const problems = Array.isArray(a.problems)
        ? a.problems.filter((p): p is string => typeof p === "string" && p.length > 0)
        : [];
      if (problems.length > 0) lines.push(`Audience "${name}" problems: ${problems.join(", ")}`);
    }
  }

  return lines.join("\n");
}

function serializeCompetitors(competitors: unknown): string {
  if (!Array.isArray(competitors)) return "";

  const lines: string[] = [];
  for (const competitor of competitors) {
    if (competitor === null || typeof competitor !== "object") continue;
    const c = competitor as Record<string, unknown>;
    const name = typeof c.name === "string" ? c.name : null;
    if (!name) continue;

    const parts: string[] = [];
    if (typeof c.positioning === "string" && c.positioning) parts.push(`positioning: ${c.positioning}`);
    const strengths = Array.isArray(c.strengths)
      ? c.strengths.filter((s): s is string => typeof s === "string" && s.length > 0)
      : [];
    if (strengths.length > 0) parts.push(`strengths: ${strengths.join(", ")}`);
    const weaknesses = Array.isArray(c.weaknesses)
      ? c.weaknesses.filter((w): w is string => typeof w === "string" && w.length > 0)
      : [];
    if (weaknesses.length > 0) parts.push(`weaknesses: ${weaknesses.join(", ")}`);
    if (typeof c.websiteUrl === "string" && c.websiteUrl) parts.push(`website: ${c.websiteUrl}`);

    lines.push(`Competitor "${name}" — ${parts.join("; ")}`);
  }

  return lines.join("\n");
}

/** Serialize the latest COMPETITOR research report content (validated ReportContent). */
function serializeReportContext(report: unknown): string {
  if (report === null || report === undefined) return "";
  if (typeof report !== "object") return "";

  const record = report as Record<string, unknown>;
  const lines: string[] = [];

  const competitors = Array.isArray(record.topCompetitors) ? record.topCompetitors : [];
  for (const competitor of competitors) {
    if (competitor === null || typeof competitor !== "object") continue;
    const c = competitor as Record<string, unknown>;
    const name = typeof c.name === "string" ? c.name : null;
    if (!name) continue;
    const parts: string[] = [];
    if (typeof c.positioning === "string" && c.positioning) parts.push(c.positioning);
    const weaknesses = Array.isArray(c.weaknesses)
      ? c.weaknesses.filter((w): w is string => typeof w === "string" && w.length > 0)
      : [];
    if (weaknesses.length > 0) parts.push(`weaknesses: ${weaknesses.join(", ")}`);
    if (typeof c.pricing === "string" && c.pricing) parts.push(`pricing: ${c.pricing}`);
    lines.push(`Research: competitor "${name}" — ${parts.join("; ")}`);
  }

  const niches = Array.isArray(record.unservedNiches) ? record.unservedNiches : [];
  for (const niche of niches) {
    if (niche === null || typeof niche !== "object") continue;
    const n = niche as Record<string, unknown>;
    if (typeof n.niche === "string" && n.niche) lines.push(`Research: unserved niche — ${n.niche}`);
  }

  return lines.join("\n");
}

/** Serialize the latest marketing audit summary (website evidence). */
function serializeAuditContext(audit: unknown): string {
  if (audit === null || audit === undefined) return "";
  if (typeof audit !== "object") return "";

  const record = audit as Record<string, unknown>;
  const lines: string[] = [];

  if (typeof record.biggestOpportunity === "string" && record.biggestOpportunity) {
    lines.push(`Audit biggest opportunity: ${record.biggestOpportunity}`);
  }
  if (typeof record.summary === "string" && record.summary) {
    lines.push(`Audit summary: ${record.summary}`);
  }

  return lines.join("\n");
}

/** Serialize the evidence trail stored on each positioning row. */
export function serializePositioningEvidence(evidence: PositioningEvidence): string {
  const lines: string[] = [];
  if (evidence.brainFacts.length > 0) {
    lines.push(`Brain facts: ${evidence.brainFacts.join("; ")}`);
  }
  if (evidence.reportIds.length > 0) {
    lines.push(`Research reports: ${evidence.reportIds.join(", ")}`);
  }
  if (evidence.auditIds.length > 0) {
    lines.push(`Audits: ${evidence.auditIds.join(", ")}`);
  }
  if (evidence.competitorNames.length > 0) {
    lines.push(`Competitors: ${evidence.competitorNames.join(", ")}`);
  }
  if (evidence.model) {
    lines.push(`Model: ${evidence.model}`);
  }
  return lines.join("\n");
}
