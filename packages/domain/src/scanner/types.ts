import { z } from "zod";

// ─── Canonical types for the Website/Business Scanner + Marketing Audit ──────
// Shared by the web API route, the background worker, and the audit engine.

// ─── Scrape result ────────────────────────────────────────────────────────────

export const ScrapeResultSchema = z.object({
  url: z.string().url(),
  finalUrl: z.string().url(),
  strategy: z.enum(["playwright", "fetch"]),
  statusCode: z.number().int(),
  loadTimeMs: z.number().int().nullable(),
  title: z.string(),
  metaDescription: z.string().nullable(),
  metaKeywords: z.string().nullable(),
  ogTags: z.object({
    ogTitle: z.string().nullable(),
    ogDescription: z.string().nullable(),
    ogImage: z.string().nullable(),
  }),
  twitterTags: z.object({
    twitterTitle: z.string().nullable(),
    twitterDescription: z.string().nullable(),
    twitterImage: z.string().nullable(),
  }),
  headings: z.array(
    z.object({
      level: z.number().int().min(1).max(6),
      text: z.string(),
    }),
  ),
  text: z.string(),
  links: z.object({
    count: z.number().int(),
    internal: z.number().int(),
    external: z.number().int(),
    topInternal: z.array(z.string()),
    topExternal: z.array(z.string()),
  }),
  images: z.object({
    count: z.number().int(),
    withAlt: z.number().int(),
    withoutAlt: z.number().int(),
  }),
  hasCta: z.boolean(),
  hasContact: z.boolean(),
  hasSocialLinks: z.boolean(),
  hasPricing: z.boolean(),
  productNames: z.array(z.string()),
});

export type ScrapeResult = z.infer<typeof ScrapeResultSchema>;

// ─── Marketing audit scores (0-100, one per category) ────────────────────────

export const AUDIT_SCORE_KEYS = [
  "brand",
  "content",
  "website",
  "seo",
  "conversion",
  "social",
] as const;

export type AuditScoreKey = (typeof AUDIT_SCORE_KEYS)[number];

export const AuditScoresSchema = z.object({
  brand: z.number(),
  content: z.number(),
  website: z.number(),
  seo: z.number(),
  conversion: z.number(),
  social: z.number(),
});

export type AuditScores = z.infer<typeof AuditScoresSchema>;

/** Human-readable labels, in display order. Used by the scanner UI. */
export const AUDIT_SCORE_LABELS: Record<AuditScoreKey, string> = {
  brand: "Brand Score",
  content: "Content Score",
  website: "Website Score",
  seo: "SEO Score",
  conversion: "Conversion Score",
  social: "Social Score",
};

// ─── Full audit result returned by the LLM ───────────────────────────────────

export const AuditFindingsSchema = z.object({
  brand: z.array(z.string()),
  content: z.array(z.string()),
  website: z.array(z.string()),
  seo: z.array(z.string()),
  conversion: z.array(z.string()),
  social: z.array(z.string()),
});

export type AuditFindings = z.infer<typeof AuditFindingsSchema>;

export const MarketingAuditSchema = z.object({
  scores: AuditScoresSchema,
  findings: AuditFindingsSchema,
  biggestOpportunity: z.string().min(1),
  summary: z.string().min(1),
});

export type MarketingAuditResult = z.infer<typeof MarketingAuditSchema>;

// ─── Lightweight scrape summary (kept out of the LLM prompt/response) ────────

export const ScrapeSummarySchema = z.object({
  url: z.string(),
  finalUrl: z.string(),
  strategy: z.enum(["playwright", "fetch"]),
  statusCode: z.number().int(),
  loadTimeMs: z.number().int().nullable(),
  title: z.string(),
  metaDescription: z.string().nullable(),
  headingCount: z.number().int(),
  linksCount: z.number().int(),
  internalLinks: z.number().int(),
  externalLinks: z.number().int(),
  imagesCount: z.number().int(),
  imagesWithAlt: z.number().int(),
  hasCta: z.boolean(),
  hasContact: z.boolean(),
  hasSocialLinks: z.boolean(),
  hasPricing: z.boolean(),
  productNames: z.array(z.string()),
});

export type ScrapeSummary = z.infer<typeof ScrapeSummarySchema>;