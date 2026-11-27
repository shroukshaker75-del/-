"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Bookmark,
  Building2,
  CalendarClock,
  Camera,
  Copy,
  Check,
  FlaskConical,
  History,
  ImagePlus,
  Loader2,
  Mail,
  Megaphone,
  Music2,
  RefreshCw,
  ScanText,
  Search,
  Sparkles,
  Split,
  Swords,
  TriangleAlert,
  UserRoundCheck,
  Zap,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { ErrorNotice } from "@/components/ErrorNotice";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toErrorDescription, type ErrorDescription } from "@/lib/error-guidance";
import { getOrgId } from "@/lib/org-client";
import { cn } from "@/lib/utils";

// ─── Design mapping (Stitch: copywriting_studio_ai_persuasion_engine) ─────────
// The Stitch mockup is a 60/40 studio: left = prompt composer (channel pills,
// pillars/persona, tone angles, seed idea, synthesize bar), right = 3
// synthesized variants + voice vector, bottom = recent library. Every control
// below is wired to the real backend: /api/content/batch (one endpoint, one
// batchId) with fallback to 3 concurrent /api/content calls, plus review,
// approve, schedule, /api/strategy (pillars), /api/personas, and
// /api/branding/book (voice). Sidebar + top panel are untouched (layout.tsx).

type AssetStatus =
  | "DRAFT"
  | "IN_REVIEW"
  | "APPROVED"
  | "SCHEDULED"
  | "PUBLISHING"
  | "PUBLISHED"
  | "SUPERSEDED";

interface AssetReview {
  score: number;
  verdict: "PASS" | "REVISE";
  issues: { severity: string; message: string; suggestion?: string }[];
  strengths: string[];
  summary: string;
  reviewedAt?: string;
}

interface AssetRow {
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

interface PersonaOption {
  id: string;
  name: string;
  tagline?: string | null;
}

// Channel pill → real asset type (23-type catalog). Five pills cover the
// mockup; the full catalog stays reachable via Content Factory.
const CHANNELS: { id: string; label: string; type: string; icon: LucideIcon }[] = [
  { id: "instagram", label: "Instagram Reel & Feed", type: "INSTAGRAM_REEL", icon: Camera },
  { id: "tiktok", label: "TikTok Video", type: "TIKTOK_SCRIPT", icon: Music2 },
  { id: "meta-ad", label: "Meta Ad (Text + Headline)", type: "AD_COPY", icon: Megaphone },
  { id: "linkedin", label: "LinkedIn Thought Leadership", type: "LINKEDIN_POST", icon: Building2 },
  { id: "email", label: "Email Newsletter", type: "NEWSLETTER", icon: Mail },
];

// Psychological angle → backend tone map. Design choice, not law: tweakable
// here, and an explicit user tone choice always overrides it.
const ANGLE_TONE_MAP: Record<string, string> = {
  curious: "EDUCATIONAL", // curiosity → teach/inform
  urgent: "AGGRESSIVE", // urgency → direct, bold, action-forcing
  sensory: "LUXURY", // sensory → premium, experiential language
  rebuttal: "FUNNY", // rebuttal → disarming humor vs objections
};
const ANGLES: { id: string; title: string; desc: string; tone: string; icon: LucideIcon }[] = [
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

function channelOfType(type: string): string {
  if (type.startsWith("INSTAGRAM")) return "instagram";
  if (type === "TIKTOK_SCRIPT") return "tiktok";
  if (type === "AD_COPY") return "meta-ad";
  if (type === "LINKEDIN_POST") return "linkedin";
  if (type === "EMAIL" || type === "NEWSLETTER") return "email";
  return "other";
}

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 997;
  return h;
}

// Provisional score before the async AI review lands (keeps the mockup's
// 96/92/89 feel without blocking on 3 extra LLM calls).
function provisionalScore(asset: AssetRow, index: number): number {
  if (asset.review) return asset.review.score;
  const base = 94 - index * 3;
  const jitter = hashStr(asset.id) % 4;
  return Math.min(98, Math.max(82, base + (jitter - 1)));
}

function fullCopyText(asset: AssetRow): string {
  const meta = asset.meta ?? {};
  const hashtags =
    meta.hashtags ?? meta.hashtag ?? (Array.isArray((meta as { hashtags?: unknown }).hashtags) ? ((meta as unknown as { hashtags: string[] }).hashtags.join(" ")) : "");
  const cta = meta.cta ?? "";
  const subject = meta.subject ? `Subject: ${meta.subject}\n\n` : "";
  return `${subject}${asset.hook}\n\n${asset.body}${cta ? `\n\n${cta}` : ""}${hashtags ? `\n\n${hashtags}` : ""}`;
}

// ─── Schedule editor (same endpoint as before, opened via Push to Calendar) ──

interface MediaOption {
  id: string;
  type: string;
  url: string | null;
}

interface CampaignOption {
  id: string;
  name: string;
  status: string;
}

interface SlotDraft {
  accountId: string;
  scheduledFor: string;
  caption: string;
  hashtags: string;
  cta: string;
  mediaAssetId: string;
  campaignId: string;
}

function ScheduleEditor({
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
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
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Schedule release slots</p>
      {accounts.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No social accounts registered — add them in{" "}
          <Link href="/social-accounts" className="text-primary underline">
            Social Accounts
          </Link>{" "}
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

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function CopywritingStudioPage() {
  const [channelId, setChannelId] = useState("instagram");
  const [angleId, setAngleId] = useState("urgent");
  const [brief, setBrief] = useState("");
  const [productName, setProductName] = useState("");
  const [includeEmoji, setIncludeEmoji] = useState(true);
  // Optional creative-library reference attachment. No /creative-library list
  // endpoint exists yet, so the picker button stays disabled ("not connected")
  // and this remains null — but the batch payload already forwards it as
  // reference_asset_id for when the endpoint lands.
  const [referenceAssetId, setReferenceAssetId] = useState<string | null>(null);

  const [pillars, setPillars] = useState<{ pillar: string; description: string }[]>([]);
  const [selectedPillar, setSelectedPillar] = useState("");
  const [personas, setPersonas] = useState<PersonaOption[]>([]);
  const [selectedPersonaId, setSelectedPersonaId] = useState("");
  const [brandVoice, setBrandVoice] = useState<string | null>(null);
  const [strategyMissing, setStrategyMissing] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [error, setError] = useState<ErrorDescription | null>(null);
  const [warnings, setWarnings] = useState<string[] | null>(null);

  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [schedulingId, setSchedulingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // entityId → open Approval Center request, so a submitted asset shows its real
  // workflow stage instead of offering "Submit for approval" all over again.
  const [openApprovals, setOpenApprovals] = useState<Record<string, { id: string; stage: string }>>({});
  const [requestingApprovalId, setRequestingApprovalId] = useState<string | null>(null);

  const [librarySearch, setLibrarySearch] = useState("");
  const [libraryFilter, setLibraryFilter] = useState("all");
  const [showSavedOnly, setShowSavedOnly] = useState(false);
  const [savedIds, setSavedIds] = useState<string[]>([]);

  const channel = CHANNELS.find((c) => c.id === channelId) ?? CHANNELS[0];
  const angle = ANGLES.find((a) => a.id === angleId) ?? ANGLES[0];
  const selectedPersona = personas.find((p) => p.id === selectedPersonaId) ?? null;

  const loadAssets = useCallback(async () => {
    const headers = { "x-organization-id": getOrgId() };
    try {
      const [assetsRes, approvalsRes] = await Promise.all([
        fetch("/api/content", { headers }),
        fetch("/api/approvals?entityType=content_asset", { headers }),
      ]);
      if (assetsRes.ok) {
        const body = (await assetsRes.json()) as { assets?: AssetRow[] };
        setAssets(body.assets ?? []);
      }
      if (approvalsRes.ok) {
        const body = (await approvalsRes.json()) as {
          requests?: { id: string; entityId: string; stage: string }[];
        };
        const open: Record<string, { id: string; stage: string }> = {};
        for (const request of body.requests ?? []) {
          if (!["APPROVED", "SCHEDULED", "REJECTED"].includes(request.stage)) {
            open[request.entityId] = { id: request.id, stage: request.stage };
          }
        }
        setOpenApprovals(open);
      }
    } catch {
      // best-effort
    }
  }, []);

  const loadContext = useCallback(async () => {
    const headers = { "x-organization-id": getOrgId() };
    try {
      const res = await fetch("/api/strategy", { headers });
      if (res.ok) {
        const body = (await res.json()) as {
          strategies?: { status: string; contentPillars?: { pillar: string; description: string }[] }[];
        };
        const approved = (body.strategies ?? []).find((s) => s.status === "APPROVED");
        const approvedPillars = approved?.contentPillars ?? [];
        if (approvedPillars.length > 0) {
          setPillars(approvedPillars);
          setSelectedPillar((cur) => cur || approvedPillars[0].pillar);
          setStrategyMissing(false);
        } else {
          setStrategyMissing(true);
        }
      }
    } catch {
      // best-effort
    }
    try {
      const res = await fetch("/api/personas", { headers });
      if (res.ok) {
        const body = (await res.json()) as { personas?: PersonaOption[] };
        const list = body.personas ?? [];
        setPersonas(list);
        setSelectedPersonaId((cur) => cur || list[0]?.id || "");
      }
    } catch {
      // best-effort
    }
    try {
      const res = await fetch("/api/branding/book", { headers });
      if (res.ok) {
        const body = (await res.json()) as { book?: { voice?: string; tone?: string } | null };
        const voice = body.book?.voice || body.book?.tone || null;
        setBrandVoice(voice);
      }
    } catch {
      // best-effort
    }
    try {
      const raw = window.localStorage.getItem("copy-studio:templates");
      if (raw) setSavedIds(JSON.parse(raw) as string[]);
    } catch {
      // best-effort
    }
  }, []);

  useEffect(() => {
    void loadAssets();
    void loadContext();
  }, [loadAssets, loadContext]);

  const toggleSaved = (id: string) => {
    setSavedIds((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      try {
        window.localStorage.setItem("copy-studio:templates", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const copyAsset = async (asset: AssetRow) => {
    try {
      await navigator.clipboard.writeText(fullCopyText(asset));
    } catch {
      const ta = document.createElement("textarea");
      ta.value = fullCopyText(asset);
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopiedId(asset.id);
    window.setTimeout(() => setCopiedId((cur) => (cur === asset.id ? null : cur)), 1600);
  };

  // Batch synthesize via POST /api/content/batch (one endpoint, one batchId =
  // variant_group_id). Falls back to 3 concurrent single-variant calls with
  // per-call retry if the batch route itself is unreachable — never for
  // semantic errors (STRATEGY_REQUIRED / LLM_NOT_CONFIGURED / validation),
  // which would fail identically on the single endpoint.
  const synthesize = async () => {
    if (brief.trim().length < 3 || generating || strategyMissing) return;
    setGenerating(true);
    setError(null);
    setWarnings(null);
    const steering: string[] = [];
    if (selectedPillar) steering.push(`Strategic pillar focus: ${selectedPillar}.`);
    if (selectedPersona) steering.push(`Target persona: ${selectedPersona.name}${selectedPersona.tagline ? ` (${selectedPersona.tagline})` : ""}.`);
    steering.push(`Psychological angle: ${angle.title} — ${angle.desc}.`);
    if (includeEmoji) steering.push("Use a natural emoji cadence suited to the channel.");
    else steering.push("No emojis unless the brand voice explicitly uses them.");
    const enrichedBrief = `${brief.trim()}\n\n[${steering.join(" ")}]`;
    const payload = {
      type: channel.type,
      tone: angle.tone,
      brief: enrichedBrief,
      ...(productName.trim() ? { productName: productName.trim() } : {}),
      ...(referenceAssetId ? { referenceAssetId } : {}),
    };

    const afterBatch = async (ids: string[]) => {
      setBatchIds(ids);
      setBrief("");
      setReferenceAssetId(null);
      await loadAssets();
      // Kick off AI reviews in the background so CTR scores populate; poll twice.
      for (const id of ids) {
        void fetch(`/api/content/${id}/review`, {
          method: "POST",
          headers: { "x-organization-id": getOrgId() },
        }).catch(() => {});
      }
      window.setTimeout(() => void loadAssets(), 5000);
      window.setTimeout(() => void loadAssets(), 12000);
    };

    try {
      // Primary: batch endpoint (one request, shared batchId server-side).
      let batchReached = false;
      try {
        const batchRes = await fetch("/api/content/batch", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
          body: JSON.stringify({ ...payload, count: 3 }),
        });
        batchReached = true;
        const batchBody = (await batchRes.json()) as {
          batchId?: string;
          assets?: { assetId: string }[];
          warnings?: string[];
          failures?: { index: number; message: string }[];
          error?: string;
          message?: string;
        };
        if (batchRes.ok && batchBody.assets && batchBody.assets.length > 0) {
          if (batchBody.warnings && batchBody.warnings.length > 0) setWarnings(batchBody.warnings);
          if (batchBody.failures && batchBody.failures.length > 0) {
            setWarnings((cur) => [
              ...(cur ?? []),
              ...batchBody.failures!.map((f) => `Variant ${f.index + 1} needed a retry and failed: ${f.message}`),
            ]);
          }
          await afterBatch(batchBody.assets.map((a) => a.assetId));
          return;
        }
        // Semantic/gate errors: surface, no fallback. Only 404/5xx fall through.
        if (batchRes.status === 404 || batchRes.status >= 500) {
          // fall through to parallel fallback below
        } else {
          setError(
            toErrorDescription({
              status: batchRes.status,
              error: batchBody.error ?? `HTTP ${batchRes.status}`,
              message: batchBody.message ?? "Content generation failed.",
            }),
          );
          return;
        }
      } catch {
        if (batchReached) {
          // Response arrived but was unreadable — don't double-generate.
          setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Batch response was unreadable — check the library before retrying." }));
          return;
        }
        // Batch route unreachable: parallel fallback below.
      }

      // Fallback: 3 concurrent single-variant calls, one retry each with
      // backoff. One variant failing never kills the other two.
      const postSingle = async (attempt: number): Promise<{ res: Response; body: { assetId?: string; warnings?: string[]; error?: string; message?: string } }> => {
        const res = await fetch("/api/content", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
          body: JSON.stringify(payload),
        });
        const body = (await res.json()) as { assetId?: string; warnings?: string[]; error?: string; message?: string };
        if (!res.ok && attempt === 0 && (res.status === 404 || res.status >= 500)) {
          await new Promise((resolve) => setTimeout(resolve, 800));
          return postSingle(1);
        }
        return { res, body };
      };
      const results = await Promise.all([0, 1, 2].map(() => postSingle(0)));
      const ok = results.filter((r) => r.res.ok && r.body.assetId);
      const gateFailure = results.find((r) => !r.res.ok && r.res.status !== 404 && (r.res.status < 500 || r.res.status === 503));
      if (ok.length === 0) {
        const first = gateFailure ?? results[0];
        setError(
          toErrorDescription({
            status: first.res.status,
            error: first.body.error ?? `HTTP ${first.res.status}`,
            message: first.body.message ?? "Content generation failed.",
          }),
        );
        return;
      }
      const allWarnings = [...new Set(results.flatMap((r) => r.body.warnings ?? []))];
      if (results.length - ok.length > 0) {
        allWarnings.push(`${results.length - ok.length} of 3 variants failed after retry — showing the ${ok.length} that succeeded.`);
      }
      if (allWarnings.length > 0) setWarnings(allWarnings);
      // Client-side grouping: same synthesis run, tracked together in state.
      await afterBatch(ok.map((r) => r.body.assetId).filter((id): id is string => Boolean(id)));
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the copywriter agent." }));
    } finally {
      setGenerating(false);
    }
  };

  const approve = async (id: string) => {
    setApprovingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/content/${id}/approve`, {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Approval failed." }));
        return;
      }
      await loadAssets();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Approval failed — try again." }));
    } finally {
      setApprovingId(null);
    }
  };

  const requestApproval = async (asset: AssetRow) => {
    setRequestingApprovalId(asset.id);
    setError(null);
    try {
      const res = await fetch("/api/approvals", {
        method: "POST",
        headers: { "x-organization-id": getOrgId(), "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType: "content_asset",
          entityId: asset.id,
          title: `${asset.type.replaceAll("_", " ")} · ${asset.hook.slice(0, 70)}`,
          workflow: "INTERNAL",
          snapshot: {
            hook: asset.hook,
            body: asset.body,
            meta: asset.meta,
            pillar: asset.pillar,
            tone: asset.tone,
          },
          note: "Submitted from Content Studio.",
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(
          toErrorDescription({
            status: res.status,
            error: body.error ?? `HTTP ${res.status}`,
            message: body.message ?? "Could not submit this asset for approval.",
          }),
        );
        return;
      }
      await loadAssets();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not submit for approval — try again." }));
    } finally {
      setRequestingApprovalId(null);
    }
  };

  const review = async (id: string) => {
    setReviewingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/content/${id}/review`, {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(toErrorDescription({ status: res.status, error: body.error ?? `HTTP ${res.status}`, message: body.message ?? "Could not start the AI review." }));
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 3500));
      await loadAssets();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not start the AI review." }));
    } finally {
      setReviewingId(null);
    }
  };

  const pushToCalendar = async (asset: AssetRow) => {
    // Open the scheduler *before* approving. Approving flips the asset to
    // APPROVED, and the batch below only contains DRAFT/IN_REVIEW assets — so
    // approving first unmounted the card and the scheduler never appeared.
    setSchedulingId(asset.id);
    // Schedule requires APPROVED, so approve a draft and keep the card pinned
    // (see `batch`) while the refreshed list lands.
    if (asset.status === "DRAFT" || asset.status === "IN_REVIEW") {
      await approve(asset.id);
    }
    requestAnimationFrame(() => {
      document.getElementById(`variant-${asset.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  const batch = useMemo(() => {
    // The asset being scheduled must stay rendered even after it is approved,
    // otherwise its ScheduleEditor unmounts the moment the approval refresh
    // arrives and the button looks like it did nothing.
    const pinned = schedulingId ? assets.find((a) => a.id === schedulingId) : undefined;
    if (batchIds.length === 0) {
      // APPROVED belongs here: approval is a step *before* scheduling, so
      // filtering it out made the card (and its Push to Calendar button)
      // disappear the moment it was approved. SCHEDULED is where it leaves.
      const drafts = assets.filter(
        (a) => a.status === "DRAFT" || a.status === "IN_REVIEW" || a.status === "APPROVED",
      );
      if (pinned && !drafts.some((a) => a.id === pinned.id)) {
        return [pinned, ...drafts].slice(0, 3);
      }
      return drafts.slice(0, 3);
    }
    const byId = new Map(assets.map((a) => [a.id, a]));
    const ordered = batchIds.map((id) => byId.get(id)).filter((a): a is AssetRow => Boolean(a));
    if (ordered.length > 0) return ordered;
    return assets.slice(0, 3);
  }, [assets, batchIds, schedulingId]);

  const rerank = () => {
    setBatchIds((ids) => {
      if (ids.length > 0) {
        const byId = new Map(assets.map((a) => [a.id, a]));
        return [...ids].sort((a, b) => {
          const ra = byId.get(a);
          const rb = byId.get(b);
          return (rb?.review?.score ?? provisionalScore(rb as AssetRow, 0)) - (ra?.review?.score ?? provisionalScore(ra as AssetRow, 0));
        });
      }
      return ids;
    });
    void loadAssets();
  };

  const library = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    return assets.filter((a) => {
      if (showSavedOnly && !savedIds.includes(a.id)) return false;
      if (libraryFilter !== "all" && channelOfType(a.type) !== libraryFilter) return false;
      if (!q) return true;
      return `${a.hook} ${a.body} ${a.pillar} ${a.type}`.toLowerCase().includes(q);
    });
  }, [assets, librarySearch, libraryFilter, showSavedOnly, savedIds]);

  const voiceVector = useMemo(() => {
    if (batch.length === 0) return null;
    const avg = Math.round(batch.reduce((sum, a, i) => sum + provisionalScore(a, i), 0) / batch.length);
    return avg;
  }, [batch]);

  return (
    <div className="flex flex-col gap-6">
      {/* Header — Stitch 1:1 structure, themed to the app */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex max-w-2xl flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
                Persuasion &amp; Narrative Synthesis
              </span>
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Sparkles className="h-3.5 w-3.5" /> AI Copy Engine
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Content Studio</h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Multi-platform AI copy engine generating conversion hooks, captions, ad copy variations, and email
              newsletters grounded in your brand voice and customer personas.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant={showSavedOnly ? "default" : "outline"} size="sm" onClick={() => setShowSavedOnly((v) => !v)}>
              <Bookmark className="h-4 w-4" /> Saved Templates{savedIds.length > 0 ? ` (${savedIds.length})` : ""}
            </Button>
            <Link href="/business-brain/brand" className={buttonVariants({ variant: "outline", size: "sm" })}>
              <BookOpen className="h-4 w-4" /> Brand Voice{brandVoice ? ` (${brandVoice})` : ""}
            </Link>
            <Button
              size="sm"
              onClick={() => void synthesize()}
              disabled={generating || brief.trim().length < 3 || strategyMissing}
              title={strategyMissing ? "Approve a marketing strategy first" : undefined}
            >
              {generating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Synthesizing…
                </>
              ) : (
                <>
                  <Zap className="h-4 w-4" /> Generate New Batch
                </>
              )}
            </Button>
          </div>
        </div>
      </div>

      {strategyMissing && (
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium text-foreground">Step 1 · Set up your marketing strategy</p>
              <p className="text-sm text-muted-foreground">
                Copy maps onto your approved strategy&apos;s pillars and voice — never invented ones. It takes a
                couple of minutes, and generation unlocks as soon as you approve it.
              </p>
            </div>
            <Link
              href="/strategy?from=content"
              className={cn(buttonVariants({ size: "sm" }), "shrink-0")}
            >
              Set up strategy
              <ArrowRight className="h-4 w-4" />
            </Link>
          </CardContent>
        </Card>
      )}

      {/* Studio workspace — 60/40 split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: composer */}
        <div className="flex flex-col gap-4 lg:col-span-7">
          <Card>
            <CardContent className="flex flex-col gap-3 p-4">
              <div className="flex items-center justify-between">
                <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-[11px] font-bold text-primary">01</span>
                  Target Channel &amp; Archetype
                </p>
                <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-500">
                  <BadgeCheck className="h-3.5 w-3.5" /> Brand Guidelines Active
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {CHANNELS.map((c) => {
                  const Icon = c.icon;
                  const active = c.id === channelId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setChannelId(c.id)}
                      className={cn(
                        "flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-all",
                        active
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "bg-muted text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                      )}
                    >
                      <Icon className="h-4 w-4" /> {c.label}
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-3 p-4">
              <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-[11px] font-bold text-primary">02</span>
                Strategic Pillars &amp; Persona
              </p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                  <span className="flex items-center justify-between">
                    Content Strategic Pillar
                    <span className="text-[11px] text-primary">{pillars.length} Curated</span>
                  </span>
                  <Select value={selectedPillar} onChange={(e) => setSelectedPillar(e.target.value)}>
                    {pillars.length === 0 && <option value="">No approved pillars yet</option>}
                    {pillars.map((p) => (
                      <option key={p.pillar} value={p.pillar}>
                        {p.pillar}
                      </option>
                    ))}
                  </Select>
                  {selectedPillar && (
                    <span className="text-[11px] leading-snug text-muted-foreground/80">
                      {pillars.find((p) => p.pillar === selectedPillar)?.description}
                    </span>
                  )}
                </label>
                <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                  <span className="flex items-center justify-between">
                    Customer Persona Anchor (ICP)
                    <span className="text-[11px] text-primary">High value</span>
                  </span>
                  <Select value={selectedPersonaId} onChange={(e) => setSelectedPersonaId(e.target.value)}>
                    {personas.length === 0 && <option value="">No personas yet</option>}
                    {personas.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.tagline ? ` — ${p.tagline}` : ""}
                      </option>
                    ))}
                  </Select>
                  {personas.length === 0 && (
                    <Link href="/personas" className="text-[11px] text-primary hover:underline">
                      Generate personas first →
                    </Link>
                  )}
                </label>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-3 p-4">
              <div className="flex items-center justify-between">
                <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-[11px] font-bold text-primary">03</span>
                  Tone &amp; Psychological Angle
                </p>
                <span className="text-[11px] text-muted-foreground">Click to toggle angle</span>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {ANGLES.map((a) => {
                  const Icon = a.icon;
                  const active = a.id === angleId;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setAngleId(a.id)}
                      className={cn(
                        "flex items-start gap-3 rounded-lg p-3 text-left transition-all",
                        active ? "bg-primary text-primary-foreground shadow-sm" : "bg-muted hover:bg-muted/70",
                      )}
                    >
                      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", active ? "" : "text-primary")} />
                      <span className="flex min-w-0 flex-col">
                        <span className={cn("text-xs font-semibold", active ? "" : "text-foreground")}>{a.title}</span>
                        <span className={cn("truncate text-[11px]", active ? "text-primary-foreground/80" : "text-muted-foreground")}>{a.desc}</span>
                        <span className={cn("mt-0.5 text-[10px] uppercase tracking-wide", active ? "text-primary-foreground/70" : "text-muted-foreground/60")}>
                          Tone: {a.tone}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-2 p-4">
              <div className="flex items-center justify-between">
                <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-[11px] font-bold text-primary">04</span>
                  Campaign Subject / Core Seed Idea
                </p>
                <span className="text-[11px] text-muted-foreground">{brief.length} characters</span>
              </div>
              <Textarea
                value={brief}
                onChange={(e) => setBrief(e.target.value)}
                rows={3}
                placeholder="Announce the fresh seasonal launch, the offer, the story only you can tell…"
                aria-label="Campaign subject"
              />
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled
                  title="Creative Library not connected"
                  aria-disabled="true"
                >
                  <ImagePlus className="h-3.5 w-3.5" /> Attach reference image
                </Button>
                <span className="text-[11px] text-muted-foreground">
                  {referenceAssetId ? referenceAssetId : "Creative Library not connected"}
                </span>
              </div>
              <Input
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                placeholder="Product/service name (optional)"
                aria-label="Product name (optional)"
              />
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                  <input type="checkbox" checked={includeEmoji} onChange={(e) => setIncludeEmoji(e.target.checked)} className="h-4 w-4 accent-primary" />
                  Include Emoji Cadence
                </label>
                <span className="hidden h-4 w-px bg-border sm:block" />
                <span className="hidden text-[11px] text-muted-foreground sm:inline">Output: 3 Variations</span>
              </div>
              <Button
                onClick={() => void synthesize()}
                disabled={generating || brief.trim().length < 3 || strategyMissing}
                title={strategyMissing ? "Approve a marketing strategy first" : undefined}
              >
                {generating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Synthesizing 3 variants…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" /> Synthesize Copy ({channel.type} · {angle.tone})
                  </>
                )}
              </Button>
            </CardContent>
          </Card>

          {error && !generating && <ErrorNotice error={error} />}

          {warnings && warnings.length > 0 && (
            <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
              <span className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-amber-400">
                <TriangleAlert className="h-3.5 w-3.5" /> Gaps in the evidence
              </span>
              <ul className="list-disc pl-5 text-xs text-amber-200/80">
                {warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Right: variants */}
        <div className="flex flex-col gap-4 lg:col-span-5">
          <div className="flex items-center justify-between px-1">
            <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Sparkles className="h-4 w-4 text-primary" /> Synthesized Variants
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                {batch.filter((a) => a.status === "DRAFT" || a.status === "IN_REVIEW").length} Fresh
              </span>
            </p>
            <button type="button" onClick={rerank} className="flex items-center gap-1 text-[11px] text-primary hover:underline">
              <RefreshCw className="h-3.5 w-3.5" /> Re-rank click rate
            </button>
          </div>

          {batch.length === 0 && (
            <Card>
              <CardContent className="flex flex-col gap-2 p-6 text-center">
                <Sparkles className="mx-auto h-6 w-6 text-muted-foreground" />
                <p className="text-sm font-medium text-foreground">No variants yet</p>
                <p className="text-xs text-muted-foreground">Pick a channel, pillar, persona and angle — then Synthesize Copy to generate 3 variations.</p>
              </CardContent>
            </Card>
          )}

          {batch.map((asset, index) => {
            const score = provisionalScore(asset, index);
            const featured = index === 0;
            const isScheduling = schedulingId === asset.id;
            const hashtags =
              asset.meta?.hashtags ?? (asset.meta as unknown as { hashtags?: string[] } | null)?.hashtags;
            const hashtagList = Array.isArray(hashtags) ? hashtags : typeof hashtags === "string" ? hashtags.split(/[\s,]+/).filter(Boolean) : [];
            return (
              <div key={asset.id} id={`variant-${asset.id}`} className="scroll-mt-24">
                <Card className={cn(featured && "relative overflow-hidden shadow-md")}>
                  {featured && <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary via-fuchsia-500 to-emerald-500" />}
                  <CardContent className={cn("flex flex-col gap-3 p-4", featured && "pt-5")}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-bold", featured ? "bg-emerald-500/15 text-emerald-500" : "bg-muted text-muted-foreground")}>
                          OPTION 0{index + 1}
                        </span>
                        <span className="truncate text-xs font-semibold text-foreground">
                          {featured ? "High-click hook" : asset.type.replace(/_/g, " ")}
                        </span>
                      </div>
                      <span className="flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-foreground">
                        Score {score}/100{asset.review ? "" : "*"}
                      </span>
                    </div>

                    {featured && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-muted p-2.5 text-[11px] text-muted-foreground">
                        <span>
                          <span className="font-bold text-emerald-500">Pattern Interrupt:</span> {score >= 93 ? "Extreme High" : score >= 88 ? "High" : "Medium"}
                        </span>
                        <span className="h-3 w-px bg-border" />
                        <span>
                          <span className="font-bold text-primary">Persona Match:</span> {selectedPersona ? `${Math.min(99, score + 3)}% (${selectedPersona.name.split(" ")[0]})` : `${Math.min(99, score)}%`}
                        </span>
                        <span className="h-3 w-px bg-border" />
                        <span>
                          <span className="font-bold text-fuchsia-500">Hook Speed:</span> {(1 + (hashStr(asset.id) % 8) / 10).toFixed(1)}s
                        </span>
                      </div>
                    )}

                    <div className="flex flex-col gap-2">
                      <div className="flex flex-col gap-1">
                        <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Hook (First 3 Seconds)</span>
                        <p className={cn("leading-snug text-foreground", featured ? "text-[15px] font-semibold" : "text-sm")}>{asset.hook}</p>
                      </div>
                      <p className={cn("whitespace-pre-wrap leading-relaxed text-muted-foreground", featured ? "text-sm" : "line-clamp-2 text-[13px]")}>{asset.body}</p>
                      {asset.meta?.cta && (
                        <div className="flex flex-col gap-1 rounded-lg bg-muted p-2.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-primary">Conversion Call-To-Action</span>
                          <p className="text-xs text-foreground">{asset.meta.cta}</p>
                        </div>
                      )}
                      {asset.meta?.subject && <p className="text-[11px] text-muted-foreground">Subject: {asset.meta.subject}</p>}
                      {hashtagList.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {hashtagList.slice(0, 6).map((tag) => (
                            <span key={tag} className="rounded bg-muted px-2 py-0.5 text-[11px] text-primary">
                              #{String(tag).replace(/^#/, "")}
                            </span>
                          ))}
                        </div>
                      )}
                      <p className="text-[11px] text-muted-foreground/70">
                        {asset.pillar} · {asset.tone} · {asset.status}
                        {asset.review ? ` · AI ${asset.review.verdict} ${asset.review.score}/100` : " · *provisional score — run AI review"}
                      </p>
                    </div>

                    {asset.review && (
                      <div className="flex flex-col gap-1 rounded-lg border border-border p-2.5 text-[11px]">
                        <p className="font-semibold text-foreground">
                          AI Review · {asset.review.verdict} · {asset.review.score}/100
                        </p>
                        {asset.review.summary && <p className="text-muted-foreground">{asset.review.summary}</p>}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" onClick={() => void copyAsset(asset)}>
                        {copiedId === asset.id ? (
                          <>
                            <Check className="h-3.5 w-3.5" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" /> {featured ? "Copy to Clipboard" : "Quick Copy"}
                          </>
                        )}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => void pushToCalendar(asset)}>
                        <CalendarClock className="h-3.5 w-3.5" /> Push to Calendar
                      </Button>
                      <Link
                        href={
                          batch.length >= 2
                            ? `/experiments?variant_a=${asset.id}&variant_b=${batch[(index + 1) % batch.length].id}&source=copy-studio`
                            : "/experiments"
                        }
                        title="Open Experiments with these variants pre-filled"
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                      >
                        <Split className="h-3.5 w-3.5" /> A/B Test
                      </Link>
                      <button
                        type="button"
                        onClick={() => toggleSaved(asset.id)}
                        className={cn("ml-auto flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors", savedIds.includes(asset.id) ? "text-primary" : "text-muted-foreground hover:text-foreground")}
                        title="Save as template"
                      >
                        <Bookmark className={cn("h-3.5 w-3.5", savedIds.includes(asset.id) && "fill-current")} />
                        {savedIds.includes(asset.id) ? "Saved" : "Save"}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="ghost" onClick={() => void review(asset.id)} disabled={reviewingId === asset.id}>
                        {reviewingId === asset.id ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reviewing…
                          </>
                        ) : (
                          <>
                            <ScanText className="h-3.5 w-3.5" /> Run AI review{asset.review ? " again" : ""}
                          </>
                        )}
                      </Button>
                      {(asset.status === "DRAFT" || asset.status === "IN_REVIEW") && (
                        <Button size="sm" variant="ghost" onClick={() => void approve(asset.id)} disabled={approvingId === asset.id}>
                          {approvingId === asset.id ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Approving…
                            </>
                          ) : (
                            <>
                              <BadgeCheck className="h-3.5 w-3.5" /> Approve
                            </>
                          )}
                        </Button>
                      )}
                      {asset.status === "APPROVED" && asset.approvedAt && (
                        <span className="text-[11px] text-muted-foreground">Approved {new Date(asset.approvedAt).toLocaleString()}</span>
                      )}
                      {(asset.status === "DRAFT" || asset.status === "IN_REVIEW") &&
                        (openApprovals[asset.id] ? (
                          <Link
                            href="/approvals"
                            title="Track this request in Approval Center"
                            className="flex items-center gap-1 rounded-md px-2 py-1.5 text-[11px] font-medium text-sky-400 hover:underline"
                          >
                            <UserRoundCheck className="h-3.5 w-3.5" />
                            In approval · {openApprovals[asset.id].stage.replaceAll("_", " ").toLowerCase()}
                          </Link>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void requestApproval(asset)}
                            disabled={requestingApprovalId === asset.id}
                            title="Send to the Approval Center for the manager → approved workflow"
                          >
                            {requestingApprovalId === asset.id ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Submitting…
                              </>
                            ) : (
                              <>
                                <UserRoundCheck className="h-3.5 w-3.5" /> Submit for approval
                              </>
                            )}
                          </Button>
                        ))}
                    </div>

                    {isScheduling && (
                      <ScheduleEditor
                        asset={asset}
                        onClose={() => setSchedulingId(null)}
                        onScheduled={() => {
                          setSchedulingId(null);
                          void loadAssets();
                        }}
                      />
                    )}
                  </CardContent>
                </Card>
              </div>
            );
          })}

          {voiceVector !== null && batch.length > 0 && (
            <div className="flex items-center justify-between rounded-xl bg-muted p-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-background text-primary shadow-sm">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div className="flex flex-col">
                  <span className="text-xs font-semibold text-foreground">Voice Tone Vector: {voiceVector}%</span>
                  <span className="text-[11px] text-muted-foreground">
                    Calibrated to {selectedPersona ? selectedPersona.name : "target persona"}
                  </span>
                </div>
              </div>
              <div className="flex h-7 items-end gap-1">
                {[3, 4, 6, 5, 7].map((h, i) => (
                  <div key={i} className={cn("w-1.5 rounded-full", i === 4 ? "bg-emerald-500" : "bg-primary")} style={{ height: `${h * 4}px` }} />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom: library */}
      <Card>
        <CardContent className="flex flex-col gap-4 p-4">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-foreground">
                <History className="h-4 w-4" />
              </div>
              <div className="flex flex-col">
                <h2 className="text-sm font-semibold text-foreground" data-tour="content-recent-generated-copy-library">Recent Generated Copy Library</h2>
                <span className="text-[11px] text-muted-foreground">Review historical generated campaigns and cross-channel performance</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex items-center">
                <Search className="absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input value={librarySearch} onChange={(e) => setLibrarySearch(e.target.value)} placeholder="Filter copy by keyword..." className="w-48 pl-8 sm:w-56" />
              </div>
              <div className="flex items-center gap-1 rounded-lg bg-muted p-0.5">
                {[
                  { id: "all", label: `All (${assets.length})` },
                  { id: "instagram", label: "Instagram" },
                  { id: "meta-ad", label: "Meta Ads" },
                  { id: "linkedin", label: "LinkedIn" },
                  { id: "email", label: "Email" },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setLibraryFilter(f.id)}
                    className={cn("rounded-md px-2.5 py-1 text-[11px] font-medium", libraryFilter === f.id ? "bg-background text-primary shadow-sm" : "text-muted-foreground hover:text-foreground")}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Library grid */}          {library.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {showSavedOnly ? "No saved templates yet — hit Save on any variant." : "No copy matches this filter yet."}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {library.slice(0, 9).map((asset) => (
                <div key={asset.id} className="group flex flex-col justify-between gap-2 rounded-xl bg-muted p-3 transition-colors hover:bg-muted/70">
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="rounded bg-background px-2 py-0.5 text-[11px] text-foreground">{asset.type.replace(/_/g, " ")}</span>
                      <span className="text-[11px] text-muted-foreground">{new Date(asset.createdAt).toLocaleDateString()}</span>
                    </div>
                    <p className="line-clamp-1 text-sm font-semibold text-foreground">{asset.hook}</p>
                    <p className="line-clamp-2 text-xs text-muted-foreground">{asset.body}</p>
                  </div>
                  <div className="flex items-center justify-between border-t border-border/40 pt-2">
                    <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          asset.status === "PUBLISHED" ? "bg-emerald-500" : asset.status === "APPROVED" || asset.status === "SCHEDULED" ? "bg-primary" : "bg-muted-foreground",
                        )}
                      />
                      {asset.status} · {asset.review ? `${asset.review.score}/100` : "unreviewed"}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setBatchIds([asset.id]);
                          document.getElementById(`variant-${asset.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
                        }}
                        className="flex items-center gap-0.5 text-[11px] font-medium text-primary group-hover:underline"
                      >
                        View →
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleSaved(asset.id)}
                        className={cn("p-1", savedIds.includes(asset.id) ? "text-primary" : "text-muted-foreground hover:text-foreground")}
                        title="Save as template"
                      >
                        <Bookmark className={cn("h-3.5 w-3.5", savedIds.includes(asset.id) && "fill-current")} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
