// ─── Feature 52: AI sales insights — cross-source analysis ──────────────────
// Pure aggregation over per-source CRM rows that explains *why* one channel
// drives quantity and another drives quality ("TikTok produces leads, Google
// produces higher AOV"). Computed read-time from Customer/Deal/Revenue/Lead
// data — nothing is persisted, so it always reflects the current DB.

export interface SourceSalesRow {
  /** Platform or source key (TIKTOK, GOOGLE, META, WEBSITE …). */
  source: string;
  leads: number;
  customers: number;
  revenue: number;
  spend?: number | null;
}

export type SalesInsightKind =
  | "LEAD_VOLUME"
  | "AOV"
  | "CONVERSION"
  | "ROAS"
  | "EFFICIENCY";

export interface SalesInsight {
  kind: SalesInsightKind;
  headline: string;
  detail: string;
  /** Source this insight is about, or null if account-wide. */
  source: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function buildSalesInsights(rows: SourceSalesRow[]): SalesInsight[] {
  const active = rows.filter((r) => r.leads > 0 || r.revenue > 0 || r.customers > 0);
  if (active.length === 0) return [];

  const insights: SalesInsight[] = [];

  // Lead volume leader.
  const volumeLeader = [...active].sort((a, b) => b.leads - a.leads)[0];
  if (volumeLeader.leads > 0) {
    insights.push({
      kind: "LEAD_VOLUME",
      headline: `${volumeLeader.source} produces ${volumeLeader.leads} lead(s) — the most of any source.`,
      detail: `${volumeLeader.leads}/${active.reduce((s, r) => s + r.leads, 0)} of all leads originate from ${volumeLeader.source}.`,
      source: volumeLeader.source,
    });
  }

  // AOV leader (customers-based, falling back to leads).
  const withAov = active
    .map((r) => ({ row: r, aov: (r.customers > 0 ? r.customers : r.leads) > 0 ? r.revenue / (r.customers > 0 ? r.customers : r.leads) : 0 }))
    .filter((x) => x.aov > 0)
    .sort((a, b) => b.aov - a.aov);
  const aovLeader = withAov[0];
  if (aovLeader) {
    const second = withAov[1];
    const cross =
      second && volumeLeader.source !== aovLeader.row.source
        ? ` while ${volumeLeader.source} converts at a lower average ($${round2(second.aov)}).`
        : ".";
    insights.push({
      kind: "AOV",
      headline: `${aovLeader.row.source} delivers highest average order value at $${round2(aovLeader.aov)}${cross}`,
      detail: `AOV computed from ${aovLeader.row.customers > 0 ? aovLeader.row.customers + " customer(s)" : aovLeader.row.leads + " lead(s)"} generating $${round2(aovLeader.row.revenue)} revenue.`,
      source: aovLeader.row.source,
    });
  }

  // Lead -> customer conversion rate.
  const convRate = (r: SourceSalesRow) => (r.leads > 0 ? r.customers / r.leads : 0);
  const withConv = active.filter((r) => r.leads > 0).sort((a, b) => convRate(b) - convRate(a));
  if (withConv[0] && withConv[0].customers > 0) {
    const top = withConv[0];
    insights.push({
      kind: "CONVERSION",
      headline: `${top.source} converts lead-to-customer at ${Math.round(convRate(top) * 100)}%.`,
      detail: `${top.customers} of ${top.leads} leads from ${top.source} became customers — the strongest sales-funnel efficiency.`,
      source: top.source,
    });
  }

  // ROAS when spend is known.
  const withRoas = active.filter((r) => r.spend && r.spend > 0 && r.revenue > 0).sort(
    (a, b) => (b.revenue / (b.spend ?? 1)) - (a.revenue / (a.spend ?? 1))
  );
  if (withRoas[0]) {
    const top = withRoas[0];
    insights.push({
      kind: "ROAS",
      headline: `${top.source} returns $${round2(top.revenue / (top.spend ?? 1))} per $1 spent.`,
      detail: `$${round2(top.revenue)} revenue from $${round2(top.spend ?? 0)} spend.`,
      source: top.source,
    });
  }

  // Efficiency: customers per lead, account-wide.
  const totalLeads = active.reduce((s, r) => s + r.leads, 0);
  const totalCustomers = active.reduce((s, r) => s + r.customers, 0);
  if (totalLeads > 0 && totalCustomers > 0) {
    insights.push({
      kind: "EFFICIENCY",
      headline: `Overall lead-to-customer rate is ${Math.round((totalCustomers / totalLeads) * 100)}%.`,
      detail: `${totalCustomers} customers from ${totalLeads} leads across ${active.length} source(s).`,
      source: null,
    });
  }

  return insights;
}