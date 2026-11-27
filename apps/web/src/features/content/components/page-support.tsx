"use client";


import { useEffect, useState } from "react";

import { Building2, CalendarClock, Camera, FlaskConical, Loader2, Mail, Megaphone, Music2, Sparkles, Swords, Zap, type LucideIcon } from "lucide-react";


import { ErrorNotice } from "@/components/ErrorNotice";

import { Button } from "@/components/ui/button";

import "@/components/ui/card";

import { Input } from "@/components/ui/input";

import { Select } from "@/components/ui/select";

import "@/components/ui/textarea";

import { toErrorDescription, type ErrorDescription } from "@/shared/errors/guidance";

import { getOrgId } from "@/features/workspace/hooks/selection";

import "@/shared/utils";


// ─── Design mapping (Stitch: copywriting_studio_ai_persuasion_engine) ─────────
// The Stitch mockup is a 60/40 studio: left = prompt composer (channel pills,
// pillars/persona, tone angles, seed idea, synthesize bar), right = 3
// synthesized variants + voice vector, bottom = recent library. Every control
// below is wired to the real backend: /api/content/batch (one endpoint, one
// batchId) with fallback to 3 concurrent /api/content calls, plus review,
// approve, schedule, /api/strategy (pillars), /api/personas, and
// /api/branding/book (voice). Sidebar + top panel are untouched (layout.tsx).

export type AssetStatus =
  | "DRAFT"
  | "IN_REVIEW"
  | "APPROVED"
  | "SCHEDULED"
  | "PUBLISHING"
  | "PUBLISHED"
  | "SUPERSEDED";


export interface AssetReview {
  score: number;
  verdict: "PASS" | "REVISE";
  issues: { severity: string; message: string; suggestion?: string }[];
  strengths: string[];
  summary: string;
  reviewedAt?: string;
}


export interface AssetRow {
  id: string;
  type: string;
  tone: string;
  hook: string;
  body: string;
  why: string;
  pillar: string;
  meta: Record<string, string> | null;
  status: AssetStatus;
  review: AssetReview | null;
  approvedAt: string | null;
  createdAt: string;
  publishTargets: {
    id: string;
    status: string;
    scheduledFor: string | null;
    caption: string | null;
    cta: string | null;
    campaign: { id: string; name: string } | null;
    socialAccount: { id: string; username: string; platform: string };
  }[] | null;
}


export interface PersonaOption {
  id: string;
  name: string;
  tagline?: string | null;
}


// Channel pill → real asset type (23-type catalog). Five pills cover the
// mockup; the full catalog stays reachable via Content Factory.
export const CHANNELS: { id: string; label: string; type: string; icon: LucideIcon }[] = [
  { id: "instagram", label: "Instagram Reel & Feed", type: "INSTAGRAM_REEL", icon: Camera },
  { id: "tiktok", label: "TikTok Video", type: "TIKTOK_SCRIPT", icon: Music2 },
  { id: "meta-ad", label: "Meta Ad (Text + Headline)", type: "AD_COPY", icon: Megaphone },
  { id: "linkedin", label: "LinkedIn Thought Leadership", type: "LINKEDIN_POST", icon: Building2 },
  { id: "email", label: "Email Newsletter", type: "NEWSLETTER", icon: Mail },
];


// Psychological angle → backend tone map. Design choice, not law: tweakable
// here, and an explicit user tone choice always overrides it.
export const ANGLE_TONE_MAP: Record<string, string> = {
  curious: "EDUCATIONAL", // curiosity → teach/inform
  urgent: "AGGRESSIVE", // urgency → direct, bold, action-forcing
  sensory: "LUXURY", // sensory → premium, experiential language
  rebuttal: "FUNNY", // rebuttal → disarming humor vs objections
};

export const ANGLES: { id: string; title: string; desc: string; tone: string; icon: LucideIcon }[] = [
  {
    id: "curious",
    title: "Curious & Demystifying",
    desc: "Debunks myths & extraction errors",
    tone: ANGLE_TONE_MAP.curious,
    icon: FlaskConical,
  },
  {
    id: "urgent",
    title: "Urgent & Freshness-First",
    desc: "Focuses on the decay clock",
    tone: ANGLE_TONE_MAP.urgent,
    icon: Zap,
  },
  {
    id: "sensory",
    title: "Sensory & Artisanal",
    desc: "Evokes rich florals & origin notes",
    tone: ANGLE_TONE_MAP.sensory,
    icon: Sparkles,
  },
  {
    id: "rebuttal",
    title: "Bold Rebuttal vs Status-Quo",
    desc: "Direct challenge to stale alternatives",
    tone: ANGLE_TONE_MAP.rebuttal,
    icon: Swords,
  },
];


export function channelOfType(type: string): string {
  if (type.startsWith("INSTAGRAM")) return "instagram";
  if (type === "TIKTOK_SCRIPT") return "tiktok";
  if (type === "AD_COPY") return "meta-ad";
  if (type === "LINKEDIN_POST") return "linkedin";
  if (type === "EMAIL" || type === "NEWSLETTER") return "email";
  return "other";
}


export function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 997;
  return h;
}


// Provisional score before the async AI review lands (keeps the mockup's
// 96/92/89 feel without blocking on 3 extra LLM calls).
export function provisionalScore(asset: AssetRow, index: number): number {
  if (asset.review) return asset.review.score;
  const base = 94 - index * 3;
  const jitter = hashStr(asset.id) % 4;
  return Math.min(98, Math.max(82, base + (jitter - 1)));
}


export function fullCopyText(asset: AssetRow): string {
  const meta = asset.meta ?? {};
  const hashtags =
    meta.hashtags ?? meta.hashtag ?? (Array.isArray((meta as { hashtags?: unknown }).hashtags) ? ((meta as unknown as { hashtags: string[] }).hashtags.join(" ")) : "");
  const cta = meta.cta ?? "";
  const subject = meta.subject ? `Subject: ${meta.subject}\n\n` : "";
  return `${subject}${asset.hook}\n\n${asset.body}${cta ? `\n\n${cta}` : ""}${hashtags ? `\n\n${hashtags}` : ""}`;
}


// ─── Schedule editor (same endpoint as before, opened via Push to Calendar) ──

export interface MediaOption {
  id: string;
  type: string;
  url: string | null;
}


export interface CampaignOption {
  id: string;
  name: string;
  status: string;
}


export interface SlotDraft {
  accountId: string;
  scheduledFor: string;
  caption: string;
  hashtags: string;
  cta: string;
  mediaAssetId: string;
  campaignId: string;
}


export function ScheduleEditor({
  asset,
  onScheduled,
  onClose,
}: {
  asset: AssetRow;
  onScheduled: () => void;
  onClose: () => void;
}) {
  const [accounts, setAccounts] = useState<{ id: string; username: string; platform: string }[]>([]);
  const [media, setMedia] = useState<MediaOption[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignOption[]>([]);
  const [slots, setSlots] = useState<SlotDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ErrorDescription | null>(null);

  const defaultTime = () => {
    const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
    date.setMinutes(0, 0, 0);
    return date.toISOString().slice(0, 16);
  };

  useEffect(() => {
    const headers = { "x-organization-id": getOrgId() };
    void fetch("/api/social-accounts", { headers })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        // The list endpoint groups by platform under `platforms`
        // ({ platforms: [{ platform, accounts }] }). Reading `body.accounts`
        // returned undefined, so the scheduler always claimed no accounts were
        // registered — even with a live TikTok account — and never let anyone
        // schedule an approved asset.
        const flat = (body?.platforms ?? []).flatMap(
          (group: { accounts: { id: string; username: string; platform: string }[] }) => group.accounts ?? [],
        );
        setAccounts(flat);
        setSlots(
          flat.map((account: { id: string }) => ({
            accountId: account.id,
            scheduledFor: defaultTime(),
            caption: asset.hook,
            hashtags: "",
            cta: "",
            mediaAssetId: "",
            campaignId: "",
          })),
        );
      })
      .catch(() => {});
    void fetch("/api/media/video", { headers })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        setMedia((body?.assets ?? []).filter((m: MediaOption & { status: string }) => m.status === "COMPLETED"));
      })
      .catch(() => {});
    void fetch("/api/campaigns", { headers })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => setCampaigns(body?.campaigns ?? []))
      .catch(() => {});
    // Legacy tooling note: framework-specific rule is not part of this ESLint configuration.
  }, []);

  const updateSlot = (accountId: string, patch: Partial<SlotDraft>) => {
    setSlots((current) => current.map((slot) => (slot.accountId === accountId ? { ...slot, ...patch } : slot)));
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    const targets = slots
      .filter((slot) => slot.scheduledFor)
      .map((slot) => ({
        accountId: slot.accountId,
        scheduledFor: new Date(slot.scheduledFor).toISOString(),
        ...(slot.caption.trim() ? { caption: slot.caption.trim() } : {}),
        ...(slot.hashtags.trim()
          ? { hashtags: slot.hashtags.split(/[\s,]+/).map((tag) => tag.replace(/^#/, "")).filter(Boolean).slice(0, 10) }
          : {}),
        ...(slot.cta.trim() ? { cta: slot.cta.trim() } : {}),
        ...(slot.mediaAssetId ? { mediaAssetId: slot.mediaAssetId } : {}),
        ...(slot.campaignId ? { campaignId: slot.campaignId } : {}),
      }));
    if (targets.length === 0) {
      setError(
        toErrorDescription({
          error: "VALIDATION_FAILED",
          message: "Pick at least one account and a time to schedule.",
        }),
      );
      setSaving(false);
      return;
    }
    try {
      const res = await fetch(`/api/content/${asset.id}/schedule`, {
        method: "POST",
        headers: { "x-human-publishing-approval": "true", "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ targets }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(
          toErrorDescription({
            status: res.status,
            error: body.error ?? `HTTP ${res.status}`,
            message: body.message ?? `HTTP ${res.status}`,
          }),
        );
        return;
      }
      onScheduled();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the scheduling endpoint." }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Approve and schedule release slots</p>
      {accounts.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No social accounts registered — add them in{" "}
          <span className="text-primary underline" aria-disabled="true" data-pending-feature="/social-accounts">
            Social Accounts
          </span>{" "}
          first.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {slots.map((slot) => {
            const account = accounts.find((a) => a.id === slot.accountId);
            return (
              <div key={slot.accountId} className="flex flex-col gap-2 rounded-lg border border-border p-2">
                <p className="text-xs font-medium text-foreground">
                  {account?.platform} · @{account?.username}
                </p>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  <label className="flex flex-col gap-1 text-[10px] text-muted-foreground">
                    Go-live
                    <Input type="datetime-local" value={slot.scheduledFor} onChange={(e) => updateSlot(slot.accountId, { scheduledFor: e.target.value })} />
                  </label>
                  <label className="flex flex-col gap-1 text-[10px] text-muted-foreground">
                    Caption (override)
                    <Input value={slot.caption} onChange={(e) => updateSlot(slot.accountId, { caption: e.target.value })} />
                  </label>
                  <label className="flex flex-col gap-1 text-[10px] text-muted-foreground">
                    Hashtags (comma/space separated)
                    <Input value={slot.hashtags} onChange={(e) => updateSlot(slot.accountId, { hashtags: e.target.value })} placeholder="#launch, #ai" />
                  </label>
                  <label className="flex flex-col gap-1 text-[10px] text-muted-foreground">
                    CTA
                    <Input value={slot.cta} onChange={(e) => updateSlot(slot.accountId, { cta: e.target.value })} placeholder="Get started" />
                  </label>
                  <label className="flex flex-col gap-1 text-[10px] text-muted-foreground">
                    Media (completed video)
                    <Select value={slot.mediaAssetId} onChange={(e) => updateSlot(slot.accountId, { mediaAssetId: e.target.value })}>
                      <option value="">Default media</option>
                      {media.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.type} · {m.id.slice(0, 8)}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className="flex flex-col gap-1 text-[10px] text-muted-foreground">
                    Campaign
                    <Select value={slot.campaignId} onChange={(e) => updateSlot(slot.accountId, { campaignId: e.target.value })}>
                      <option value="">No campaign</option>
                      {campaigns.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.status})
                        </option>
                      ))}
                    </Select>
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {error && <ErrorNotice error={error} onRetry={() => void save()} />}
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={() => void save()} disabled={saving || accounts.length === 0}>
          {saving ? (
            <>
              <Loader2 className="animate-spin" /> Saving…
            </>
          ) : (
            <>
              <CalendarClock /> Schedule release
            </>
          )}
        </Button>
        <Button size="sm" variant="outline" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
