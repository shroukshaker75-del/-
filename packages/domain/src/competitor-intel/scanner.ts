import type { CompetitorSnapshotData } from "./types";

// ─── Feature 30: Competitor Intelligence — LLM analysis builder ───────────────
// Builds a single Gemini structured-output call that turns scraped website
// content + user-supplied competitor context into a full snapshot. Runs on the
// lite model (same tier as the marketing audit).

export interface CompetitorAnalysisInput {
  name: string;
  websiteUrl: string | null;
  scrapedText?: string | null;
  scrapedTitle?: string | null;
  productHints?: string[] | null;
  socialAccounts?: Record<string, unknown> | null;
  knownProducts?: unknown;
  knownPricing?: unknown;
}

export const COMPETITOR_ANALYSIS_PROMPT_ID = "competitor-intel/analyze";

const MAX_SCRAPED_CHARS = 8000;

export function BuildCompetitorAnalysisPrompt(input: CompetitorAnalysisInput): string {
  const social = input.socialAccounts
    ? Object.entries(input.socialAccounts)
        .map(([platform, handle]) => `${platform}: ${String(handle)}`)
        .join(", ")
    : "none provided";
  const knownProducts =
    Array.isArray(input.knownProducts) && input.knownProducts.length > 0
      ? JSON.stringify(input.knownProducts)
      : "none";
  const knownPricing =
    input.knownPricing && JSON.stringify(input.knownPricing) !== "{}"
      ? JSON.stringify(input.knownPricing)
      : "none";
  const productHints =
    input.productHints && input.productHints.length > 0 ? input.productHints.join(", ") : "none";
  const body = input.scrapedText ? input.scrapedText.slice(0, MAX_SCRAPED_CHARS) : "(no page text)";

  return [
    `You are a competitive intelligence analyst for a marketing team.`,
    ``,
    `Analyze the competitor "${input.name}" (${input.websiteUrl ?? "no website"}) and produce a structured ` +
      `intelligence snapshot. Use ONLY the evidence below; do not invent metrics. ` +
      `Where a value is unknown, leave it null.`,
    ``,
    `WEBSITE TITLE: ${input.scrapedTitle ?? "(unknown)"}`,
    `SOCIAL PRESENCE: ${social}`,
    `KNOWN PRODUCTS (from user): ${knownProducts}`,
    `KNOWN PRICING (from user or site): ${knownPricing}`,
    `SITE PRODUCT/HINTS: ${productHints}`,
    ``,
    `WEBSITE TEXT EXCERPT:`,
    body,
    ``,
    `Return one JSON object with these fields:`,
    `- platform: "website" or a social platform name, or null`,
    `- postingFrequency: null or { postsPerWeek: number|null, period: string|null, source: string|null }`,
    `- contentTypes: null or [{ type: string, percentage: number, examples: string[] }]`,
    `- topPosts: null or [{ title: string, url: string|null, type: string|null, engagement: number|null, date: string|null }]`,
    `- engagement: null or { followers: number|null, likes: number|null, comments: number|null, shares: number|null, growthRate: number|null }`,
    `- products: null or [{ name: string, description: string|null, priceRange: string|null }]`,
    `- pricing: null or { model: string|null, range: string|null, tiers: string[] }`,
    `- offers: null or [{ type: string, description: string|null, estimatedValue: string|null }]`,
    `- messaging: null or { themes: string[], tone: string|null, keyMessages: string[] }`,
    `- themes: null or { emerging: string[], consistent: string[], trending: string[] }`,
    `- aiInsight: { text: string } — one tactical sentence: what the competitor does and one implication for us`,
    `- confidence: number 0.0–1.0 — how much of this snapshot is evidence-based vs inferred`,
  ].join("\n");
}

// ─── JSON input coercion ───────────────────────────────────────────────────────

/** Cast a JSON-safe value for Prisma's Json input. Undefined/null → undefined. */
export function toJson(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  return value;
}

/** True when every optional analysis field is empty — used to short-circuit storing an empty snapshot. */
export function isBareSnapshot(data: CompetitorSnapshotData): boolean {
  return (
    !data.postingFrequency &&
    !data.contentTypes &&
    !data.topPosts &&
    !data.engagement &&
    !data.products &&
    !data.pricing &&
    !data.offers &&
    !data.messaging &&
    !data.themes &&
    !data.aiInsight
  );
}