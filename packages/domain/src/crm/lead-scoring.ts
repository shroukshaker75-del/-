// ─── Feature 51: AI lead scoring — deterministic hot/warm/cold ───────────────
// Pure scoring of a lead into HOT / WARM / COLD from the signals the spec
// names: behavior (pages viewed, messages), source, product interest, and
// purchase intent. Every factor is itemized so the score is explainable in
// the CRM UI (`scoreBreakdown`), not a black-box number.

export type LeadScoreLabel = "HOT" | "WARM" | "COLD";

export interface LeadMessage {
  from?: string | null;
  body?: string | null;
}

export interface LeadScoringContext {
  /** Source category: MANUAL | CAMPAIGN | SOCIAL | WEBSITE | REFERRAL … */
  source: string;
  /** Platform label (META | GOOGLE | TIKTOK …). */
  platform?: string | null;
  /** Page paths/urls the lead visited (behavior). */
  pagesViewed?: string[] | null;
  /** Message exchanges (behavior). */
  messages?: LeadMessage[] | null;
  /** Product/service the lead is interested in. */
  productInterest?: string | null;
  /** 0-100 purchase intent (self-reported or inferred). */
  purchaseIntent?: number | null;
  /** Legacy JSON: { signals: string[] } from the earlier keyword heuristic. */
  engagementSignals?: unknown;
  /** Lead lifecycle status (NEW | ENGAGING | QUALIFIED | LOST). */
  status?: string | null;
}

export interface ScoreFactor {
  name: string;
  points: number;
  note: string;
}

export interface LeadScoreResult {
  label: LeadScoreLabel;
  /** 0-100 composite. */
  score: number;
  factors: ScoreFactor[];
  reason: string;
}

export const HOT_THRESHOLD = 70;
export const WARM_THRESHOLD = 40;

const SOURCE_WEIGHT: Record<string, number> = {
  WEBSITE: 8,
  ORGANIC: 7,
  REFERRAL: 8,
  CAMPAIGN: 5,
  SOCIAL: 4,
  MANUAL: 3,
  EMAIL: 5,
};

/** Legacy string-signal keyword overlay (kept behind every legacy lead). */
export function scoreFromSignalText(text: string): number {
  if (!text) return 0;
  const t = text.toLowerCase();
  let value = 0;
  if (/budget|approved|ready to buy|purchase order|quote|pricing/i.test(t)) value += 8;
  if (/interested|demo|call|meeting|trial|sign up/i.test(t)) value += 4;
  if (/highly engaged|decision maker|owner|ceo|founder|manager/i.test(t)) value += 3;
  if (/maybe|considering|later|not sure|someday/i.test(t)) value -= 4;
  if (/no thanks|not interested|unsubscribe/i.test(t)) value -= 8;
  return value;
}

/** Extract message bodies from a messages array. */
export function messageBodies(messages?: LeadMessage[] | null): string[] {
  return (messages ?? []).map((m) => String(m.body ?? "")).filter(Boolean);
}

/**
 * Score a lead from its observable signals. Pure + deterministic so the same
 * lead always scores the same — the CRM can re-score on any signal change.
 */
export function scoreLead(ctx: LeadScoringContext): LeadScoreResult {
  const factors: ScoreFactor[] = [];

  // Purchase intent (0-100) is the single strongest signal.
  let intent = typeof ctx.purchaseIntent === "number" ? ctx.purchaseIntent : 0;
  if (intent <= 0) {
    intent = Math.max(0, Math.min(100, scoreFromSignalText(JSON.stringify(ctx.engagementSignals ?? ""))));
  }
  if (intent > 0 && typeof ctx.purchaseIntent === "number" && ctx.purchaseIntent > 0) {
    factors.push({ name: "purchase-intent", points: +(intent * 0.5).toFixed(1), note: "Reported/inferred purchase intent." });
  } else if (intent > 0) {
    factors.push({ name: "purchase-intent", points: +(intent * 0.5).toFixed(1), note: "Inferred from engagement signals." });
  }

  // Behavior: pages viewed (up to 10 pts) + messages (up to 12 pts).
  const pages = Array.isArray(ctx.pagesViewed) ? ctx.pagesViewed.filter(Boolean) : [];
  if (pages.length > 0) {
    factors.push({ name: "behavior", points: Math.min(10, pages.length * 2), note: `${Math.min(pages.length, 5)} page(s) viewed.` });
  }
  const msgs = messageBodies(ctx.messages);
  if (msgs.length > 0) {
    factors.push({
      name: "behavior",
      points: Math.min(12, msgs.length * 4),
      note: `${Math.min(msgs.length, 3)} message exchange(s).`,
    });
  }

  // Source weight.
  const sourcePts = SOURCE_WEIGHT[ctx.source] ?? 3;
  factors.push({ name: "source", points: sourcePts, note: `${ctx.source} leads convert at a proven rate.` });

  // Product interest is a strong intent proxy.
  if (ctx.productInterest) {
    factors.push({ name: "product-interest", points: 8, note: `Interested in "${ctx.productInterest}".` });
  }

  // Legacy engagement signals keyword overlay (cap contribution).
  const legacy = scoreFromSignalText(JSON.stringify(ctx.engagementSignals ?? ""));
  if (legacy !== 0) {
    factors.push({ name: "engagement", points: Math.max(-8, Math.min(8, legacy)), note: "Keyword signals in notes/engagement text." });
  }

  // Lifecycle status nudges.
  const statusBoost =
    ctx.status === "QUALIFIED" ? 10 : ctx.status === "ENGAGING" ? 5 : ctx.status === "LOST" ? -30 : 0;
  if (statusBoost !== 0) {
    factors.push({ name: "status", points: statusBoost, note: `Lead status is ${ctx.status}.` });
  }

  const score = Math.max(0, Math.min(100, factors.reduce((sum, f) => sum + f.points, 0)));
  const label: LeadScoreLabel = score >= HOT_THRESHOLD ? "HOT" : score >= WARM_THRESHOLD ? "WARM" : "COLD";

  const hadSignals =
    intent > 0 || pages.length > 0 || msgs.length > 0 || Boolean(ctx.productInterest) || legacy !== 0;

  const strongest = [...factors].sort((a, b) => b.points - a.points);
  const reason =
    strongest.length > 0
      ? hadSignals || score >= WARM_THRESHOLD
        ? `${label} — driven by ${strongest.slice(0, 3).map((f) => `${f.name} (+${f.points})`).join(", ")} (total ${score}/100).`
        : `${label} — no engagement signals recorded yet (total ${score}/100).`
      : `${label} — no signals scored yet (${score}/100).`;

  return { label, score, factors, reason };
}