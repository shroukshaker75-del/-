import { AUDIT_SCORE_KEYS, type ScrapeResult } from "./types";

// ─── Audit prompt builder ─────────────────────────────────────────────────────
// Content here is promptware, not logic: it shapes the LLM's answer the same way
// the interview engine shapes its prompts. The engine in audit-engine.ts owns all
// validation and clamping afterwards.

export const MARKETING_STRATEGIST_SYSTEM_PROMPT =
  "You are the Marketing Strategist: a senior brand, content, website, SEO, conversion " +
  "and social-media growth strategist with 15+ years of experience auditing small and " +
  "medium businesses. You give honest, practical, prioritized advice. You always ground " +
  "your assessment in the actual website data the user gives you, and you never invent " +
  "facts about the business. You write in plain English, keep findings specific enough to " +
  "act on, and always pick one biggest opportunity that would move the needle the most.";

const SCORE_KEYS_JSON = AUDIT_SCORE_KEYS.map((k) => `"${k}"`).join(", ");

/**
 * Build the user prompt for one audit run.
 *
 * `brain` is intentionally `unknown`: it can be a parsed BrainSnapshot, a raw
 * Prisma BusinessBrain row, or nothing. We defensively pick off the few fields
 * the strategist needs so the audit never depends on a DB shape.
 */
export function buildAuditPrompt(scraped: ScrapeResult, brain?: unknown): string {
  const brainContext = serializeBrainContext(brain);
  const siteContext = serializeScrapeContext(scraped);

  return [
    "Audit the following website for a business and produce a marketing audit.",
    "",
    brainContext.length > 0
      ? "=== BUSINESS CONTEXT (from the Business Brain) ==="
      : "=== BUSINESS CONTEXT ===",
    brainContext.length > 0 ? brainContext : "(none provided)",
    "",
    "=== SCRAPED WEBSITE DATA ===",
    siteContext,
    "",
    "=== YOUR TASK ===",
    "Score the business across six categories from 0 to 100 (integers or one-decimal " +
      "numbers are fine):",
    SCORE_KEYS_JSON,
    "",
    "For each category write 2-4 short, specific findings (what works and what is missing " +
      "or weak), grounded in the scraped data above. Do not invent page content that you " +
      "cannot see in the scraped data.",
    "",
    "Then provide:",
    "- biggestOpportunity: a single sentence naming the ONE change that would move the " +
      "needle most for this business.",
    "- summary: a 2-3 sentence overview of the overall marketing health of the website.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences, no commentary. The JSON " +
    "must have exactly these keys:",
    `{"scores": {${SCORE_KEYS_JSON}}, "findings": {${SCORE_KEYS_JSON}}, "biggestOpportunity": "<string>", "summary": "<string>"}`,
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
  const primaryGoal = str("primaryGoal");
  const primaryGoalDescription = str("primaryGoalDescription");
  const businessDescription = str("businessDescription");
  const productsServices = Array.isArray(record.productsServices)
    ? record.productsServices.filter((p): p is string => typeof p === "string" && p.length > 0)
    : [];

  if (businessName) lines.push(`Business name: ${businessName}`);
  if (industry) lines.push(`Industry: ${industry}`);
  if (primaryGoal) {
    const label = primaryGoal.toLowerCase().replaceAll("_", " ");
    const goal = primaryGoalDescription ? `${label} — ${primaryGoalDescription}` : label;
    lines.push(`Primary goal: ${goal}`);
  }
  if (businessDescription) lines.push(`Business description: ${businessDescription}`);
  if (productsServices.length > 0) {
    lines.push(`Products/services: ${productsServices.join("; ")}`);
  }

  return lines.join("\n");
}

function serializeScrapeContext(scraped: ScrapeResult): string {
  const lines: string[] = [];

  lines.push(`URL: ${scraped.url}`);
  lines.push(`Final URL after redirects: ${scraped.finalUrl}`);
  lines.push(`HTTP status: ${scraped.statusCode}`);
  lines.push(
    `Page title: ${scraped.title.trim().length > 0 ? scraped.title : "(empty)"}`,
  );
  if (scraped.metaDescription) {
    lines.push(`Meta description: ${scraped.metaDescription}`);
  }
  if (scraped.metaKeywords) {
    lines.push(`Meta keywords: ${scraped.metaKeywords}`);
  }
  if (scraped.ogTags.ogTitle || scraped.ogTags.ogDescription) {
    lines.push(
      `Open Graph: title="${scraped.ogTags.ogTitle ?? "-"}" description="${scraped.ogTags.ogDescription ?? "-"}"`,
    );
  }
  if (scraped.headings.length > 0) {
    const sample = scraped.headings.slice(0, 30);
    lines.push(`Headings (first ${Math.min(30, sample.length)}):`);
    for (const heading of sample) {
      lines.push(`  h${heading.level}: ${heading.text}`);
    }
  }
  lines.push(
    `Links: ${scraped.links.count} total (${scraped.links.internal} internal, ${scraped.links.external} external)`,
  );
  if (scraped.links.topInternal.length > 0) {
    lines.push(`Top internal links: ${scraped.links.topInternal.join(", ")}`);
  }
  if (scraped.links.topExternal.length > 0) {
    lines.push(`Top external links: ${scraped.links.topExternal.join(", ")}`);
  }
  lines.push(
    `Images: ${scraped.images.count} total, ${scraped.images.withAlt} with alt text, ${scraped.images.withoutAlt} without alt text`,
  );
  lines.push(`Has call-to-action: ${scraped.hasCta ? "yes" : "no"}`);
  lines.push(`Has contact info (email/phone/address): ${scraped.hasContact ? "yes" : "no"}`);
  lines.push(
    `Has social media links: ${scraped.hasSocialLinks ? "yes" : "no"}`,
  );
  lines.push(`Shows pricing on page: ${scraped.hasPricing ? "yes" : "no"}`);
  if (scraped.productNames.length > 0) {
    lines.push(`Products/services mentioned: ${scraped.productNames.join(", ")}`);
  }

  const bodySample = scraped.text.trim();
  if (bodySample.length > 0) {
    const snippet = bodySample.slice(0, 6000);
    lines.push("");
    lines.push("Body text sample (first 6000 characters):");
    lines.push(snippet);
  }

  return lines.join("\n");
}