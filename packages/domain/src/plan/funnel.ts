// ─── Funnel aggregation (reads pre-computed FunnelFact rows) ───────────────
// Dashboards read 30 rolled-up rows, never raw events.

export interface FunnelFactRow {
  stage: string;
  value: number;
  date?: string | Date;
  sourceDomain?: string | null;
}

export interface FunnelStageOut {
  key: string;
  label: string;
  value: number;
  rate: number | null;
  source: string;
}

const STAGE_DEFS = [
  { key: "awareness", match: "IMPRESSIONS", label: "Impressions", source: "ads" },
  { key: "consideration", match: "CLICKS", label: "Clicks", source: "ads" },
  { key: "lead", match: "LEADS", label: "Leads", source: "crm" },
  { key: "qualified", match: "MQLS", label: "MQLs", source: "crm" },
  { key: "customer", match: "CUSTOMERS", label: "Customers", source: "crm" },
] as const;

export function aggregateFunnel(facts: FunnelFactRow[]): {
  stages: FunnelStageOut[];
  leak: { from: string; to: string; dropoffPct: number } | null;
} {
  const totals = new Map<string, number>();
  for (const f of facts) {
    totals.set(f.stage, (totals.get(f.stage) ?? 0) + f.value);
  }
  const stages: FunnelStageOut[] = STAGE_DEFS.map((d, i) => {
    const value = totals.get(d.match) ?? 0;
    const prevKey = i > 0 ? STAGE_DEFS[i - 1].match : null;
    const prev = prevKey ? (totals.get(prevKey) ?? 0) : 0;
    return {
      key: d.key,
      label: d.label,
      value,
      rate: i === 0 ? null : prev > 0 ? value / prev : null,
      source: d.source,
    };
  });
  let leak: { from: string; to: string; dropoffPct: number } | null = null;
  for (let i = 1; i < stages.length; i++) {
    const prev = stages[i - 1].value;
    if (prev > 0) {
      const drop = 1 - stages[i].value / prev;
      if (!leak || drop > leak.dropoffPct) {
        leak = { from: stages[i - 1].key, to: stages[i].key, dropoffPct: drop };
      }
    }
  }
  return { stages, leak };
}
