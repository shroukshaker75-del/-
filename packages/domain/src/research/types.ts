import { z } from "zod";

// ─── Canonical types for the Market Research Agent ─────────────────────────
// Shared by the web API route, the background worker, and the research engine.

// ─── Report types ─────────────────────────────────────────────────────────────

export const ReportTypeSchema = z.enum([
  "MARKET",
  "COMPETITOR",
  "CUSTOMER",
  "TREND",
  "SEO",
]);

export type ReportTypeValue = z.infer<typeof ReportTypeSchema>;

/** Human-readable labels, in display order. Used by the research UI. */
export const REPORT_TYPE_LABELS: Record<ReportTypeValue, string> = {
  MARKET: "Market Research",
  COMPETITOR: "Competitor Research",
  CUSTOMER: "Customer Research",
  TREND: "Trend Research",
  SEO: "SEO Research",
};

// ─── Report content (structured output of the research engine) ───────────────
//
// Size bounds are load-bearing, not cosmetic. This schema is handed to the
// gateway as `responseSchema`, so `maxItems` / `maxLength` become hard caps the
// provider honours while generating. The report is one JSON object with 10
// sections and unbounded it overruns the output cap, coming back as truncated
// JSON that fails validation — measured as 12,102 prompt tokens burned across
// 6 phase-2 calls that returned nothing.
//
// The limits are deliberately generous relative to what the synthesis prompt
// asks for (3 items per list, ~1-sentence fields) so a chatty-but-valid report
// still passes. They exist to stop the runaway, not to enforce style.

/** Cap on items per list section — the synthesis prompt asks for 3. */
const MAX_LIST_ITEMS = 4;
/** Cap on the one-sentence `summary` that opens every section. */
const MAX_SUMMARY_CHARS = 300;
/** Cap on the remaining free-text report fields. */
const MAX_FIELD_CHARS = 220;

export const MarketSizeSchema = z.object({
  summary: z.string().max(MAX_SUMMARY_CHARS),
  estimatedValue: z.string().max(MAX_FIELD_CHARS),
  growthRate: z.string().max(MAX_FIELD_CHARS),
  trends: z.array(z.string().max(MAX_FIELD_CHARS)).max(MAX_LIST_ITEMS),
});

export const GrowthOpportunitySchema = z.object({
  summary: z.string().max(MAX_SUMMARY_CHARS),
  opportunity: z.string().max(MAX_FIELD_CHARS),
  rationale: z.string().max(MAX_FIELD_CHARS),
  effort: z.enum(["LOW", "MEDIUM", "HIGH"]),
  impact: z.enum(["LOW", "MEDIUM", "HIGH"]),
});

export const CustomerSegmentSchema = z.object({
  summary: z.string().max(MAX_SUMMARY_CHARS),
  name: z.string().max(MAX_FIELD_CHARS),
  description: z.string().max(MAX_FIELD_CHARS),
  size: z.string().max(MAX_FIELD_CHARS),
  needs: z.array(z.string().max(MAX_FIELD_CHARS)).max(MAX_LIST_ITEMS),
  channels: z.array(z.string().max(MAX_FIELD_CHARS)).max(MAX_LIST_ITEMS),
});

export const CompetitorProfileSchema = z.object({
  summary: z.string().max(MAX_SUMMARY_CHARS),
  name: z.string().max(MAX_FIELD_CHARS),
  positioning: z.string().max(MAX_FIELD_CHARS),
  strengths: z.array(z.string().max(MAX_FIELD_CHARS)).max(MAX_LIST_ITEMS),
  weaknesses: z.array(z.string().max(MAX_FIELD_CHARS)).max(MAX_LIST_ITEMS),
  pricing: z.string().max(MAX_FIELD_CHARS),
});

export const UnservedNicheSchema = z.object({
  summary: z.string().max(MAX_SUMMARY_CHARS),
  niche: z.string().max(MAX_FIELD_CHARS),
  description: z.string().max(MAX_FIELD_CHARS),
  evidence: z.string().max(MAX_FIELD_CHARS),
});

export const ObjectionSchema = z.object({
  summary: z.string().max(MAX_SUMMARY_CHARS),
  objection: z.string().max(MAX_FIELD_CHARS),
  frequency: z.enum(["LOW", "MEDIUM", "HIGH"]),
  counterStrategy: z.string().max(MAX_FIELD_CHARS),
});

export const ContentThemeSchema = z.object({
  summary: z.string().max(MAX_SUMMARY_CHARS),
  theme: z.string().max(MAX_FIELD_CHARS),
  platforms: z.array(z.string().max(MAX_FIELD_CHARS)).max(MAX_LIST_ITEMS),
  exampleAngle: z.string().max(MAX_FIELD_CHARS),
});

export const KeywordInsightSchema = z.object({
  summary: z.string().max(MAX_SUMMARY_CHARS),
  keyword: z.string().max(MAX_FIELD_CHARS),
  intent: z.enum(["INFORMATIONAL", "COMMERCIAL", "TRANSACTIONAL", "NAVIGATIONAL"]),
  estimatedSearchDemand: z.string().max(MAX_FIELD_CHARS),
  difficulty: z.enum(["LOW", "MEDIUM", "HIGH"]),
  opportunity: z.string().max(MAX_FIELD_CHARS),
});

export const PricingInsightSchema = z.object({
  summary: z.string().max(MAX_SUMMARY_CHARS),
  insight: z.string().max(MAX_FIELD_CHARS),
  priceRange: z.string().max(MAX_FIELD_CHARS),
  positioning: z.string().max(MAX_FIELD_CHARS),
});

export const PainPointSchema = z.object({
  summary: z.string().max(MAX_SUMMARY_CHARS),
  painPoint: z.string().max(MAX_FIELD_CHARS),
  affectedSegment: z.string().max(MAX_FIELD_CHARS),
  severity: z.enum(["LOW", "MEDIUM", "HIGH"]),
  howBusinessSolvesIt: z.string().max(MAX_FIELD_CHARS),
});

export const ReportContentSchema = z.object({
  marketSize: MarketSizeSchema,
  growthOpportunities: z.array(GrowthOpportunitySchema).max(MAX_LIST_ITEMS),
  customerSegments: z.array(CustomerSegmentSchema).max(MAX_LIST_ITEMS),
  topCompetitors: z.array(CompetitorProfileSchema).max(MAX_LIST_ITEMS),
  unservedNiches: z.array(UnservedNicheSchema).max(MAX_LIST_ITEMS),
  commonObjections: z.array(ObjectionSchema).max(MAX_LIST_ITEMS),
  popularContentThemes: z.array(ContentThemeSchema).max(MAX_LIST_ITEMS),
  keywords: z.array(KeywordInsightSchema).max(MAX_LIST_ITEMS),
  pricingInsights: z.array(PricingInsightSchema).max(MAX_LIST_ITEMS),
  painPoints: z.array(PainPointSchema).max(MAX_LIST_ITEMS),
});

export type ReportContent = z.infer<typeof ReportContentSchema>;

// ─── Research request (API input) ─────────────────────────────────────────────

export const ResearchRequestSchema = z.object({
  type: ReportTypeSchema,
  notes: z.string().trim().max(2000).optional(),
  organizationId: z.string().trim().min(1).optional(),
});

export type ResearchRequest = z.infer<typeof ResearchRequestSchema>;

// ─── Grounding citation ───────────────────────────────────────────────────────
// Not bounded by MAX_FIELD_CHARS: a citation is a verbatim web title/URL, not
// report prose, and truncating one makes it unresolvable.

export const ReportSourceSchema = z.object({
  title: z.string(),
  uri: z.string(),
});

export type ReportSource = z.infer<typeof ReportSourceSchema>;

export const ReportSourcesSchema = z.array(ReportSourceSchema);

export type ReportSources = z.infer<typeof ReportSourcesSchema>;
