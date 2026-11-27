// ─── Feature 55: AI strategy evolution — the learning loop ──────────────────
// Pure "evolve a strategy one version forward" engine. Input is the current
// strategy's sections plus evidence (learnings + memory), output is a list of
// concrete changes and revised section fragments that the route persists as a
// NEW strategy row (version +1) — never mutating the approved original.
// Loop: strategy -> content -> ads -> results -> analysis -> learning -> here.

import type { LearningFinding } from "./learning";
import type { MemoryPromotion } from "./memory";

export interface StrategyEvolutionSummary {
  /** e.g. { objective, audience, positioning, offer, channels, contentPillars, campaigns, budget, kpis } */
  sections: Record<string, unknown>;
}

export interface StrategyEvolutionInput {
  strategy: StrategyEvolutionSummary;
  learnings: LearningFinding[];
  memory: MemoryPromotion[];
  /** account performance this cycle */
  stats: { revenue: number; spend: number; roas: number | null };
}

export interface StrategyChange {
  area: string;
  change: string;
  reason: string;
}

export interface StrategyEvolutionResult {
  summary: string;
  changes: StrategyChange[];
  /** Partial sections to merge over the current strategy. */
  revised: Record<string, unknown>;
  /** Learnings that drove this revision (kept in MarketingStrategy.basedOnLearnings). */
  usedEvidence: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function evolveStrategyVersion(input: StrategyEvolutionInput): StrategyEvolutionResult {
  const { strategy, learnings, memory, stats } = input;
  const changes: StrategyChange[] = [];
  const revised: Record<string, unknown> = {};
  const usedEvidence: string[] = [];

  const memoryValues = (type: string) =>
    memory.filter((m) => m.elementType === type).map((m) => m.value);
  const _memoryEvidence = (type: string) => memory.filter((m) => m.elementType === type);

  // 1) Platforms proven in memory/learnings → shift channel weight.
  const winPlatforms = [
    ...memoryValues("PLATFORM"),
    ...learnings.filter((l) => l.platform && l.confidence !== "LOW").map((l) => l.platform!),
  ];
  if (winPlatforms.length > 0) {
    const topWin = winPlatforms[0];
    const channels = (strategy.sections.channels as Array<Record<string, unknown>> | undefined) ?? null;
    if (channels && Array.isArray(channels)) {
      const names = channels.map((c) => String(c.name ?? c.platform ?? c));
      if (!names.some((n) => n.toUpperCase() === topWin.toUpperCase())) {
        const revisedChannels = [...channels, { name: topWin, weight: 0 }] as Record<string, unknown>[];
        revised.channels = revisedChannels;
      }
      for (const ch of channels) {
        if (String(ch.name ?? ch.platform)?.toUpperCase() === topWin.toUpperCase()) {
          if (ch.weight !== undefined && Number(ch.weight) < 30) {
            revised.channels = channels.map((c) =>
              c === ch ? { ...c, weight: Math.min(60, Number(c.weight) + 10) } : c
            );
            changes.push({
              area: "channels",
              change: `Raise ${topWin} weight to ${Math.min(60, Number(ch.weight) + 10)}%.`,
              reason: `${topWin} is a proven winner (memory/learning).`,
            });
            usedEvidence.push(topWin);
          }
        }
      }
    } else {
      changes.push({
        area: "channels",
        change: `Prioritize ${topWin} in the channel mix.`,
        reason: `${topWin} is a proven winner (memory/learning).`,
      });
      usedEvidence.push(topWin);
    }
  }

  // 2) Proven formats/offers/hooks → content pillar lean.
  const formats = memoryValues("FORMAT");
  if (formats.length > 0) {
    const format = formats[0];
    changes.push({
      area: "contentPillar",
      change: `Lead with the "${format}" format in new content.`,
      reason: `Evidence says ${format} outperforms on CTR.`,
    });
    usedEvidence.push(format);
  }

  // 3) KPIs: degrade a below-target ROAS into a KPI milestone.
  if (stats.spend > 0 && stats.revenue > 0) {
    const roas = stats.roas ?? stats.revenue / stats.spend;
    if (roas < 1.5) {
      changes.push({
        area: "kpis",
        change: "Keep CPA reduction as the headline KPI this cycle.",
        reason: `ROAS is ${round2(roas)} — efficiency, not scale, is the constraint.`,
      });
    } else {
      changes.push({
        area: "kpis",
        change: "Shift KPI to revenue growth while ROAS stays above target.",
        reason: `ROAS is ${round2(roas)} — budget can scale without bleeding efficiency.`,
      });
    }
  }

  // 4) Budget leaning toward the proven source.
  const winPlatform = winPlatforms[0] ?? null;
  if (winPlatform) {
    changes.push({
      area: "budget",
      change: `Move ~10% of budget toward ${winPlatform}.`,
      reason: `${winPlatform} demonstrates the strongest return evidence.`,
    });
    const budget = strategy.sections.budget;
    if (budget && typeof budget === "number") {
      revised.budget = { deltaPct: 10, direction: winPlatform };
    }
  }

  // Guard the "no changes" case.
  if (changes.length === 0) {
    changes.push({
      area: "hold",
      change: "Hold strategy — no evidence of material change this cycle.",
      reason: "Learnings/memory produced no deviation strong enough to revise.",
    });
  }

  const summary =
    changes.length > 0
      ? `Version +1: ${changes.slice(0, 3).map((c) => c.change).join(" ")}`
      : "No revision warranted this cycle.";

  return { summary, changes, revised, usedEvidence };
}