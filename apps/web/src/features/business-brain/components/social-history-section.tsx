"use client";

import { useMemo } from "react";
import Link from "next/link";
import {
  BarChart3,
  CheckCircle2,
  Eye,
  Heart,
  MessageCircle,
  MousePointerClick,
  Repeat2,
  Share2,
  Sparkles,
  TrendingUp,
  UserPlus,
} from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, FirstRunState } from "@/components/EmptyState";
import { cn } from "@/shared/utils";

/**
 * "From your social accounts" — the read-only half of Marketing History.
 *
 * Everything below the fold is a record the user typed. This section is the
 * opposite: it is derived from posts that already went out on the connected
 * social accounts, so there is nothing to edit and nothing to delete here. That
 * distinction is why it lives in its own section instead of being merged into
 * the list above — mixing them would make it look like you can edit a post you
 * actually published weeks ago.
 */

export interface SocialHistoryMetrics {
  snapshotDate: string | null;
  impressions: number | null;
  reach: number | null;
  views: number | null;
  videoViews: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  clicks: number | null;
  profileVisits: number | null;
  watchTimeSeconds: number | null;
  followerGains: number | null;
  attributedLeads: number | null;
  attributedConversions: number | null;
  engagementRate: number | null;
  ctr: number | null;
  videoViewRate: number | null;
}

export interface SocialHistoryItem {
  id: string;
  platform: string;
  platformLabel: string;
  account: string;
  accountDisplayName: string | null;
  accountStatus: string;
  campaign: string | null;
  title: string;
  excerpt: string | null;
  pillar: string | null;
  assetType: string | null;
  publishedAt: string | null;
  externalPostId: string | null;
  /** Real platform URL when known (imported posts carry it in asset meta). */
  externalUrl: string | null;
  metrics: SocialHistoryMetrics | null;
  metricsFetchedAt: string | null;
}

export interface SocialHistorySummary {
  total: number;
  accounts: number;
  platforms: number;
  campaigns: number;
  withMetrics: number;
  totalImpressions: number;
  totalReach: number;
  totalClicks: number;
  totalEngagements: number;
  totalFollowerGains: number;
  earliest: string | null;
  latest: string | null;
}

const PLATFORM_COLORS: Record<string, string> = {
  INSTAGRAM: "bg-pink-500/10 text-pink-500 ring-pink-500/30",
  FACEBOOK: "bg-sky-500/10 text-sky-500 ring-sky-500/30",
  TIKTOK: "bg-zinc-400/10 text-zinc-300 ring-zinc-400/30",
  LINKEDIN: "bg-blue-500/10 text-blue-400 ring-blue-500/30",
  YOUTUBE: "bg-rose-500/10 text-rose-400 ring-rose-500/30",
  THREADS: "bg-violet-500/10 text-violet-400 ring-violet-500/30",
  SNAPCHAT: "bg-yellow-500/10 text-yellow-400 ring-yellow-500/30",
  X: "bg-zinc-400/10 text-zinc-300 ring-zinc-400/30",
};

const FALLBACK_COLOR = "bg-secondary text-muted-foreground ring-border";

/** 12_400 → "12.4K". Keeps metric chips from wrapping on narrow cards. */
function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1)}K`;
  return String(n);
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Usernames are stored inconsistently — some rows carry a bare handle, some
 * already include the "@". Normalize rather than blindly prefixing, which
 * would render "@@demoroastery".
 */
function handle(username: string): string {
  return username.startsWith("@") ? username : `@${username}`;
}

interface MetricChipProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone?: string;
}

function MetricChip({ icon, label, value, tone }: MetricChipProps) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/40 px-2 py-1 text-xs">
      <span className="text-muted-foreground">{icon}</span>
      {/* `tone` is a class applied to the value — never rendered as content. */}
      <span className={cn("font-semibold tabular-nums", tone)}>{value}</span>
      <span className="text-muted-foreground">{label}</span>
    </span>
  );
}

/**
 * Renders only the metrics a platform actually reported.
 *
 * Platforms return wildly different subsets — TikTok gives video views and
 * watch time, Instagram gives saves, LinkedIn gives clicks and little else. A
 * fixed grid of all 17 fields would be mostly zeros and would read as "this
 * post did badly" rather than "this platform doesn't report that", so each chip
 * appears only when there is a real number behind it.
 */
function MetricRow({ metrics }: { metrics: SocialHistoryMetrics | null }) {
  if (!metrics) {
    return (
      <p className="mt-1.5 text-xs text-muted-foreground/80">
        No performance data yet — analytics are collected after a post goes live.
      </p>
    );
  }

  const chips: MetricChipProps[] = [];

  if (metrics.impressions !== null) {
    chips.push({ icon: <Eye className="h-3 w-3" />, label: "impressions", value: compact(metrics.impressions) });
  }
  if (metrics.reach !== null && metrics.reach !== metrics.impressions) {
    chips.push({ icon: <Share2 className="h-3 w-3" />, label: "reach", value: compact(metrics.reach) });
  }
  if (metrics.videoViews !== null) {
    chips.push({ icon: <BarChart3 className="h-3 w-3" />, label: "video views", value: compact(metrics.videoViews) });
  }
  if (metrics.likes !== null) {
    chips.push({ icon: <Heart className="h-3 w-3" />, label: "likes", value: compact(metrics.likes) });
  }
  if (metrics.comments !== null) {
    chips.push({ icon: <MessageCircle className="h-3 w-3" />, label: "comments", value: compact(metrics.comments) });
  }
  if (metrics.shares !== null) {
    chips.push({ icon: <Repeat2 className="h-3 w-3" />, label: "shares", value: compact(metrics.shares) });
  }
  if (metrics.saves !== null) {
    chips.push({ icon: <Sparkles className="h-3 w-3" />, label: "saves", value: compact(metrics.saves) });
  }
  if (metrics.clicks !== null) {
    chips.push({
      icon: <MousePointerClick className="h-3 w-3" />,
      label: "clicks",
      value: compact(metrics.clicks),
    });
  }
  if (metrics.followerGains !== null) {
    chips.push({
      icon: <UserPlus className="h-3 w-3" />,
      label: "followers",
      value: `${metrics.followerGains >= 0 ? "+" : ""}${compact(metrics.followerGains)}`,
    });
  }
  if (metrics.engagementRate !== null) {
    chips.push({
      icon: <TrendingUp className="h-3 w-3" />,
      label: "engagement",
      value: `${metrics.engagementRate.toFixed(1)}%`,
      tone: "text-emerald-400",
    });
  }
  if (metrics.ctr !== null) {
    chips.push({ icon: <MousePointerClick className="h-3 w-3" />, label: "CTR", value: `${metrics.ctr.toFixed(2)}%` });
  }
  if (metrics.attributedLeads) {
    chips.push({ icon: <TrendingUp className="h-3 w-3" />, label: "leads", value: String(metrics.attributedLeads) });
  }
  if (metrics.attributedConversions) {
    chips.push({
      icon: <CheckCircle2 className="h-3 w-3" />,
      label: "conversions",
      value: String(metrics.attributedConversions),
      tone: "text-emerald-400",
    });
  }

  if (chips.length === 0) {
    return (
      <p className="mt-1.5 text-xs text-muted-foreground/80">
        This platform hasn&apos;t reported performance for the post yet.
      </p>
    );
  }

  return <div className="mt-1.5 flex flex-wrap gap-1.5">{chips.map((chip) => <MetricChip key={`${chip.label}-${chip.value}`} {...chip} />)}</div>;
}

function SummaryStrip({ summary }: { summary: SocialHistorySummary }) {
  const stats: { label: string; value: string }[] = [
    { label: "posts", value: String(summary.total) },
    { label: "accounts", value: String(summary.accounts) },
    { label: "platforms", value: String(summary.platforms) },
    { label: "campaigns", value: String(summary.campaigns) },
    { label: "impressions", value: compact(summary.totalImpressions) },
    { label: "reach", value: compact(summary.totalReach) },
    { label: "clicks", value: compact(summary.totalClicks) },
    { label: "engagements", value: compact(summary.totalEngagements) },
  ];
  if (summary.totalFollowerGains !== 0) {
    stats.push({
      label: "follower gains",
      value: `${summary.totalFollowerGains >= 0 ? "+" : ""}${compact(summary.totalFollowerGains)}`,
    });
  }

  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3 lg:grid-cols-6">
      {stats.map((s) => (
        <div key={s.label} className="flex flex-col gap-0.5 bg-card px-3 py-2.5">
          <span className="text-base font-semibold tabular-nums">{s.value}</span>
          <span className="text-[11px] uppercase tracking-wider text-muted-foreground">{s.label}</span>
        </div>
      ))}
    </div>
  );
}

interface SocialHistorySectionProps {
  items: SocialHistoryItem[];
  summary: SocialHistorySummary | null;
  hasSocialAccounts: boolean;
  loading: boolean;
  platformFilter: string | null;
  onPlatformFilterChange: (platform: string | null) => void;
  accountFilter: string | null;
  onAccountFilterChange: (account: string | null) => void;
  itemInsights?: Record<string, string>;
}

export function SocialHistorySection({
  items,
  summary,
  hasSocialAccounts,
  loading,
  platformFilter,
  onPlatformFilterChange,
  accountFilter,
  onAccountFilterChange,
  itemInsights,
}: SocialHistorySectionProps) {
  const platforms = useMemo(() => {
    const seen = new Map<string, { platform: string; label: string; count: number }>();
    for (const item of items) {
      const entry = seen.get(item.platform);
      if (entry) entry.count += 1;
      else seen.set(item.platform, { platform: item.platform, label: item.platformLabel, count: 1 });
    }
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [items]);

  const accounts = useMemo(() => {
    const scoped = platformFilter ? items.filter((i) => i.platform === platformFilter) : items;
    const seen = new Map<string, { account: string; displayName: string | null; count: number }>();
    for (const item of scoped) {
      const entry = seen.get(item.account);
      if (entry) entry.count += 1;
      else seen.set(item.account, { account: item.account, displayName: item.accountDisplayName, count: 1 });
    }
    return [...seen.values()].sort((a, b) => b.count - a.count || a.account.localeCompare(b.account));
  }, [items, platformFilter]);

  const visible = items.filter(
    (i) =>
      (!platformFilter || i.platform === platformFilter) &&
      (!accountFilter || i.account === accountFilter),
  );

  // Channel → account → posts. Groups follow the filtered list so headers and
  // counts always match what is on screen.
  const groups = useMemo(() => {
    const byPlatform = new Map<
      string,
      { platform: string; label: string; accounts: Map<string, { displayName: string | null; status: string; items: SocialHistoryItem[] }> }
    >();
    for (const item of visible) {
      let channel = byPlatform.get(item.platform);
      if (!channel) {
        channel = { platform: item.platform, label: item.platformLabel, accounts: new Map() };
        byPlatform.set(item.platform, channel);
      }
      let account = channel.accounts.get(item.account);
      if (!account) {
        account = { displayName: item.accountDisplayName, status: item.accountStatus, items: [] };
        channel.accounts.set(item.account, account);
      }
      account.items.push(item);
    }
    return [...byPlatform.values()]
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((c) => ({
        ...c,
        total: [...c.accounts.values()].reduce((n, a) => n + a.items.length, 0),
        accounts: [...c.accounts.entries()]
          .sort((aE, bE) => {
            const a = aE[1];
            const b = bE[1];
            if (b.items.length !== a.items.length) return b.items.length - a.items.length;
            return (b.items[0]?.publishedAt ?? "").localeCompare(a.items[0]?.publishedAt ?? "");
          })
          .map(([name, a]) => ({ name, ...a })),
      }));
  }, [visible]);

  if (loading) {
    return (
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">From your social accounts</h2>
        <p className="text-sm text-muted-foreground">Loading published post history…</p>
      </section>
    );
  }

  // No accounts at all is a different moment from "connected, nothing posted
  // yet" — the first needs a connection, the second needs patience.
  if (!hasSocialAccounts) {
    return (
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">From your social accounts</h2>
        <FirstRunState
          icon={<Share2 className="h-5 w-5" />}
          title="Your past posts will show up here"
          description="Connect a social account and every post you publish from here gets filed into your marketing history automatically, along with its impressions, reach and engagement."
          action={
            <span className={buttonVariants({ size: "sm" })} aria-disabled="true" data-pending-feature="/social-accounts">
              Connect a social account
            </span>
          }
          exampleLabel="Example"
          example={
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-pink-500/10 px-2 py-0.5 text-[11px] font-semibold text-pink-500 ring-1 ring-pink-500/30">
                  Instagram
                </span>
                <span className="text-xs text-muted-foreground">@yourbrand · Spring launch</span>
              </div>
              <p className="text-sm font-semibold">The 3am sourdough mistake everyone makes</p>
              <div className="flex flex-wrap gap-1.5">
                <MetricChip icon={<Eye className="h-3 w-3" />} label="impressions" value="41.2K" />
                <MetricChip icon={<Heart className="h-3 w-3" />} label="likes" value="3.1K" />
                <MetricChip
                  icon={<TrendingUp className="h-3 w-3" />}
                  label="engagement"
                  value="7.5%"
                  tone="text-emerald-400"
                />
              </div>
            </div>
          }
          footer="History is read-only — it mirrors what the platforms already know."
        />
      </section>
    );
  }

  function renderPost(item: SocialHistoryItem) {
    return (
      <article key={item.id} className="flex flex-col gap-2 p-4 transition-colors hover:bg-secondary/20">
        <div className="flex flex-wrap items-center gap-2">
          {item.campaign && (
            <span className="text-[11px] font-semibold text-emerald-400">{item.campaign}</span>
          )}
          {item.publishedAt && (
            <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
              {formatDate(item.publishedAt)}
            </span>
          )}
        </div>

        <h3 className="text-sm font-semibold">{item.title}</h3>
        {item.excerpt && <p className="text-sm text-muted-foreground">{item.excerpt}</p>}

        <div className="flex flex-wrap items-center gap-2">
          {item.pillar && (
            <span className="text-[11px] text-muted-foreground/80">{item.pillar}</span>
          )}
          {item.externalPostId && (
            <a
              href={item.externalUrl ?? `https://www.google.com/search?q=${encodeURIComponent(item.externalPostId)}`}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "ghost", size: "sm", className: "h-6 px-2 text-[11px]" })}
            >
              View post
            </a>
          )}
        </div>

        <MetricRow metrics={item.metrics} />
        {itemInsights?.[item.id] && (
          <p className="mt-1 flex items-start gap-1.5 rounded-md border border-violet-500/20 bg-violet-500/5 px-2 py-1 text-xs text-violet-300">
            <Sparkles className="mt-0.5 h-3 w-3 shrink-0" />
            {itemInsights[item.id]}
          </p>
        )}
      </article>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-sm font-semibold">From your social accounts</h2>
          <p className="text-xs text-muted-foreground">
            {summary && summary.total > 0
              ? `${summary.total} published ${summary.total === 1 ? "post" : "posts"} across ${summary.accounts} ${summary.accounts === 1 ? "account" : "accounts"}`
              : "Posts you publish are filed here automatically."}
            {summary?.earliest && summary?.latest
              ? ` · ${formatDate(summary.earliest)} – ${formatDate(summary.latest)}`
              : ""}
          </p>
        </div>
        {(platforms.length > 1 || accounts.length > 1) && (
          <div className="flex flex-col gap-1.5">
            {platforms.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">Channel:</span>
                <button
                  type="button"
                  onClick={() => {
                    onPlatformFilterChange(null);
                    onAccountFilterChange(null);
                  }}
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                    platformFilter === null
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:bg-secondary",
                  )}
                >
                  All
                </button>
                {platforms.map((p) => (
                  <button
                    key={p.platform}
                    type="button"
                    onClick={() => {
                      onPlatformFilterChange(platformFilter === p.platform ? null : p.platform);
                      onAccountFilterChange(null);
                    }}
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                      platformFilter === p.platform
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-border text-muted-foreground hover:bg-secondary",
                    )}
                  >
                    {p.label} ({p.count})
                  </button>
                ))}
              </div>
            )}
            {accounts.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">Account:</span>
                <button
                  type="button"
                  onClick={() => onAccountFilterChange(null)}
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                    accountFilter === null
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:bg-secondary",
                  )}
                >
                  All
                </button>
                {accounts.map((a) => (
                  <button
                    key={a.account}
                    type="button"
                    onClick={() => onAccountFilterChange(accountFilter === a.account ? null : a.account)}
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                      accountFilter === a.account
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-border text-muted-foreground hover:bg-secondary",
                    )}
                  >
                    {handle(a.account)} ({a.count})
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon={<Share2 className="h-6 w-6" />}
          title="Nothing published yet"
          description="Once a post goes live from the calendar it appears here with its performance numbers."
          action={
            <Link href="/content" className={buttonVariants({ variant: "outline", size: "sm" })}>
              Open the calendar
            </Link>
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<Share2 className="h-6 w-6" />}
          title="No posts match those filters"
          description="Try a different channel or account filter."
        />
      ) : (
        <>
          {summary && <SummaryStrip summary={summary} />}
          <div className="flex flex-col gap-4">
            {groups.map((channel) => (
              <Card key={channel.platform}>
                <CardContent className="p-0">
                  <div className="flex items-center gap-2 border-b border-border bg-secondary/20 px-4 py-2.5">
                    <span
                      className={cn(
                        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1",
                        PLATFORM_COLORS[channel.platform] ?? FALLBACK_COLOR,
                      )}
                    >
                      {channel.label}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {channel.total} {channel.total === 1 ? "post" : "posts"}
                    </span>
                  </div>
                  {channel.accounts.map((account) => (
                    <div key={account.name} className="border-b border-border last:border-b-0">
                      <div className="flex items-center gap-2 px-4 pb-1 pt-3">
                        <span className="truncate text-xs font-semibold">{handle(account.name)}</span>
                        {account.displayName && (
                          <span className="truncate text-[11px] text-muted-foreground">· {account.displayName}</span>
                        )}
                        {account.status !== "ACTIVE" && (
                          <span className="text-[11px] text-muted-foreground">· {account.status.toLowerCase()}</span>
                        )}
                        <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                          {account.items.length} {account.items.length === 1 ? "post" : "posts"}
                        </span>
                      </div>
                      <div className="divide-y divide-border">{account.items.map(renderPost)}</div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ))}
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              Showing {visible.length} of {items.length} published posts
            </span>
            {summary && summary.withMetrics < summary.total && (
              <span>{summary.total - summary.withMetrics} awaiting analytics</span>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground/70">
            Read-only — these posts are owned by the calendar and update as the platforms report new numbers.
          </p>
        </>
      )}
    </section>
  );
}
