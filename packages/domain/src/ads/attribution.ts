// ─── Feature 49: Multi-touch attribution — 4 models over conversion journeys ──
// Distributes conversion revenue across the touch sources of each journey using
// first-touch, last-touch, linear, or time-decay weighting. Deterministic;
// runs read-time over stored ConversionEvents so no data is mutated.

import { round2 } from "./optimizer";

export type AttributionModel = "FIRST_TOUCH" | "LAST_TOUCH" | "LINEAR" | "TIME_DECAY";

export const ATTRIBUTION_MODELS: AttributionModel[] = ["FIRST_TOUCH", "LAST_TOUCH", "LINEAR", "TIME_DECAY"];

export interface AttributionTouch {
  conversionId: string;
  sourceKey: string;
  occurredAt: Date | string;
  eventType: string;
}

export interface AttributionConversion extends AttributionTouch {
  value: number;
}

export interface AttributionRow {
  sourceKey: string;
  attributedRevenue: number;
  share: number;
  conversions: number;
}

export interface AttributionReport {
  models: Record<AttributionModel, AttributionRow[]>;
  totalRevenue: number;
  /** Revenue that could not be attributed (no sourceKey on the purchase). */
  unattributed: number;
}

const DAY_MS = 86_400_000;

function time(t: Date | string): number {
  return new Date(t).getTime();
}

/** Distinct journey touch points: one per sourceKey within a conversion, earliest first. */
function journeyTouches(touches: AttributionTouch[], conversionId: string): AttributionTouch[] {
  const seen = new Map<string, AttributionTouch>();
  for (const t of touches) {
    if (t.conversionId !== conversionId) continue;
    const existing = seen.get(t.sourceKey);
    if (!existing || time(t.occurredAt) < time(existing.occurredAt)) seen.set(t.sourceKey, t);
  }
  return [...seen.values()].sort((a, b) => time(a.occurredAt) - time(b.occurredAt));
}

function decayWeight(ageDays: number, halfLifeDays: number): number {
  return Math.pow(0.5, ageDays / Math.max(halfLifeDays, 1));
}

export function computeAttribution(
  conversions: AttributionConversion[],
  touches: AttributionTouch[],
  opts: { halfLifeDays?: number } = {}
): AttributionReport {
  const halfLifeDays = opts.halfLifeDays ?? 7;
  const totals: Record<AttributionModel, Map<string, { revenue: number; conversions: number }>> = {
    FIRST_TOUCH: new Map(),
    LAST_TOUCH: new Map(),
    LINEAR: new Map(),
    TIME_DECAY: new Map(),
  };
  let totalRevenue = 0;
  let unattributed = 0;

  for (const conversion of conversions) {
    if (conversion.value <= 0) continue;
    totalRevenue += conversion.value;
    const journey = journeyTouches(touches, conversion.conversionId);
    if (journey.length === 0) {
      if (conversion.sourceKey) {
        // The purchase itself is the only touch — credit its own source on every model.
        for (const model of ATTRIBUTION_MODELS) add(totals, model, conversion.sourceKey, conversion.value, 1);
      } else {
        unattributed += conversion.value;
      }
      continue;
    }

    const modelWeights = ATTRIBUTION_MODELS.map((model) => {
      const w = journey.map((t, i) => {
        switch (model) {
          case "FIRST_TOUCH":
            return i === 0 ? 1 : 0;
          case "LAST_TOUCH":
            return i === journey.length - 1 ? 1 : 0;
          case "LINEAR":
            return 1 / journey.length;
          case "TIME_DECAY":
            return decayWeight((time(conversion.occurredAt) - time(t.occurredAt)) / DAY_MS, halfLifeDays);
        }
      });
      const sum = w.length > 0 ? w.reduce((a, b) => a + b, 0) : 0;
      return { model, weights: w, sum };
    });

    journey.forEach((touch, i) => {
      for (const { model, weights: perTouch, sum } of modelWeights) {
        if (sum <= 0) continue;
        add(totals, model, touch.sourceKey, conversion.value * (perTouch[i] / sum), 1);
      }
    });
  }

  const models = {} as Record<AttributionModel, AttributionRow[]>;
  for (const model of ATTRIBUTION_MODELS) {
    models[model] = [...(totals[model] ?? new Map()).entries()]
      .map(([sourceKey, agg]) => ({
        sourceKey,
        attributedRevenue: round2(agg.revenue),
        share: totalRevenue > 0 ? round2((agg.revenue / totalRevenue) * 100) : 0,
        conversions: agg.conversions,
      }))
      .filter((row) => row.attributedRevenue > 0)
      .sort((a, b) => b.attributedRevenue - a.attributedRevenue);
  }

  return { models, totalRevenue: round2(totalRevenue), unattributed: round2(unattributed) };
}

function add(
  totals: Record<AttributionModel, Map<string, { revenue: number; conversions: number }>>,
  model: AttributionModel,
  sourceKey: string,
  revenue: number,
  conversions: number
): void {
  const bucket = totals[model];
  const existing = bucket.get(sourceKey) ?? { revenue: 0, conversions: 0 };
  bucket.set(sourceKey, { revenue: existing.revenue + revenue, conversions: existing.conversions + conversions });
}