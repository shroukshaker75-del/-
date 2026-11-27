import type { ReportTypeValue } from "./types";

// ─── Research prompt builder ─────────────────────────────────────────────────
// Content here is promptware, not logic: it shapes the LLM's answer the same way
// the audit engine shapes its prompts. The engine in research-engine.ts owns all
// validation afterwards.

export const MARKET_RESEARCH_ANALYST_SYSTEM_PROMPT =
  "You are a senior market research analyst with 15+ years of experience in market " +
  "sizing, competitive intelligence, customer research, trend analysis and SEO. You " +
  "research industries, markets, customer behavior, competitors, trends, keywords, " +
  "search demand, social content, pricing and offers. You distinguish clearly between " +
  "verified facts, estimates and predictions. You never invent data points: when " +
  "numbers are unavailable you give clearly-labeled estimates and say so. You write " +
  "in plain English and keep every finding specific enough to act on. BREVITY IS " +
  "MANDATORY: each section is max 4 short paragraphs; every list item is one " +
  "sentence (max 25 words). No filler, no restating the question, no conclusions " +
  "longer than 2 sentences.";

/**
 * Build the user prompt for one research run.
 *
 * `brain` is intentionally `unknown`: it can be a parsed BrainSnapshot, a raw
 * Prisma BusinessBrain row, or nothing. We defensively pick off the few fields
 * the analyst needs so the research never depends on a DB shape.
 */
export function buildResearchPrompt(
  type: ReportTypeValue,
  brain?: unknown,
  notes?: string,
): string {
  const brainContext = serializeBrainContext(brain);

  return [
    `Research the following business and produce a ${reportTypeLabel(type)} report.`,
    "",
    brainContext.length > 0
      ? "=== BUSINESS CONTEXT (from the Business Brain) ==="
      : "=== BUSINESS CONTEXT ===",
    brainContext.length > 0 ? brainContext : "(none provided)",
    "",
    notes && notes.trim().length > 0
      ? [
          "=== RESEARCH NOTES (from the user) ===",
          notes.trim(),
          "",
        ].join("\n")
      : "",
    "=== YOUR TASK ===",
    buildTaskBrief(type),
    "",
    "Cover all of these areas where relevant to the report type:",
    "- Industry: structure, maturity, key players.",
    "- Market: size, growth rate, seasonality.",
    "- Customer behavior: how customers find, evaluate and buy.",
    "- Competitors: who they are, how they position, where they are weak.",
    "- Trends: what is rising, what is fading, what is next.",
    "- Keywords and search demand: what people search for, intent and volume.",
    "- Social content: which themes and formats perform in this niche.",
    "- Pricing and offers: common price points, models and promotions.",
    "- Pain points: problems customers voice publicly and how the business solves them.",
    "",
    "Every section must start with a one-sentence `summary`. Be specific to this " +
      "business and its market — not generic advice. Keep the whole report tight: " +
      "EXACTLY 3 items per list, one sentence each (max 25 words). This narrative " +
      "is the sole input to the structuring step that follows, so every wasted " +
      "word here is paid for twice — do not restate the question, do not add a " +
      "preamble, and do not pad the lists.",
  ].join("\n");
}

/**
 * Build the synthesis prompt for phase 2: turn the raw research narrative into
 * the structured report. JSON mode cannot be combined with Google Search
 * grounding in one Gemini call, so the two phases are separate.
 */
export function buildSynthesisPrompt(
  type: ReportTypeValue,
  researchNarrative: string,
): string {
  return [
    `You are given raw research notes about a business and its market. Convert them into a structured ${reportTypeLabel(type)} report.`,
    "",
    "=== RAW RESEARCH NOTES ===",
    researchNarrative,
    "",
    "=== YOUR TASK ===",
    "Extract and structure the findings into the report JSON. Where the notes " +
      "do not cover a section, fill it with your best clearly-labeled estimate instead " +
      "of leaving it empty.",
    "",
    "HARD LIMITS — the response is rejected if you exceed ANY of these:",
    "- EXACTLY 3 items in each list (never more).",
    "- Every `summary` is ONE sentence, max 300 characters.",
    "- Every other field is max 220 characters.",
    "- No field may repeat the same sentence in another field.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences, no commentary. " +
      "The JSON must have EXACTLY these keys and shapes:",
    REPORT_JSON_SHAPE,
  ].join("\n");
}

/** Exact JSON shape the synthesis phase must produce (matches ReportContentSchema). */
const REPORT_JSON_SHAPE = [
  "{",
  '  "marketSize": { "summary": "<string>", "estimatedValue": "<string>", "growthRate": "<string>", "trends": ["<string>"] },',
  '  "growthOpportunities": [ { "summary": "<string>", "opportunity": "<string>", "rationale": "<string>", "effort": "LOW"|"MEDIUM"|"HIGH", "impact": "LOW"|"MEDIUM"|"HIGH" } ],',
  '  "customerSegments": [ { "summary": "<string>", "name": "<string>", "description": "<string>", "size": "<string>", "needs": ["<string>"], "channels": ["<string>"] } ],',
  '  "topCompetitors": [ { "summary": "<string>", "name": "<string>", "positioning": "<string>", "strengths": ["<string>"], "weaknesses": ["<string>"], "pricing": "<string>" } ],',
  '  "unservedNiches": [ { "summary": "<string>", "niche": "<string>", "description": "<string>", "evidence": "<string>" } ],',
  '  "commonObjections": [ { "summary": "<string>", "objection": "<string>", "frequency": "LOW"|"MEDIUM"|"HIGH", "counterStrategy": "<string>" } ],',
  '  "popularContentThemes": [ { "summary": "<string>", "theme": "<string>", "platforms": ["<string>"], "exampleAngle": "<string>" } ],',
  '  "keywords": [ { "summary": "<string>", "keyword": "<string>", "intent": "INFORMATIONAL"|"COMMERCIAL"|"TRANSACTIONAL"|"NAVIGATIONAL", "estimatedSearchDemand": "<string>", "difficulty": "LOW"|"MEDIUM"|"HIGH", "opportunity": "<string>" } ],',
  '  "pricingInsights": [ { "summary": "<string>", "insight": "<string>", "priceRange": "<string>", "positioning": "<string>" } ],',
  '  "painPoints": [ { "summary": "<string>", "painPoint": "<string>", "affectedSegment": "<string>", "severity": "LOW"|"MEDIUM"|"HIGH", "howBusinessSolvesIt": "<string>" } ]',
  "}",
].join("\n");

function reportTypeLabel(type: ReportTypeValue): string {
  switch (type) {
    case "MARKET":
      return "market research";
    case "COMPETITOR":
      return "competitor research";
    case "CUSTOMER":
      return "customer research";
    case "TREND":
      return "trend research";
    case "SEO":
      return "SEO research";
  }
}

function buildTaskBrief(type: ReportTypeValue): string {
  switch (type) {
    case "MARKET":
      return "Analyze the overall market: size, growth opportunities, customer " +
        "segments, pricing insights and unserved niches. Focus on market-level " +
        "evidence, not individual competitors.";
    case "COMPETITOR":
      return "Profile the top competitors: positioning, strengths, weaknesses, " +
        "pricing and content strategy. Focus on who this business is really " +
        "competing with and where they are beatable.";
    case "CUSTOMER":
      return "Research the customers: segments, problems, goals, objections and " +
        "buying behavior. Focus on how real customers describe their needs, in " +
        "their own words.";
    case "TREND":
      return "Identify the trends shaping this industry: rising and fading " +
        "platforms, formats, messaging angles and demand shifts. Focus on what " +
        "is changing and what to do about it now.";
    case "SEO":
      return "Research the search landscape: keywords, intent, estimated search " +
        "demand, difficulty and content themes that rank. Focus on where this " +
        "business can realistically win search traffic.";
  }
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
  const country = str("country");
  const city = str("city");
  const businessDescription = str("businessDescription");
  const websiteUrl = str("websiteUrl");
  const productsServices = Array.isArray(record.productsServices)
    ? record.productsServices.filter((p): p is string => typeof p === "string" && p.length > 0)
    : [];

  if (businessName) lines.push(`Business name: ${businessName}`);
  if (industry) lines.push(`Industry: ${industry}`);
  if (country) lines.push(`Location: ${city ? `${city}, ` : ""}${country}`);
  if (websiteUrl) lines.push(`Website: ${websiteUrl}`);
  if (businessDescription) lines.push(`Business description: ${businessDescription}`);
  if (productsServices.length > 0) {
    lines.push(`Products/services: ${productsServices.join("; ")}`);
  }

  return lines.join("\n");
}
