"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Download, History, Sparkles, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { api } from "@/shared/http/api";
import {
  useMarketingHistoryForm,
  MARKETING_HISTORY_TYPES,
} from "@/features/business-brain/hooks/use-marketing-history-form";
import {
  SocialHistorySection,
  type SocialHistoryItem,
  type SocialHistorySummary,
} from "@/features/business-brain/components/social-history-section";

interface MarketingHistory {
  id: string;
  type: string;
  title: string;
  description?: string | null;
  metrics?: Record<string, number>;
  startedAt?: string | null;
  endedAt?: string | null;
  createdAt: string;
}

const typeColors: Record<string, string> = {
  CAMPAIGN: "text-sky-400",
  AD: "text-amber-400",
  CONTENT: "text-emerald-400",
  EMAIL: "text-violet-400",
};

interface MarketingIntelligence {
  hasData: boolean;
  headline: string;
  bullets: string[];
  suggestedBrief: string;
  itemInsights: Record<string, string>;
}

export default function MarketingHistoryPage() {
  const [records, setRecords] = useState<MarketingHistory[]>([]);
  const [socialItems, setSocialItems] = useState<SocialHistoryItem[]>([]);
  const [socialSummary, setSocialSummary] = useState<SocialHistorySummary | null>(null);
  const [hasSocialAccounts, setHasSocialAccounts] = useState(false);
  const [platformFilter, setPlatformFilter] = useState<string | null>(null);
  const [accountFilter, setAccountFilter] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [intelligence, setIntelligence] = useState<MarketingIntelligence | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [metaAccounts, setMetaAccounts] = useState<
    { id: string; platform: string; platformLabel: string; username: string; displayName: string | null; hasToken: boolean }[]
  >([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const { form, set, submitting, handleSubmit } = useMarketingHistoryForm(async (body) => {
    await api("/business-brain/marketing-history", { method: "POST", body });
    await load();
  });

  const load = useCallback(async () => {
    try {
      const data = await api<{
        marketingHistory: MarketingHistory[];
        socialHistory?: SocialHistoryItem[];
        socialHistorySummary?: SocialHistorySummary | null;
        hasSocialAccounts?: boolean;
      }>("/business-brain/marketing-history");
      setRecords(data.marketingHistory);
      setSocialItems(data.socialHistory ?? []);
      setSocialSummary(data.socialHistorySummary ?? null);
      setHasSocialAccounts(data.hasSocialAccounts ?? false);
      setError(null);
      try {
        const intel = await api<{ intelligence: MarketingIntelligence }>("/business-brain/marketing-history/analyze");
        setIntelligence(intel.intelligence);
      } catch {
        // Intelligence is additive — never block the page on it.
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load records");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleDelete(id: string) {
    try {
      await api(`/business-brain/marketing-history/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete record");
    }
  }

  async function openPicker() {
    setPickerOpen(true);
    setSyncResult(null);
    setAccountsLoading(true);
    try {
      const data = await api<{
        platforms: {
          platform: string;
          label: string;
          accounts: { id: string; username: string; displayName: string | null; status: string; hasToken: boolean }[];
        }[];
      }>("/social-accounts");
      const metas = (data.platforms ?? [])
        .filter((g) => g.platform === "FACEBOOK" || g.platform === "INSTAGRAM")
        .flatMap((g) =>
          g.accounts
            .filter((a) => a.status === "ACTIVE")
            .map((a) => ({ ...a, platform: g.platform, platformLabel: g.label })),
        );
      setMetaAccounts(metas);
      setSelectedIds(metas.filter((a) => a.hasToken).map((a) => a.id));
    } catch (err) {
      setSyncResult(err instanceof Error ? err.message : "Could not load social accounts");
      setPickerOpen(false);
    } finally {
      setAccountsLoading(false);
    }
  }

  function toggleAccount(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSync() {
    if (selectedIds.length === 0) {
      setSyncResult("Select at least one page/account to import from.");
      return;
    }
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await api<{
        imported: number;
        skipped: number;
        failed: { account: string; error: string }[];
        perAccount?: { account: string; platform: string; imported: number; skipped: number }[];
      }>("/social-accounts/sync-history", { method: "POST", body: { accountIds: selectedIds } });
      const detail = (res.perAccount ?? [])
        .map((p) => `${p.account}: +${p.imported}`)
        .join(" · ");
      const failedNote = res.failed.length > 0 ? ` (${res.failed.length} account(s) failed)` : "";
      setSyncResult(
        `Imported ${res.imported} posts, skipped ${res.skipped} duplicates${failedNote}.${detail ? ` ${detail}` : ""}`,
      );
      setPickerOpen(false);
      await load();
    } catch (err) {
      setSyncResult(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Marketing History"
        description="Record past campaigns, ads, content, and email performance — plus everything already published from your social accounts."
        actions={
          <Button variant="outline" size="sm" onClick={() => void openPicker()} disabled={syncing}>
            <Download className="h-4 w-4" />
            {syncing ? "Importing…" : "Import from Meta"}
          </Button>
        }
      />

      {pickerOpen && (
        <Card className="border-primary/20">
          <CardContent className="flex flex-col gap-3 p-4">
            <p className="text-sm font-semibold">Choose which pages to import from</p>
            {accountsLoading ? (
              <p className="text-sm text-muted-foreground">Loading connected pages…</p>
            ) : metaAccounts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No active Meta pages connected.{" "}
                <span className="text-primary underline" aria-disabled="true" data-pending-feature="/social-accounts">
                  Connect one first
                </span>
                .
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {metaAccounts.map((a) => (
                  <label
                    key={a.id}
                    className={`flex cursor-pointer items-center gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-secondary/40 ${!a.hasToken ? "opacity-50" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(a.id)}
                      disabled={!a.hasToken || syncing}
                      onChange={() => toggleAccount(a.id)}
                      className="h-4 w-4 accent-primary"
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-sm font-medium">
                        {a.username}
                        <span className="ml-2 text-[11px] font-semibold uppercase text-muted-foreground">
                          {a.platformLabel}
                        </span>
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {a.displayName ?? (a.hasToken ? "Token stored" : "No token — reconnect to enable import")}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={() => void handleSync()} disabled={syncing || accountsLoading || selectedIds.length === 0}>
                {syncing ? "Importing…" : `Import ${selectedIds.length} selected`}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setPickerOpen(false)} disabled={syncing}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {syncResult && (
        <p className="rounded-lg border border-border bg-secondary/40 px-3 py-2 text-sm text-muted-foreground">
          {syncResult}
        </p>
      )}

      {intelligence?.hasData && (
        <Card className="border-violet-500/20 bg-violet-500/5">
          <CardContent className="flex flex-col gap-2 p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-violet-300">
              <Sparkles className="h-4 w-4" />
              {intelligence.headline}
            </p>
            {intelligence.bullets.length > 0 && (
              <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                {intelligence.bullets.map((b) => (
                  <li key={b}>• {b}</li>
                ))}
              </ul>
            )}
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Link href="/content" className={buttonVariants({ size: "sm" })}>
                Generate new content
              </Link>
              <Link href="/content" className={buttonVariants({ size: "sm", variant: "outline" })}>
                Schedule a post
              </Link>
              {intelligence.suggestedBrief && (
                <span className="text-xs text-muted-foreground">Suggested brief: {intelligence.suggestedBrief}</span>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <Card data-tour="business-brain-marketing-history-add-a-record">
        <CardHeader>
          <CardTitle className="text-base">Add a record</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="type">Type</Label>
                <Select id="type" value={form.type} onChange={set("type")}>
                  {MARKETING_HISTORY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <Label htmlFor="title">Title</Label>
                <Input id="title" value={form.title} onChange={set("title")} required placeholder="Campaign / ad name" />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="description">Description</Label>
              <Textarea id="description" value={form.description} onChange={set("description")} placeholder="What was this initiative?" />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="ctr">Clicks per view (%)</Label>
                <Input id="ctr" value={form.ctr} onChange={set("ctr")} type="number" step="0.001" min="0" placeholder="0.00" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cpc">Cost per click</Label>
                <Input id="cpc" value={form.cpc} onChange={set("cpc")} type="number" step="0.01" min="0" placeholder="0.00" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cpa">Cost per customer</Label>
                <Input id="cpa" value={form.cpa} onChange={set("cpa")} type="number" step="0.01" min="0" placeholder="0.00" />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="roas">Return per $1</Label>
                <Input id="roas" value={form.roas} onChange={set("roas")} type="number" step="0.01" min="0" placeholder="0.00" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="conversions">Conversions</Label>
                <Input id="conversions" value={form.conversions} onChange={set("conversions")} type="number" step="1" min="0" placeholder="0" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="revenue">Revenue</Label>
                <Input id="revenue" value={form.revenue} onChange={set("revenue")} type="number" step="0.01" min="0" placeholder="0.00" />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="startedAt">Start date</Label>
                <Input id="startedAt" value={form.startedAt} onChange={set("startedAt")} type="date" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="endedAt">End date</Label>
                <Input id="endedAt" value={form.endedAt} onChange={set("endedAt")} type="date" />
              </div>
            </div>

            <Button type="submit" disabled={submitting} className="self-start">
              {submitting ? "Creating…" : "Create record"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {error && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading marketing history…</p>
      ) : records.length === 0 ? (
        <EmptyState
          icon={<History className="h-6 w-6" />}
          title="No marketing history yet"
          description="Add your first campaign or ad above."
        />
      ) : (
        <div className="flex flex-col gap-3">
          {records.map((record) => (
            <Card key={record.id}>
              <CardContent className="flex items-center justify-between gap-4 p-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <span className={`text-xs font-semibold uppercase ${typeColors[record.type] ?? "text-muted-foreground"}`}>
                      {record.type}
                    </span>
                    <h3 className="truncate text-sm font-semibold">{record.title}</h3>
                  </div>
                  {record.description && (
                    <p className="truncate text-sm text-muted-foreground">{record.description}</p>
                  )}
                  {record.metrics && (
                    <div className="mt-1 flex flex-wrap gap-3 text-xs text-muted-foreground">
                      {record.metrics.ctr !== undefined && <span>Clicked {record.metrics.ctr}%</span>}
                      {record.metrics.cpc !== undefined && <span>${record.metrics.cpc} per click</span>}
                      {record.metrics.cpa !== undefined && <span>${record.metrics.cpa} per customer</span>}
                      {record.metrics.roas !== undefined && <span>{record.metrics.roas}x return</span>}
                      {record.metrics.conversions !== undefined && <span>Conv: {record.metrics.conversions}</span>}
                      {record.metrics.revenue !== undefined && <span>Rev: ${record.metrics.revenue}</span>}
                    </div>
                  )}
                  {intelligence?.itemInsights[record.id] && (
                    <p className="mt-1 flex items-start gap-1.5 text-xs text-violet-300">
                      <Sparkles className="mt-0.5 h-3 w-3 shrink-0" />
                      {intelligence.itemInsights[record.id]}
                    </p>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 shrink-0 hover:bg-destructive/20"
                  onClick={() => void handleDelete(record.id)}
                  title="Delete"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <SocialHistorySection
        items={socialItems}
        summary={socialSummary}
        hasSocialAccounts={hasSocialAccounts}
        loading={loading}
        platformFilter={platformFilter}
        onPlatformFilterChange={setPlatformFilter}
        accountFilter={accountFilter}
        onAccountFilterChange={setAccountFilter}
        itemInsights={intelligence?.itemInsights}
      />
    </div>
  );
}
