export * from "./schemas";
export * from "./types";
export * from "./billing";
export * from "./brand";
export * from "./prompt-utils";
export * from "./business-brain";
export * from "./interview";
export * from "./scanner";
export * from "./research";
export * from "./persona";
export * from "./positioning";
export * from "./branding";
export * from "./strategy";
export * from "./content-calendar";
export * from "./content";
export * from "./media";
export * from "./media/storage";
export * from "./video";
export * from "./video/ffmpeg";
export * from "./repurpose";
export * from "./social";
export * from "./publishing";
export * from "./analytics";
export * from "./trends";
export * from "./competitor-intel";
export * from "./meta";
export * from "./linkedin";
export * from "./google-ads";
export * from "./month";
export * from "./capabilities";
export * from "./scraper";
export * from "./community";
export * from "./ads/types";
export * from "./ads/creative";
export * from "./ads/optimizer";
export * from "./ads/analytics";
export * from "./ads/creative-analytics";
export * from "./ads/memory";
export * from "./ads/fatigue";
export * from "./ads/anomalies";
export * from "./ads/experiment";
export * from "./ads/attribution";
export * from "./crm/lead-scoring";
export * from "./crm/sales-insights";
export * from "./learning/learning";
export * from "./learning/memory";
export * from "./learning/strategy";
export * from "./learning/experimentation";
export * from "./learning/recommendations";
export * from "./learning/autopilot";
export * from "./learning/rules";
// Named ad-hook exports — aliased at the root so they don't collide with the
// video module's lowercase "HOOK_TYPES" / "HookType". Both keep their original
// names when imported from the "@ai-marketing-os/domain" ads subpath.
export { classifyHook, analyzeHookPatterns, HOOK_TYPES as AD_HOOK_TYPES } from "./ads/hooks";
export type { HookType as AdHookType, HookRecord, HookPattern, HookPatternAnalysis } from "./ads/hooks";
export * from "./campaign-goal";
export * from "./plan";
export * from "./approvals/approvals";
export * from "./approvals/collaboration";
// Revenue Intelligence (F75-80, F85-86). Exported explicitly so internal
// helpers reused across modules (mean, contributionMargin) don't collide.
export {
  marketingEfficiency,
  productHealth,
  rankProducts,
  median,
  contributionMargin as economicsContributionMargin,
  mean as economicMean,
} from "./revenue-intel/economics";
export type { ProductEconInput as EconInput, ProductIntel as ProductIntelRow } from "./revenue-intel/economics";
export {
  HEALTH_DIMENSION_LABELS,
  scoreHealth,
  fmtMoney,
  mean as healthMean,
} from "./revenue-intel/health";
export type {
  HealthDimensionKey,
  HealthInputs,
  HealthDimension,
  HealthResult,
} from "./revenue-intel/health";
export { forecastRanges, nextPeriodForecast, linearTrend, stddev } from "./revenue-intel/forecasting";
export type { ForecastPoint, ForecastRange } from "./revenue-intel/forecasting";
export { contributionMargin as offerContributionMargin, maxSafeDiscount, marginAfterDiscount, evaluateOffer, generateOfferOptions } from "./revenue-intel/offers";
export type { OfferProduct, OfferOption, OfferInput } from "./revenue-intel/offers";
export * from "./revenue-intel/pricing";
export * from "./revenue-intel/executive";
