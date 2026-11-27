// ─── Epistemic classification (known / inferred / predicted) ───────────────
// DETERMINISTIC from evidence source — the LLM never assigns these tags.
// Same input → same tag, every time.

export type Epistemic = "known" | "inferred" | "predicted";

export type EvidenceSource =
  | "BUSINESS_BRAIN"
  | "APPROVED_DOCUMENT"
  | "ANALYTICS_FACT"
  | "CRM_RECORD"
  | "AD_PLATFORM"
  | "ATTRIBUTION_MODEL"
  | "SCORING_MODEL"
  | "FORECAST_ENGINE"
  | "LLM_ANALYSIS";

const KNOWN_SOURCES: ReadonlySet<string> = new Set([
  "BUSINESS_BRAIN",
  "APPROVED_DOCUMENT",
  "ANALYTICS_FACT",
  "CRM_RECORD",
  "AD_PLATFORM",
]);

const PREDICTED_SOURCES: ReadonlySet<string> = new Set(["FORECAST_ENGINE"]);

export interface EpistemicEvidence {
  source: string;
}

export function classifyEpistemic(evidence: EpistemicEvidence[]): Epistemic {
  if (evidence.length === 0) return "inferred";
  if (evidence.some((e) => PREDICTED_SOURCES.has(e.source))) return "predicted";
  if (evidence.every((e) => KNOWN_SOURCES.has(e.source))) return "known";
  return "inferred";
}

export function epistemicBadge(e: string): Epistemic {
  if (e === "known" || e === "KNOWN") return "known";
  if (e === "predicted" || e === "PREDICTED") return "predicted";
  return "inferred";
}
