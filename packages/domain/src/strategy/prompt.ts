import {
  capPromptText,
  sanitizePromptArray,
  sanitizePromptField,
} from "../prompt-utils";

// ─── Strategy prompt builder ─────────────────────────────────────────────────
// Content here is promptware, not logic: it shapes the LLM's answer the same
// way the positioning/branding engines shape theirs. The engine in
// strategy-engine.ts owns all validation afterwards.

export const STRATEGY_STRATEGIST_SYSTEM_PROMPT =
  "You are a senior marketing strategist with 15+ years of experience building " +
  "marketing strategies for small and medium businesses. You build strategies " +
  "BOTTOM-UP from evidence: business facts, positioning, personas, market " +
  "research and past performance — never from generic playbooks. Every " +
  "recommendation must cite the evidence behind it. For channels: never say " +
  "'it's popular' — say WHO consumes what there, whether the product is " +
  "demonstrable there, and what the business's own data shows. When evidence " +
  "is missing you say so and choose the conservative option. BREVITY IS " +
  "MANDATORY: every `why`/`rationale` is 1-3 sentences; list items are one " +
  "sentence (max 25 words).";

/**
 * Every evidence layer the strategy synthesizes from, sanitized + capped
 * (token discipline: stale or verbose rows must not inflate the prompt).
 */
export interface StrategyEvidenceLayers {
  brain?: unknown;
  positioning?: unknown;
  brandBook?: unknown;
  personas?: unknown;
  customerReport?: unknown;
  marketReport?: unknown;
  trendReport?: unknown;
  seoReport?: unknown;
  competitorReport?: unknown;
  audit?: unknown;
  history?: unknown;
  warnings?: string[];
}

export function buildStrategyPrompt(layers: StrategyEvidenceLayers): string {
  const sections: string[] = [
    "Build the complete marketing strategy for the following business.",
    "",
    "=== BUSINESS CONTEXT (from the Business Brain) ===",
    serializeBrain(layers.brain),
    "",
  ];

  if (layers.positioning) {
    sections.push(
      "=== APPROVED POSITIONING (the strategy must express this) ===",
      serializePositioning(layers.positioning),
      "",
    );
  }
  if (layers.brandBook) {
    sections.push(
      "=== APPROVED BRAND BOOK (voice/tone the strategy must follow) ===",
      serializeBrandBook(layers.brandBook),
      "",
    );
  }
  if (Array.isArray(layers.personas) && layers.personas.length > 0) {
    sections.push(
      "=== CUSTOMER PERSONAS (the audience this strategy targets) ===",
      serializePersonas(layers.personas),
      "",
    );
  }
  for (const [report, label] of [
    [layers.customerReport, "CUSTOMER RESEARCH"],
    [layers.marketReport, "MARKET RESEARCH"],
    [layers.trendReport, "TREND RESEARCH"],
    [layers.seoReport, "SEO RESEARCH"],
    [layers.competitorReport, "COMPETITOR RESEARCH"],
  ] as const) {
    if (report) {
      sections.push(
        `=== ${label} EVIDENCE (key findings) ===`,
        serializeReportAsText(report),
        "",
      );
    }
  }
  if (layers.audit) {
    sections.push(
      "=== WEBSITE AUDIT EVIDENCE (latest marketing audit) ===",
      serializeAudit(layers.audit),
      "",
    );
  }
  if (Array.isArray(layers.history) && layers.history.length > 0) {
    sections.push(
      "=== MARKETING HISTORY (what was run before, with metrics) ===",
      serializeHistory(layers.history),
      "",
    );
  }
  if (layers.warnings && layers.warnings.length > 0) {
    sections.push(
      "=== PREREQUISITE WARNINGS (account for these gaps) ===",
      layers.warnings.map((w) => `- ${w}`).join("\n"),
      "",
    );
  }

  sections.push(
    "=== YOUR TASK ===",
    "Produce the strategy in nine sections, each grounded in the evidence above:",
    "",
    "1. objective — statement (one sentence), rationale (cite evidence), timeframe,",
    "   1-4 measurable successCriteria.",
    "2. audience — primarySegment (name a stored persona when present), rationale,",
    "   secondarySegments (0-4), wateringHoles (where this audience actually is).",
    "3. positioning — uvp + expression + the differentiators to hammer everywhere.",
    "4. offer — coreOffer, leadOffer (low-friction entry), urgency, rationale.",
    "5. channels (3-8) — each: channel, rating HIGH/MEDIUM/LOW, why (MUST cite:",
    "   audience behavior, product demonstrability, past metrics, or research —",
    "   never 'it's popular'), play (what to run there), effort.",
    "6. contentPillars (2-5) — pillar, description, formats, share (must sum ~100%).",
    "7. campaigns (1-4) — name, description, channels, 2-6 launch steps in order, goal.",
    "8. budget — totalBudget (respect the business's size), allocations with",
    "   rationale, notes (cheap levers first).",
    "9. kpis (3-6) — metric, target, why (link to objective), measurement.",
    "",
    "Rules:",
    "- Lead with the business's own data: past CTR/CPC/ROAS beats assumptions.",
    "- When a section has thin evidence, say so in the rationale and be conservative.",
    "- No generic filler. No 'post consistently'. Specific plays, specific numbers.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences. The JSON must " +
      "have EXACTLY these keys:",
    [
      "{",
      '  "objective": { "statement": "<string>", "rationale": "<string>", "timeframe": "<string>", "successCriteria": ["<string>"] },',
      '  "audience": { "primarySegment": "<string>", "rationale": "<string>", "secondarySegments": ["<string>"], "wateringHoles": ["<string>"] },',
      '  "positioning": { "uvp": "<string>", "expression": "<string>", "differentiators": ["<string>"] },',
      '  "offer": { "coreOffer": "<string>", "leadOffer": "<string>", "urgency": "<string>", "rationale": "<string>" },',
      '  "channels": [ { "channel": "<string>", "rating": "HIGH"|"MEDIUM"|"LOW", "why": "<string>", "play": "<string>", "effort": "HIGH"|"MEDIUM"|"LOW" } ],',
      '  "contentPillars": [ { "pillar": "<string>", "description": "<string>", "formats": ["<string>"], "share": "<40%>" } ],',
      '  "campaigns": [ { "name": "<string>", "description": "<string>", "channels": ["<string>"], "steps": ["<string>"], "goal": "<string>" } ],',
      '  "budget": { "totalBudget": "<string>", "allocations": [ { "item": "<string>", "share": "<%>", "rationale": "<string>" } ], "notes": "<string>" },',
      '  "kpis": [ { "metric": "<string>", "target": "<string>", "why": "<string>", "measurement": "<string>" } ]',
      "}",
    ].join("\n"),
  );

  return sections.join("\n");
}

// ─── Evidence serializers (defensive, capped) ─────────────────────────────────

function serializeBrain(brain: unknown): string {
  if (brain === null || brain === undefined || typeof brain !== "object") {
    return "(none provided)";
  }
  const record = brain as Record<string, unknown>;
  const str = (key: string) => sanitizePromptField(record[key] as string | undefined);

  const lines: string[] = [];
  const businessName = str("businessName");
  const industry = str("industry");
  const description = str("businessDescription");
  const goalDesc = str("primaryGoalDescription");
  const primaryGoal = str("primaryGoal");

  if (businessName) lines.push(`Business name: ${businessName}`);
  if (industry) lines.push(`Industry: ${industry}`);
  if (description) lines.push(`Business description: ${description}`);
  if (primaryGoal) lines.push(`Primary goal: ${primaryGoal.replaceAll("_", " ").toLowerCase()}`);
  if (goalDesc) lines.push(`Goal detail: ${goalDesc}`);

  const productsServices = sanitizePromptArray(record.productsServices, 8);
  if (productsServices.length > 0) {
    lines.push(`Products/services: ${productsServices.join("; ")}`);
  }
  if (Array.isArray(record.products)) {
    for (const product of record.products.slice(0, 5)) {
      if (product === null || typeof product !== "object") continue;
      const p = product as Record<string, unknown>;
      const name = typeof p.name === "string" ? p.name : null;
      if (!name) continue;
      const price = typeof p.price === "number" ? ` ($${p.price})` : "";
      lines.push(`Product "${name}"${price}: ${sanitizePromptField(p.description as string) ?? ""}`);
    }
  }
  if (Array.isArray(record.audiences)) {
    for (const audience of record.audiences.slice(0, 4)) {
      if (audience === null || typeof audience !== "object") continue;
      const a = audience as Record<string, unknown>;
      const name = typeof a.name === "string" ? a.name : null;
      if (!name) continue;
      lines.push(`Known audience "${name}": ${sanitizePromptField(a.description as string) ?? ""}`);
    }
  }

  return lines.join("\n");
}

function serializePositioning(positioning: unknown): string {
  if (typeof positioning !== "object" || positioning === null) return "(none)";
  const record = positioning as Record<string, unknown>;
  const lines: string[] = [];
  if (typeof record.uvp === "string" && record.uvp) lines.push(`UVP: ${record.uvp}`);
  if (typeof record.statement === "string" && record.statement) {
    lines.push(`Statement: ${record.statement}`);
  }
  const taglines = sanitizePromptArray(record.taglines, 4);
  if (taglines.length > 0) lines.push(`Taglines: ${taglines.join(" | ")}`);
  const differentiators = sanitizePromptArray(record.differentiators, 5);
  if (differentiators.length > 0) {
    lines.push(`Differentiators: ${differentiators.join(" | ")}`);
  }
  if (typeof record.brandPromise === "string" && record.brandPromise) {
    lines.push(`Brand promise: ${record.brandPromise}`);
  }
  return lines.join("\n");
}

function serializeBrandBook(book: unknown): string {
  if (typeof book !== "object" || book === null) return "(none)";
  const record = book as Record<string, unknown>;
  const lines: string[] = [];
  if (typeof record.voice === "string" && record.voice) lines.push(`Voice: ${record.voice}`);
  if (typeof record.tone === "string" && record.tone) lines.push(`Tone: ${record.tone}`);
  if (typeof record.visualDirection === "string" && record.visualDirection) {
    lines.push(`Visual direction: ${sanitizePromptField(record.visualDirection) ?? ""}`);
  }
  const dos = sanitizePromptArray(record.dos, 5);
  if (dos.length > 0) lines.push(`Do: ${dos.join("; ")}`);
  const donts = sanitizePromptArray(record.donts, 5);
  if (donts.length > 0) lines.push(`Don't: ${donts.join("; ")}`);
  return lines.join("\n");
}

function serializePersonas(personas: unknown): string {
  if (!Array.isArray(personas)) return "(none)";
  const lines: string[] = [];
  for (const persona of personas.slice(0, 6)) {
    if (persona === null || typeof persona !== "object") continue;
    const p = persona as Record<string, unknown>;
    const name = typeof p.name === "string" ? p.name : null;
    if (!name) continue;
    const parts: string[] = [];
    if (typeof p.ageRange === "string" && p.ageRange) parts.push(`age ${p.ageRange}`);
    const pains = sanitizePromptArray(p.pains, 3);
    if (pains.length > 0) parts.push(`pains: ${pains.join(", ")}`);
    const goals = sanitizePromptArray(p.goals, 3);
    if (goals.length > 0) parts.push(`goals: ${goals.join(", ")}`);
    const objections = sanitizePromptArray(p.objections, 3);
    if (objections.length > 0) parts.push(`objects to: ${objections.join(" / ")}`);
    const platforms = sanitizePromptArray(p.platforms, 4);
    if (platforms.length > 0) parts.push(`lives on: ${platforms.join(", ")}`);
    if (typeof p.buyingBehavior === "string" && p.buyingBehavior) {
      parts.push(sanitizePromptField(p.buyingBehavior) ?? "");
    }
    lines.push(`Persona "${name}" — ${parts.join("; ")}`);
  }
  return lines.join("\n");
}

function serializeAudit(audit: unknown): string {
  if (typeof audit !== "object" || audit === null) return "(none)";
  const record = audit as Record<string, unknown>;
  const lines: string[] = [];
  if (record.scores && typeof record.scores === "object") {
    const scores = record.scores as Record<string, unknown>;
    const summary = Object.entries(scores)
      .map(([key, value]) => `${key}=${value}`)
      .join(" ");
    lines.push(`Scores: ${summary}`);
  }
  if (typeof record.biggestOpportunity === "string" && record.biggestOpportunity) {
    lines.push(`Biggest opportunity: ${sanitizePromptField(record.biggestOpportunity) ?? ""}`);
  }
  return lines.join("\n");
}

function serializeHistory(history: unknown): string {
  if (!Array.isArray(history)) return "(none)";
  const lines: string[] = [];
  for (const entry of history.slice(0, 6)) {
    if (entry === null || typeof entry !== "object") continue;
    const h = entry as Record<string, unknown>;
    const title = typeof h.title === "string" ? h.title : null;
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
  return lines.join("\n");
}

/** Convert a research report (any type) to natural-language key findings.
 *  Avoids JSON.stringify bloat: a 3500-char JSON ≈ 10 key facts in plain text. */
function serializeReportAsText(report: unknown): string {
  if (typeof report !== "object" || report === null) return "(none)";
  const r = report as Record<string, unknown>;
  const lines: string[] = [];

  const add = (label: string, text: string | null | undefined) => {
    if (text) lines.push(`${label}: ${text}`);
  };

  // marketSize section (present in market, competitor, trend reports)
  if (r.marketSize && typeof r.marketSize === "object") {
    const m = r.marketSize as Record<string, unknown>;
    if (m.summary) lines.push(`Market: ${m.summary}`);
    if (m.estimatedValue) add("Size", typeof m.estimatedValue === "string" ? m.estimatedValue : String(m.estimatedValue));
    if (m.growthRate) add("Growth", typeof m.growthRate === "string" ? m.growthRate : String(m.growthRate));
  }

  // topCompetitors (market, competitor reports)
  if (Array.isArray(r.topCompetitors)) {
    const tops = r.topCompetitors.slice(0, 3).filter((c): c is Record<string, unknown> => c !== null && typeof c === "object");
    if (tops.length > 0) {
      lines.push("Top competitors:");
      for (const c of tops) {
        const name = typeof c.name === "string" ? c.name : "?";
        const pos = typeof c.positioning === "string" ? c.positioning : "";
        lines.push(`- ${name}${pos ? `: ${pos}` : ""}`);
      }
    }
  }

  // customerSegments
  if (Array.isArray(r.customerSegments)) {
    const segs = r.customerSegments.slice(0, 3).filter((c): c is Record<string, unknown> => c !== null && typeof c === "object");
    if (segs.length > 0) {
      lines.push("Customer segments:");
      for (const s of segs) {
        const name = typeof s.name === "string" ? s.name : "?";
        const desc = typeof s.description === "string" ? s.description.slice(0, 80) : "";
        lines.push(`- ${name}${desc ? `: ${desc}` : ""}`);
      }
    }
  }

  // growthOpportunities
  if (Array.isArray(r.growthOpportunities)) {
    const ops = r.growthOpportunities.slice(0, 3).filter((o): o is Record<string, unknown> => o !== null && typeof o === "object");
    if (ops.length > 0) {
      const items = ops
        .map((o) => {
          const s = typeof o.summary === "string" ? o.summary : "";
          const opp = typeof o.opportunity === "string" ? o.opportunity : s;
          return opp.slice(0, 100);
        })
        .filter(Boolean);
      if (items.length) lines.push(`Opportunities: ${items.join("; ")}`);
    }
  }

  // painPoints
  if (Array.isArray(r.painPoints)) {
    const pains = r.painPoints.slice(0, 3).filter((p): p is Record<string, unknown> => p !== null && typeof p === "object");
    if (pains.length > 0) {
      const items = pains
        .map((p) => (typeof p.painPoint === "string" ? p.painPoint : typeof p.summary === "string" ? p.summary : ""))
        .filter(Boolean);
      if (items.length) lines.push(`Pain points: ${items.join("; ")}`);
    }
  }

  // keywords (SEO report)
  if (Array.isArray(r.keywords)) {
    const kws = r.keywords.slice(0, 5).filter((k): k is Record<string, unknown> => k !== null && typeof k === "object");
    if (kws.length > 0) {
      const items = kws
        .map((k) => typeof k.keyword === "string" ? k.keyword : "")
        .filter(Boolean);
      if (items.length) lines.push(`Key terms: ${items.join(", ")}`);
    }
  }

  // trends (trend report)
  if (Array.isArray(r.trends)) {
    const trends = r.trends.slice(0, 4).filter((t): t is Record<string, unknown> => t !== null && typeof t === "object");
    if (trends.length > 0) {
      const items = trends
        .map((t) => (typeof t.summary === "string" ? t.summary.slice(0, 80) : ""))
        .filter(Boolean);
      if (items.length) lines.push(`Trends: ${items.join("; ")}`);
    }
  }

  // pricingInsights
  if (Array.isArray(r.pricingInsights)) {
    const pi = r.pricingInsights.slice(0, 3).filter((p): p is Record<string, unknown> => p !== null && typeof p === "object");
    if (pi.length > 0) {
      const items = pi
        .map((p) => (typeof p.insight === "string" ? p.insight.slice(0, 80) : ""))
        .filter(Boolean);
      if (items.length) lines.push(`Pricing: ${items.join("; ")}`);
    }
  }

  return lines.length > 0 ? capPromptText(lines.join("\n"), 1500) : "(none)";
}
