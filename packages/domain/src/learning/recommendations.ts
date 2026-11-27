// ─── Feature 57: AI recommendations center ───────────────────────────────────
// Pure, deterministic generation of the Command Center cards. Sources: anomaly
// alerts (Feature 47), the winning creative scan (Feature 43), content topic
// use, budget recommendations, and fatigue counts. Each recommendation carries
// an action label (Fix it / Generate content / Review) that the UI turns into
// a button, plus a dedupeKey so the route never stacks duplicate OPEN cards.

export type RecommendationPriority = "URGENT" | "HIGH" | "MEDIUM" | "LOW";

export interface AnomalyInput {
  title: string;
  severity: "critical" | "warning";
  campaign?: string | null;
  detail?: string | null;
  entityId?: string | null;
}

export interface WinningScanInput {
  creativeId: string;
  label: string;
  platform?: string | null;
  /** How much better than the average, as a multiplier (e.g. 2 = 2x). */
  outperform: number;
}

export interface BudgetReminderInput {
  subject: string;
  recommendation: string;
  reasoning: string;
  action: string;
}

export interface RecommendationSource {
  anomalies: AnomalyInput[];
  winningCreative: WinningScanInput | null;
  /** Content topic not used for X days. */
  staleTopic: { topic: string | null; daysSinceLastUse: number } | null;
  budget?: BudgetReminderInput[];
  fatiguedCount: number;
}

export interface DraftRecommendation {
  priority: RecommendationPriority;
  category: string;
  title: string;
  detail: string;
  action: string;
  actionLabel: string;
  href: string;
  source: string;
  payload?: Record<string, unknown>;
  dedupeKey: string;
}

export function generateRecommendations(src: RecommendationSource): DraftRecommendation[] {
  const out: DraftRecommendation[] = [];

  // Anomalies are the urgent lane — CPA/fatigue spikes get "Fix it".
  for (const a of src.anomalies) {
    if (a.severity !== "critical") continue;
    out.push({
      priority: "URGENT",
      category: "EFFICIENCY",
      title: a.title,
      detail: a.detail ?? "Ad performance degraded; review and fix before spend compounds the loss.",
      action: "FIX",
      actionLabel: "Fix it",
      href: a.campaign ? `/ads?intel` : "/ads?intel",
      source: "ANOMALY",
      payload: { campaign: a.campaign ?? null, entityId: a.entityId ?? null },
      dedupeKey: `anomaly:${a.title}`,
    });
  }

  // Winning creative → scale it.
  if (src.winningCreative && src.winningCreative.outperform >= 1.3) {
    const w = src.winningCreative;
    out.push({
      priority: "HIGH",
      category: "GROWTH",
      title: `"${w.label}" outperforms by ${Math.round((w.outperform - 1) * 100)}%.`,
      detail: "Generate variations of this winning creative before it fatigues.",
      action: "GENERATE",
      actionLabel: "Generate content",
      href: "/ads?intel",
      source: "WINNING_CREATIVE",
      payload: { creativeId: w.creativeId },
      dedupeKey: `winning:${w.creativeId}`,
    });
  }

  // Stale content topic → resurrect it.
  if (src.staleTopic && src.staleTopic.daysSinceLastUse >= 14) {
    out.push({
      priority: src.staleTopic.daysSinceLastUse >= 30 ? "HIGH" : "MEDIUM",
      category: "CONTENT",
      title: `Content topic ${src.staleTopic.topic ? `"${src.staleTopic.topic}" ` : ""}unused for ${src.staleTopic.daysSinceLastUse} days.`,
      detail: "Audiences that engaged with this topic will respond again — bring it back.",
      action: "GENERATE",
      actionLabel: "Generate content",
      href: "/content",
      source: "CONTENT_TOPIC",
      payload: { topic: src.staleTopic.topic ?? null },
      dedupeKey: `topic:${src.staleTopic.topic ?? "untagged"}`,
    });
  }

  // Budget reminders (scale up / scale down wins).
  for (const b of src.budget ?? []) {
    out.push({
      priority: b.action === "scale_up" ? "HIGH" : "MEDIUM",
      category: "BUDGET",
      title: b.subject,
      detail: b.recommendation + " " + b.reasoning,
      action: b.action === "scale_up" ? "ADJUST" : "REVIEW",
      actionLabel: b.action === "scale_up" ? "Review budget" : "Review",
      href: "/budget",
      source: "BUDGET",
      payload: { subject: b.subject, action: b.action },
      dedupeKey: `budget:${b.subject}`,
    });
  }

  // Empty state — the Command Center should never look dead.
  if (out.length === 0 && src.fatiguedCount === 0) {
    out.push({
      priority: "LOW",
      category: "CLEAR",
      title: "No urgent recommendations right now.",
      detail: "Your accounts look healthy. New analysis will surface actions here automatically.",
      action: "REVIEW",
      actionLabel: "Review",
      href: "/dashboard",
      source: "SYSTEM",
      dedupeKey: "system:all-clear",
    });
  }

  return out;
}