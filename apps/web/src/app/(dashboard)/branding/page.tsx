"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Ban,
  BadgeCheck,
  BookOpen,
  Brush,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  History,
  Loader2,
  Printer,
  Quote,
  RefreshCw,
  Shapes,
  ShieldCheck,
  Sparkles,
  Wand2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorNotice } from "@/components/ErrorNotice";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toErrorDescription, type ErrorDescription } from "@/lib/error-guidance";
import { getOrgId } from "@/lib/org-client";
import { useAccounts } from "@/lib/use-accounts";

// ─── Types (mirroring package/domain/src/branding/types.ts shapes) ──────────

interface LogoConcept {
  name: string;
  symbol: string;
  wordmark: string;
  construction: string;
  usage: string;
}

interface ColorSwatch {
  role: string;
  name: string;
  hex: string;
  rationale: string;
}

interface BookTypography {
  headingFont?: string;
  bodyFont?: string;
  headingRationale?: string;
  availability?: string;
  usage?: string;
}

interface BookRow {
  id: string;
  status: "DRAFT" | "APPROVED" | "SUPERSEDED";
  visualDirection: string | null;
  typography: BookTypography | null;
  colorPalette: ColorSwatch[] | null;
  logoConcepts: LogoConcept[] | null;
  photographyStyle: string | null;
  iconStyle: string | null;
  graphicStyle: string | null;
  voice: string | null;
  tone: string | null;
  dos: string[] | null;
  donts: string[] | null;
  imagery: string | null;
  layouts: string | null;
  messaging: string | null;
  approvedAt: string | null;
  createdAt: string;
}

interface NameIdeaRow {
  id: string;
  status: "DRAFT" | "APPROVED" | "SUPERSEDED";
  target: string;
  name: string;
  meaning: string | null;
  positioning: string | null;
  domainSuggestions: string[] | null;
  socialHandleSuggestions: string[] | null;
  approvedAt: string | null;
  createdAt: string;
}

const TARGETS = [
  { value: "business", label: "Business" },
  { value: "product", label: "Product" },
  { value: "service", label: "Service" },
] as const;

// ─── Pure helpers ────────────────────────────────────────────────────────────

function str(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

function strList(value: string[] | null | undefined): string[] {
  return Array.isArray(value) && value.length > 0 ? value.slice() : [];
}

function list<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) && value.length > 0 ? value.slice() : [];
}

function initials(value: string): string {
  const clean = value.replace(/[^A-Za-z0-9 ]/g, " ").trim();
  if (!clean) return "GB";
  const words = clean.split(/\s+/);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return words
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex.trim());
  if (!m) return [0, 0, 0];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

function hexToHsl(hex: string): [number, number, number] {
  const [rRaw, gRaw, bRaw] = hexToRgb(hex);
  const r = rRaw / 255;
  const g = gRaw / 255;
  const b = bRaw / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
    }
    h /= 6;
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

function readableTextOn(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? "#0b1c30" : "#ffffff";
}

function statusVariant(
  status: BookRow["status"],
): "success" | "warning" | "outline" {
  if (status === "APPROVED") return "success";
  if (status === "DRAFT") return "warning";
  return "outline";
}

function statusLabel(status: BookRow["status"]): string {
  if (status === "APPROVED") return "Brand Book Active";
  if (status === "DRAFT") return "Draft — Awaiting Review";
  return "Superseded";
}

function computeHealth(book: BookRow): number {
  const checks = [
    book.logoConcepts && book.logoConcepts.length > 0,
    book.colorPalette && book.colorPalette.length > 0,
    !!book.typography,
    str(book.visualDirection).length > 0,
    str(book.photographyStyle).length > 0,
    str(book.iconStyle).length > 0,
    str(book.graphicStyle).length > 0,
    str(book.voice).length > 0,
    str(book.tone).length > 0,
    (book.dos ?? []).length > 0,
    (book.donts ?? []).length > 0,
  ];
  const done = checks.filter(Boolean).length;
  return Math.round((done / checks.length) * 100);
}

function buildPromptPack(book: BookRow, brandName: string): string {
  const parts: string[] = [];
  if (str(book.iconStyle)) parts.push(`iconography: ${book.iconStyle}`);
  if (str(book.photographyStyle)) parts.push(`photography: ${book.photographyStyle}`);
  if (str(book.graphicStyle)) parts.push(`graphics: ${book.graphicStyle}`);
  if (str(book.visualDirection)) parts.push(`direction: ${book.visualDirection}`);
  if (str(book.voice)) parts.push(`voice: ${book.voice}`);
  const anchors = (book.colorPalette ?? [])
    .slice(0, 3)
    .map((c) => `${c.name} ${c.hex}`)
    .filter(Boolean);
  if (anchors.length) parts.push(`palette anchors: ${anchors.join(" · ")}`);
  const neg = (book.donts ?? []).slice(0, 4).join(", ") || "synthetic artifacts";
  return `${brandName || "your brand"} brand system — ${parts.join("; ")}. --no ${neg}`;
}

function downloadBook(book: BookRow) {
  const blob = new Blob([JSON.stringify(book, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `brand-book-${book.id.slice(0, 8)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadNames(ideas: NameIdeaRow[]) {
  const blob = new Blob([JSON.stringify(ideas, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "name-ideas.json";
  a.click();
  URL.revokeObjectURL(url);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ─── Small presentational pieces ─────────────────────────────────────────────

function MicroChip({
  children,
  tone = "default",
}: {
  children: React.ReactNode;
  tone?: "default" | "primary" | "success" | "warn" | "danger" | "accent";
}) {
  const tones: Record<string, string> = {
    default: "border-border bg-white/[0.03] text-muted-foreground",
    primary: "border-primary/25 bg-primary/10 text-primary",
    success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
    warn: "border-amber-500/30 bg-amber-500/10 text-amber-400",
    danger: "border-rose-500/30 bg-rose-500/10 text-rose-400",
    accent: "border-secondary/25 bg-primary/5 text-foreground",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

function SectionHeader({
  number,
  title,
  description,
  right,
}: {
  number: string;
  title: string;
  description: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-md bg-primary/10 font-mono text-[10px] font-bold text-primary">
            {number}
          </span>
          <h3 className="text-base font-semibold tracking-tight">{title}</h3>
        </div>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      {right}
    </div>
  );
}

function CopyButton({
  text,
  label,
  copied,
  onCopied,
  className,
  variant = "outline",
  size = "sm",
}: {
  text: string;
  label: string;
  copied: boolean;
  onCopied: () => void;
  className?: string;
  variant?: "outline" | "secondary" | "ghost";
  size?: "sm" | "default" | "icon";
}) {
  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      onClick={() => {
        void copyText(text).then((ok) => {
          if (ok) onCopied();
        });
      }}
      title={copied ? "Copied to clipboard" : `Copy ${label.toLowerCase()}`}
    >
      {copied ? <Check /> : <Copy />}
      <span>{copied ? "Copied!" : label}</span>
    </Button>
  );
}

function Ring({ value, label }: { value: number; label: string }) {
  const R = 15.9155;
  const C = 2 * Math.PI * R;
  const dash = (Math.min(100, Math.max(0, value)) / 100) * C;
  return (
    <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
      <svg className="h-full w-full -rotate-90" viewBox="0 0 36 36">
        <circle
          cx="18"
          cy="18"
          r={R}
          fill="none"
          stroke="currentColor"
          strokeWidth="3.5"
          className="text-muted/30"
        />
        <circle
          cx="18"
          cy="18"
          r={R}
          fill="none"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeDasharray={`${dash}, ${C}`}
          strokeLinecap="round"
          className="text-primary"
        />
      </svg>
      <span className="absolute flex flex-col items-center leading-none">
        <span className="text-[11px] font-bold text-foreground">{value}%</span>
        <span className="font-mono text-[6px] font-semibold uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
      </span>
    </div>
  );
}

function FactCard({
  icon,
  label,
  value,
  detail,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-white/[0.03] p-3">
      <span className="flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
        {icon}
        {label}
      </span>
      <span className="truncate text-sm font-medium text-foreground" title={value}>
        {value}
      </span>
      <span className="line-clamp-2 text-[11px] text-muted-foreground">{detail}</span>
    </div>
  );
}

function MonoRow({
  k,
  v,
  accent,
}: {
  k: string;
  v: string;
  accent?: boolean;
}) {
  return (
    <div className="flex justify-between gap-3 border-b border-border/60 pb-1">
      <span className="truncate font-mono text-[11px] text-muted-foreground">{k}:</span>
      <span
        className={`truncate text-right font-mono text-[11px] font-semibold ${accent ? "text-primary" : "text-foreground"}`}
      >
        {v}
      </span>
    </div>
  );
}

// ─── Logo concept card ───────────────────────────────────────────────────────

function LogoConceptCard({ concept, index }: { concept: LogoConcept; index: number }) {
  const mark = initials(concept.wordmark || concept.name);
  return (
    <Card className="glass flex flex-col justify-between gap-4 p-5" data-tour="branding-logo-concept-card">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-foreground">{concept.name}</span>
        <span className="font-mono text-[10px] text-muted-foreground">CONCEPT {index + 1}</span>
      </div>
      <div className="flex h-28 items-center justify-center rounded-lg border border-border bg-gradient-to-br from-white/[0.04] to-transparent p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-primary font-headline text-sm font-bold tracking-tight text-primary-foreground shadow-md">
            {mark}
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-bold tracking-tight text-foreground">
              {concept.wordmark || concept.name}
            </span>
            <span className="font-mono text-[9px] font-bold uppercase tracking-widest text-primary">
              Monogram · 1x
            </span>
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-2 text-xs text-muted-foreground">
        <p>
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-foreground">
            Symbol&nbsp;·&nbsp;
          </span>
          {concept.symbol}
        </p>
        <p>
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-foreground">
            Construction&nbsp;·&nbsp;
          </span>
          {concept.construction}
        </p>
        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-foreground">
            Usage
          </span>
          <span className="rounded-full border border-border bg-white/[0.03] px-2 py-0.5 text-right font-mono text-[10px] text-primary">
            {concept.usage}
          </span>
        </div>
      </div>
    </Card>
  );
}

// ─── Color swatch card ───────────────────────────────────────────────────────

function SwatchCard({
  swatch,
  copied,
  onCopied,
}: {
  swatch: ColorSwatch;
  copied: boolean;
  onCopied: () => void;
}) {
  const [r, g, b] = hexToRgb(swatch.hex);
  const [h, s, l] = hexToHsl(swatch.hex);
  const textColor = readableTextOn(swatch.hex);
  return (
    <Card className="glass overflow-hidden" data-tour="branding-swatch-card">
      <div
        className="flex h-28 flex-col justify-between p-4"
        style={{ backgroundColor: swatch.hex, color: textColor }}
      >
        <span className="text-sm font-bold">{swatch.role}</span>
        <div className="flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-wider opacity-90">{swatch.name}</span>
          <span className="font-mono text-[10px] opacity-80">{swatch.hex}</span>
        </div>
      </div>
      <div className="flex flex-col gap-2 p-4">
        <Button
          variant="outline"
          size="sm"
          className="w-full justify-between font-mono"
          onClick={() => void copyText(swatch.hex).then((ok) => ok && onCopied())}
        >
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">HEX</span>
          <span className="font-bold text-foreground">{swatch.hex}</span>
          {copied ? <Check className="text-emerald-400" /> : <Copy />}
        </Button>
        <div className="flex items-center justify-between px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
          <span>RGB</span>
          <span className="text-foreground">
            {r}, {g}, {b}
          </span>
        </div>
        <div className="flex items-center justify-between px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
          <span>HSL</span>
          <span className="text-foreground">
            {h}°, {s}%, {l}%
          </span>
        </div>
        <p className="pt-1 text-[11px] leading-relaxed text-muted-foreground">
          {swatch.rationale}
        </p>
      </div>
    </Card>
  );
}

// ─── Main page ───────────────────────────────────────────────────────────────

export default function BrandingPage() {
  const { current } = useAccounts();
  const brandName = str(current?.businessName) || "Your Brand";

  // Share of gameplay state.
  const [target, setTarget] = useState<"business" | "product" | "service">("business");
  const [description, setDescription] = useState("");
  const [generatingNames, setGeneratingNames] = useState(false);
  const [ideas, setIdeas] = useState<NameIdeaRow[]>([]);
  const [approvingName, setApprovingName] = useState(false);

  const [generatingBook, setGeneratingBook] = useState(false);
  const [books, setBooks] = useState<BookRow[]>([]);
  const [approvingBook, setApprovingBook] = useState(false);

  const [showHistory, setShowHistory] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedHex, setCopiedHex] = useState<string | null>(null);
  const [error, setError] = useState<ErrorDescription | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [namesRes, booksRes] = await Promise.all([
        fetch("/api/branding/names", { headers: { "x-organization-id": getOrgId() } }),
        fetch("/api/branding/book", { headers: { "x-organization-id": getOrgId() } }),
      ]);
      if (namesRes.ok) {
        const body = (await namesRes.json()) as { ideas?: NameIdeaRow[] };
        setIdeas(body.ideas ?? []);
      }
      if (booksRes.ok) {
        const body = (await booksRes.json()) as { books?: BookRow[] };
        setBooks(body.books ?? []);
      }
    } catch {
      // Listing is best-effort.
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const generateNames = async () => {
    setGeneratingNames(true);
    setError(null);
    try {
      const res = await fetch("/api/branding/names", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({
          target,
          ...(target !== "business" && description.trim()
            ? { description: description.trim() }
            : {}),
        }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(
          toErrorDescription({
            status: res.status,
            error: body.error ?? `HTTP ${res.status}`,
            message: body.message ?? "Name generation failed.",
          }),
        );
        return;
      }
      void loadAll();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the naming agent." }));
    } finally {
      setGeneratingNames(false);
    }
  };

  const generateBook = async () => {
    setGeneratingBook(true);
    setError(null);
    try {
      const res = await fetch("/api/branding/book", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({}),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(
          toErrorDescription({
            status: res.status,
            error: body.error ?? `HTTP ${res.status}`,
            message: body.message ?? "Brand book generation failed.",
          }),
        );
        return;
      }
      void loadAll();
    } catch {
      setError(toErrorDescription({ status: 0, error: "NETWORK", message: "Could not reach the brand designer." }));
    } finally {
      setGeneratingBook(false);
    }
  };

  const approveName = async (id: string) => {
    setApprovingName(true);
    setError(null);
    try {
      const res = await fetch(`/api/branding/names/${id}/approve`, {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(
          toErrorDescription({
            status: res.status,
            error: body.error ?? `HTTP ${res.status}`,
            message: body.message ?? "Approval failed.",
          }),
        );
        return;
      }
      void loadAll();
    } finally {
      setApprovingName(false);
    }
  };

  const approveBook = async (id: string) => {
    setApprovingBook(true);
    setError(null);
    try {
      const res = await fetch(`/api/branding/book/${id}/approve`, {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(
          toErrorDescription({
            status: res.status,
            error: body.error ?? `HTTP ${res.status}`,
            message: body.message ?? "Approval failed.",
          }),
        );
        return;
      }
      void loadAll();
    } finally {
      setApprovingBook(false);
    }
  };

  // Derive the active book: a draft under review first, else the current brand book.
  const draftBooks = books.filter((b) => b.status === "DRAFT");
  const approvedBooks = books.filter((b) => b.status === "APPROVED");
  const active = draftBooks[0] ?? approvedBooks[0] ?? null;
  const history = books.filter((b) => b.id !== active?.id);

  const draftIdeas = ideas.filter((i) => i.status === "DRAFT");
  const ideaHistory = ideas.filter((i) => i.status !== "DRAFT");

  const health = active ? computeHealth(active) : 0;
  const promptPack = useMemo(
    () => (active ? buildPromptPack(active, brandName) : ""),
    [active, brandName],
  );
  const lastAudit = active
    ? new Date(active.approvedAt ?? active.createdAt).toLocaleString()
    : "—";

  return (
    <div className="flex flex-col gap-6">
      {/* ── Error banner ─────────────────────────────────────────────────── */}
      {error && <ErrorNotice error={error} />}

      {/* ── Top ribbon ───────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
              <span>Strategy</span>
              <span className="text-muted-foreground/60">/</span>
              <span className="font-bold text-primary">Branding</span>
              <span className="mx-1 text-muted-foreground/50">•</span>
              {active ? (
                <MicroChip tone={active.status === "DRAFT" ? "warn" : "success"}>
                  {statusLabel(active.status)}
                </MicroChip>
              ) : (
                <MicroChip>No Brand Book Yet</MicroChip>
              )}
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">
              <span className="text-gradient">Brand Identity &amp; Generative Core</span>
            </h1>
            <p className="text-sm text-muted-foreground">
              The central brand rulebook — logo concepts, palette tokens, typography, tone
              guardrails and visual direction every future generation follows.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {active && (
              <CopyButton
                text={promptPack}
                label="Copy Prompt Pack"
                copied={copiedPrompt}
                onCopied={() => setCopiedPrompt(true)}
              />
            )}
            {active && (
              <Button variant="outline" size="sm" onClick={() => downloadBook(active)}>
                <Download />
                Export Book (.json)
              </Button>
            )}
            <Button
              variant={showHistory ? "secondary" : "outline"}
              size="sm"
              onClick={() => setShowHistory((v) => !v)}
            >
              <History />
              History
            </Button>
            {!active && (
              <Button size="sm" onClick={() => void generateBook()} disabled={generatingBook}>
                {generatingBook ? <Loader2 className="animate-spin" /> : <Wand2 />}
                Generate Brand Book
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* ── Empty state when no brand book exists ────────────────────────── */}
      {!active && (
        <Card className="glass overflow-hidden">
          <div className="relative p-8">
            <div className="pointer-events-none absolute inset-y-0 right-0 w-1/3 bg-gradient-to-l from-primary/10 via-secondary/5 to-transparent" />
            <div className="relative flex max-w-2xl flex-col gap-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-primary" />
                <span className="text-sm font-semibold">No brand rulebook yet</span>
              </div>
              <p className="text-sm text-muted-foreground">
                Generate a Brand Book and it becomes your identity core: name the business (or a
                product/service) below, then generate a full brand book with logo concepts, a hex
                color palette, typography, tone-of-voice guardrails and visual direction. Approve
                one and every future image, video and post is generated on-brand.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void generateBook()} disabled={generatingBook}>
                  {generatingBook ? (
                    <>
                      <Loader2 className="animate-spin" />
                      Designing brand book…
                    </>
                  ) : (
                    <>
                      <Wand2 />
                      Generate Brand Book
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* ── Brand Book Showcase ──────────────────────────────────────────── */}
      {active && (
        <div className="flex flex-col gap-6">
          {/* Approval banner for a pending draft */}
          {active.status === "DRAFT" && (
            <Card className="glass">
              <div className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <BadgeCheck className="h-4 w-4 text-emerald-400" />
                    <span className="text-sm font-semibold">Review &amp; approve this brand book</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Approving makes it the single identity every future generated image, video and
                    post follows — any prior book is kept as history.
                  </p>
                </div>
                <Button onClick={() => void approveBook(active.id)} disabled={approvingBook}>
                  {approvingBook ? (
                    <>
                      <Loader2 className="animate-spin" />
                      Approving…
                    </>
                  ) : (
                    <>
                      <Check />
                      Approve this Brand Book
                    </>
                  )}
                </Button>
              </div>
            </Card>
          )}

          {/* Spotlight — business core */}
          <Card className="glass overflow-hidden">
            <div className="relative p-6">
              <div className="pointer-events-none absolute inset-y-0 right-0 w-1/3 bg-gradient-to-l from-primary/10 via-secondary/5 to-transparent" />
              <div className="relative grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="flex flex-col gap-4 lg:col-span-8">
                  <div className="flex flex-wrap items-center gap-2">
                    <MicroChip tone="primary">Origin Story</MicroChip>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      ID: {active.id.slice(0, 12)}
                    </span>
                  </div>
                  <h2 className="text-2xl font-semibold tracking-tight text-foreground">
                    {brandName}
                  </h2>
                  {(str(active.messaging) || str(active.visualDirection)) && (
                    <p className="max-w-2xl text-lg font-medium italic leading-relaxed text-primary">
                      &ldquo;{str(active.messaging) || str(active.visualDirection)}&rdquo;
                    </p>
                  )}
                  {str(active.visualDirection) && str(active.messaging) && (
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {str(active.visualDirection)}
                    </p>
                  )}
                  <div className="mt-1 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <FactCard
                      icon={<Quote />}
                      label="Voice"
                      value={str(active.voice) || "—"}
                      detail={str(active.tone) || "Tone not specified yet."}
                    />
                    <FactCard
                      icon={<Shapes />}
                      label="Visual System"
                      value={str(active.iconStyle) || str(active.graphicStyle) || "—"}
                      detail={str(active.graphicStyle) || "Graphic style not specified yet."}
                    />
                    <FactCard
                      icon={<ShieldCheck />}
                      label="AI Guardrails"
                      value={strList(active.donts).length ? `${strList(active.donts).length} forbidden terms` : "None yet"}
                      detail={
                        strList(active.donts).slice(0, 2).join(" · ") || "Add guardrails to the book."
                      }
                    />
                  </div>
                </div>

                {/* Health panel */}
                <div className="flex flex-col gap-4 rounded-xl border border-border bg-white/[0.03] p-5 lg:col-span-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-foreground">Brand System Health</span>
                    <Badge variant={health >= 80 ? "success" : "warning"}>
                      {health >= 80 ? "Synced" : "Warming"}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-4">
                    <Ring value={health} label="Brand" />
                    <div className="flex flex-col gap-1">
                      <span className="text-sm font-medium text-foreground">
                        {list(active.colorPalette).length} palette tokens
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {list(active.logoConcepts).length} logo concepts ·{" "}
                        {str(active.typography?.headingFont) || "font"} pairing
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between border-t border-border/60 pt-3 font-mono text-[10px] text-muted-foreground">
                    <span>Last audit: {lastAudit}</span>
                    <button
                      className="font-bold text-primary hover:underline"
                      onClick={() => setShowHistory(true)}
                    >
                      Full Diagnostic
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </Card>

          {/* 1. Logo Suite */}
          {list(active.logoConcepts).length > 0 && (
            <div className="flex flex-col gap-4">
              <SectionHeader
                number="1"
                title="Logo Suite & Concept Directions"
                description="Approved mark directions, lockups and usage zones from the brand book."
                right={
                  <MicroChip tone="default">
                    {list(active.logoConcepts).length} Concepts
                  </MicroChip>
                }
              />
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
                {list(active.logoConcepts).map((concept, i) => (
                  <LogoConceptCard key={`${concept.name}-${i}`} concept={concept} index={i} />
                ))}
                {/* Clear-space rule tile */}
                <Card className="glass flex flex-col justify-between gap-4 p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">Clear-Space Grid</span>
                    <MicroChip tone="accent">1X = 'G' Height</MicroChip>
                  </div>
                  <div className="flex h-28 items-center justify-center overflow-hidden rounded-lg border border-dashed border-primary/40 bg-white/[0.02]">
                    <div className="relative rounded border border-dashed border-primary/50 bg-white/[0.04] px-4 py-3">
                      <span className="absolute -top-2.5 left-1 font-mono text-[9px] text-primary">1X</span>
                      <span className="absolute -bottom-2.5 right-1 font-mono text-[9px] text-primary">1X</span>
                      <span className="text-sm font-bold tracking-tight text-foreground">
                        {brandName}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1 font-mono text-[10px] text-muted-foreground">
                    <div className="flex justify-between">
                      <span>Exclusion Zone</span>
                      <span className="text-foreground">Zero elements inside 1X perimeter</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Distortion</span>
                      <span className="font-bold text-rose-400">Never skew, stretch or rotate</span>
                    </div>
                  </div>
                </Card>
              </div>
            </div>
          )}

          {/* 2. Color Palette Tokens */}
          {list(active.colorPalette).length > 0 && (
            <div className="flex flex-col gap-4">
              <SectionHeader
                number="2"
                title="Color Palette Tokens"
                description="Real hex values with roles, rationale and accessibility-safe pairings. Click any code card to copy."
                right={
                  <MicroChip tone="success">
                    {list(active.colorPalette).length} Tokens
                  </MicroChip>
                }
              />
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {list(active.colorPalette).map((swatch) => (
                  <SwatchCard
                    key={`${swatch.role}-${swatch.hex}`}
                    swatch={swatch}
                    copied={copiedHex === swatch.hex}
                    onCopied={() => setCopiedHex(swatch.hex)}
                  />
                ))}
              </div>
            </div>
          )}

          {/* 3. Typography Scale */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {active.typography && (
              <Card className="glass p-6 lg:col-span-8">
                <div className="flex flex-col gap-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold tracking-tight">3. Typography Pairing</h3>
                      <p className="text-xs text-muted-foreground">
                        {str(active.typography.headingFont)} for headlines ·{" "}
                        {str(active.typography.bodyFont)} for body.
                      </p>
                    </div>
                    <MicroChip tone="primary">Webfont Deployed</MicroChip>
                  </div>
                  <div className="flex flex-col gap-3">
                    <div className="rounded-lg border border-border bg-white/[0.03] p-4">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Headline — {str(active.typography.headingFont)}
                      </span>
                      <p className="mt-1 text-2xl font-bold tracking-tight text-foreground">
                        {brandName}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border bg-white/[0.03] p-4">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Body — {str(active.typography.bodyFont)}
                      </span>
                      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                        {str(active.typography.usage) ||
                          str(active.messaging) ||
                          str(active.visualDirection) ||
                          "Body copy set in the approved pairing."}
                      </p>
                    </div>
                  </div>
                  {str(active.typography.headingRationale) && (
                    <p className="rounded-lg bg-primary/5 p-3 text-xs text-muted-foreground">
                      <span className="font-bold text-foreground">Why this pairing:</span>{" "}
                      {active.typography.headingRationale}
                    </p>
                  )}
                </div>
              </Card>
            )}

            {/* Mono brand-specimen panel */}
            <Card className="glass flex flex-col justify-between gap-4 p-6 lg:col-span-4">
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold">Brand Metadata Specimen</h4>
                  <Badge variant={active.status === "APPROVED" ? "success" : "warning"}>
                    {active.status}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  Machine-readable brand tokens used across generation pipelines.
                </p>
              </div>
              <div className="flex flex-col gap-2 rounded-xl border border-border bg-white/[0.03] p-4">
                <MonoRow k="BRAND" v={brandName} accent />
                <MonoRow k="BOOK_ID" v={`#${active.id.slice(0, 8)}`} />
                <MonoRow
                  k="PALETTE"
                  v={list(active.colorPalette).length ? `${list(active.colorPalette).length} tokens` : "—"}
                />
                <MonoRow
                  k="HEADING"
                  v={active.typography?.headingFont || "—"}
                  accent
                />
                <MonoRow k="BODY" v={active.typography?.bodyFont || "—"} />
                <MonoRow
                  k="VOICE"
                  v={str(active.voice).slice(0, 28) || "—"}
                />
                <MonoRow
                  k="STATUS"
                  v={active.status}
                  accent={active.status === "APPROVED"}
                />
              </div>
              <div className="flex items-start gap-2 rounded-lg bg-white/[0.03] p-3">
                <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <p className="text-xs text-muted-foreground">
                  Tokens sync automatically to every content, video and ad generation that reads
                  this brand book.
                </p>
              </div>
            </Card>
          </div>

          {/* 4. Tone of Voice & Copy Guardrails */}
          {(str(active.voice) || str(active.tone) || strList(active.dos).length || strList(active.donts).length) && (
            <div className="flex flex-col gap-4">
              <SectionHeader
                number="4"
                title="Tone of Voice & Copy Guardrails"
                description="Voice and tone enforced by the AI copy engine, with approved expressions and strictly filtered terms."
                right={
                  <MicroChip tone="primary">
                    {strList(active.donts).length} Terms Banned
                  </MicroChip>
                }
              />
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                {/* Approved samples */}
                <Card className="glass p-5">
                  <div className="flex items-center gap-2 text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    <span className="text-sm font-semibold">Approved Brand Voice</span>
                  </div>
                  <div className="mt-1 flex flex-col gap-1">
                    <p className="text-sm text-foreground">{str(active.voice) || "Voice to be shaped by messaging."}</p>
                    {str(active.tone) && (
                      <p className="text-xs italic text-muted-foreground">{str(active.tone)}</p>
                    )}
                  </div>
                  <div className="mt-4 flex flex-col gap-2">
                    {strList(active.dos).map((doItem, i) => (
                      <div
                        key={`${doItem}-${i}`}
                        className="flex items-start gap-2 rounded-lg border border-border bg-white/[0.03] p-3"
                      >
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                        <p className="text-xs leading-relaxed text-muted-foreground">{doItem}</p>
                      </div>
                    ))}
                    {!strList(active.dos).length && (
                      <p className="text-xs text-muted-foreground">No approved expressions set yet.</p>
                    )}
                  </div>
                </Card>

                {/* Forbidden terms */}
                <Card className="glass border-rose-500/20 p-5">
                  <div className="flex items-center gap-2 text-rose-400">
                    <Ban className="h-4 w-4" />
                    <span className="text-sm font-semibold">Strictly Forbidden Terms</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Filtered automatically from generated copy, captions and ads.
                  </p>
                  <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {strList(active.donts).map((term, i) => (
                      <div
                        key={`${term}-${i}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-white/[0.03] p-3"
                      >
                        <span className="line-through decoration-rose-400/70 text-xs text-muted-foreground">
                          {term}
                        </span>
                        <MicroChip tone="danger">Banned</MicroChip>
                      </div>
                    ))}
                    {!strList(active.donts).length && (
                      <p className="text-xs text-muted-foreground">No forbidden terms set yet.</p>
                    )}
                  </div>
                </Card>
              </div>
            </div>
          )}

          {/* 5. Visual Direction Guidelines */}
          <div className="flex flex-col gap-4">
            <SectionHeader
              number="5"
              title="Visual Direction & Generation Rules"
              description="Photography, iconography and graphic rules injected into every generated image and video."
              right={
                <MicroChip tone="accent">{str(active.photographyStyle) ? "Style-Locked" : "TBD"}</MicroChip>
              }
            />
            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              <Card className="glass p-5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Camera className="h-4 w-4" />
                </div>
                <h5 className="mt-3 text-sm font-semibold">Photography</h5>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {str(active.photographyStyle) || "Not specified yet."}
                </p>
              </Card>
              <Card className="glass p-5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-secondary/20 text-secondary">
                  <Brush className="h-4 w-4" />
                </div>
                <h5 className="mt-3 text-sm font-semibold">Iconography</h5>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {str(active.iconStyle) || "Not specified yet."} {str(active.layouts)}
                </p>
              </Card>
              <Card className="glass p-5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Shapes className="h-4 w-4" />
                </div>
                <h5 className="mt-3 text-sm font-semibold">Graphic System</h5>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {str(active.graphicStyle) || "Not specified yet."} {str(active.imagery)}
                </p>
              </Card>
            </div>

            {/* Prompt pack prefix */}
            {promptPack && (
              <div className="rounded-xl border border-border bg-[#0b0b14] p-5 font-mono text-xs text-emerald-300/90">
                <div className="mb-3 flex items-center justify-between text-[10px] uppercase tracking-wider text-muted-foreground">
                  <span>Brand Visual Prompt Pack — Injected Prefix</span>
                  <button
                    type="button"
                    className="flex items-center gap-1 rounded-md bg-white/[0.08] px-2 py-1 font-sans text-[11px] font-semibold text-emerald-300/90 transition-colors hover:bg-white/[0.14]"
                    onClick={() => {
                      void copyText(promptPack).then((ok) => {
                        if (ok) setCopiedPrompt(true);
                      });
                    }}
                  >
                    {copiedPrompt ? <Check /> : <Copy />}
                    {copiedPrompt ? "Copied!" : "Copy"}
                  </button>
                </div>
                <p className="break-words leading-relaxed">{promptPack}</p>
              </div>
            )}
          </div>

          {/* 6. Asset Library */}
          <div className="flex flex-col gap-4">
            <SectionHeader
              number="6"
              title="Asset Library & Production Files"
              description="Ready-to-use packages generated from the active brand book."
              right={
                <MicroChip tone="default">
                  Vault {books.filter((b) => b.status !== "SUPERSEDED").length} Active
                </MicroChip>
              }
            />
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              <Card className="glass flex flex-col justify-between gap-4 p-5">
                <div className="flex items-start justify-between">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <FileJson className="h-5 w-5" />
                  </div>
                  <MicroChip>JSON</MicroChip>
                </div>
                <div className="flex flex-col gap-1">
                  <h5 className="text-sm font-semibold">Brand Book Export</h5>
                  <p className="text-xs text-muted-foreground">
                    Full structured book — palette, fonts, guardrails and directions.
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => downloadBook(active)}>
                  <Download />
                  Download JSON
                </Button>
              </Card>

              <Card className="glass flex flex-col justify-between gap-4 p-5">
                <div className="flex items-start justify-between">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-secondary/20 text-secondary">
                    <Printer className="h-5 w-5" />
                  </div>
                  <MicroChip>WEB</MicroChip>
                </div>
                <div className="flex flex-col gap-1">
                  <h5 className="text-sm font-semibold">Brand Guidelines Report</h5>
                  <p className="text-xs text-muted-foreground">
                    Print-ready brand book datasheet of this page.
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => window.print()}>
                  <Printer />
                  Print Report
                </Button>
              </Card>

              <Card className="glass flex flex-col justify-between gap-4 p-5">
                <div className="flex items-start justify-between">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Copy className="h-5 w-5" />
                  </div>
                  <MicroChip>TEXT</MicroChip>
                </div>
                <div className="flex flex-col gap-1">
                  <h5 className="text-sm font-semibold">Generation Prompt Pack</h5>
                  <p className="text-xs text-muted-foreground">
                    Style-locked prompt prefix for image &amp; video generators.
                  </p>
                </div>
                <CopyButton
                  text={promptPack}
                  label="Copy Pack"
                  copied={copiedPrompt}
                  onCopied={() => setCopiedPrompt(true)}
                  variant="outline"
                />
              </Card>

              <Card className="glass flex flex-col justify-between gap-4 p-5">
                <div className="flex items-start justify-between">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-secondary/20 text-secondary">
                    <FileJson className="h-5 w-5" />
                  </div>
                  <MicroChip>JSON</MicroChip>
                </div>
                <div className="flex flex-col gap-1">
                  <h5 className="text-sm font-semibold">Name Ideas Log</h5>
                  <p className="text-xs text-muted-foreground">
                    Saved naming history with domains and handles.
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => downloadNames(ideas)}
                  disabled={!ideas.length}
                >
                  <Download />
                  Download Log
                </Button>
              </Card>
            </div>
          </div>
        </div>
      )}

      {/* ── Brand name generator ─────────────────────────────────────────── */}
      <Card className="glass overflow-hidden">
        <div className="flex flex-col gap-4 p-6">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <h3 className="text-base font-semibold tracking-tight">Brand Name Generator</h3>
            </div>
            <p className="text-xs text-muted-foreground">
              Name the business, or a new product / service. Domains and handles are suggestions
              only — nothing is ever registered automatically.
            </p>
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-2">
              <Label>What needs a name?</Label>
              <div className="flex flex-wrap gap-2">
                {TARGETS.map((t) => (
                  <Button
                    key={t.value}
                    variant={target === t.value ? "secondary" : "outline"}
                    size="sm"
                    onClick={() => setTarget(t.value)}
                    disabled={generatingNames}
                  >
                    {t.label}
                  </Button>
                ))}
              </div>
            </div>
            {target !== "business" && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="naming-description">
                  Describe the {target} being named (required)
                </Label>
                <Input
                  id="naming-description"
                  type="text"
                  placeholder={
                    target === "product"
                      ? "e.g. a slim titanium pocket knife for EDC collectors"
                      : "e.g. a 24h leather monogramming service for gift buyers"
                  }
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={generatingNames}
                />
              </div>
            )}
            <Button
              onClick={() => void generateNames()}
              disabled={generatingNames || (target !== "business" && !description.trim())}
              className="self-start"
            >
              {generatingNames ? (
                <>
                  <Loader2 className="animate-spin" />
                  Generating names…
                </>
              ) : (
                <>
                  <Wand2 />
                  Generate name ideas
                </>
              )}
            </Button>
          </div>
        </div>
      </Card>

      {/* Draft name ideas for review */}
      {draftIdeas.length > 0 && (
        <div className="flex flex-col gap-4">
          <SectionHeader
            number="+"
            title="Name Ideas — Review"
            description="Draft suggestions awaiting your approval."
            right={
              <MicroChip tone="warn">{draftIdeas.length} Drafts</MicroChip>
            }
          />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
            {draftIdeas.map((idea) => (
              <Card key={idea.id} className="glass flex flex-col gap-3 p-5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-base font-semibold text-foreground">{idea.name}</span>
                  <MicroChip tone="default">{idea.target}</MicroChip>
                </div>
                {str(idea.meaning) && (
                  <p className="text-xs text-muted-foreground">{idea.meaning}</p>
                )}
                {str(idea.positioning) && (
                  <p className="text-xs italic text-foreground">&ldquo;{idea.positioning}&rdquo;</p>
                )}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {strList(idea.domainSuggestions).length > 0 && (
                    <div className="flex flex-col gap-1">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Domain ideas
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {strList(idea.domainSuggestions).map((domain) => (
                          <span
                            key={domain}
                            className="rounded-full border border-border bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-foreground"
                          >
                            {domain}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {strList(idea.socialHandleSuggestions).length > 0 && (
                    <div className="flex flex-col gap-1">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Handle ideas
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {strList(idea.socialHandleSuggestions).map((handle) => (
                          <span
                            key={handle}
                            className="rounded-full border border-border bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-foreground"
                          >
                            @{handle}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                <Button
                  size="sm"
                  className="self-start"
                  onClick={() => void approveName(idea.id)}
                  disabled={approvingName}
                >
                  {approvingName ? <Loader2 className="animate-spin" /> : <BadgeCheck />}
                  Approve this name
                </Button>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* ── Brand book generator ─────────────────────────────────────────── */}
      {!active && (
        <Card className="glass overflow-hidden">
          <div className="flex flex-col gap-4 p-6">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-primary" />
                <h3 className="text-base font-semibold tracking-tight">Brand Identity / Brand Book</h3>
              </div>
              <p className="text-xs text-muted-foreground">
                Generates logo concepts, a color palette with real hex values, typography, visual
                &amp; photography style, and full guidelines (voice, tone, do/don&apos;t, imagery,
                layouts, messaging). Approve a book to make it the identity every future generated
                image/video/post follows.
              </p>
            </div>
            <Button onClick={() => void generateBook()} disabled={generatingBook} className="self-start">
              {generatingBook ? (
                <>
                  <Loader2 className="animate-spin" />
                  Designing brand book…
                </>
              ) : (
                <>
                  <Sparkles />
                  Generate brand book
                </>
              )}
            </Button>
          </div>
        </Card>
      )}

      {generatingBook && (
        <Card className="glass">
          <div className="flex items-center gap-3 p-6">
            <Sparkles className="h-5 w-5 animate-pulse text-primary" />
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">The Brand Designer is working…</p>
              <p className="text-xs text-muted-foreground">
                Logo concepts, palette, typography and guidelines from your business facts and
                approved positioning.
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* ── History ──────────────────────────────────────────────────────── */}
      {showHistory && (history.length > 0 || ideaHistory.length > 0) && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {ideaHistory.length > 0 && (
            <Card className="glass">
              <div className="flex flex-col gap-3 p-6">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-primary" />
                  <h4 className="text-base font-semibold tracking-tight">Name Ideas History</h4>
                </div>
                {ideaHistory.map((idea) => (
                  <div
                    key={idea.id}
                    className="flex items-center justify-between gap-4 rounded-lg border border-border bg-white/[0.03] p-3"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate text-sm text-foreground">
                        {idea.name} <span className="text-xs text-muted-foreground">({idea.target})</span>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {idea.approvedAt
                          ? `Approved ${new Date(idea.approvedAt).toLocaleString()}`
                          : new Date(idea.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <Badge variant={statusVariant(idea.status)}>{idea.status}</Badge>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {history.length > 0 && (
            <Card className="glass">
              <div className="flex flex-col gap-3 p-6">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-primary" />
                  <h4 className="text-base font-semibold tracking-tight">Brand Book History</h4>
                </div>
                {history.map((book) => (
                  <div
                    key={book.id}
                    className="flex items-center justify-between gap-4 rounded-lg border border-border bg-white/[0.03] p-3"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate text-sm text-foreground">
                        {str(book.visualDirection).slice(0, 90) || "Brand book"}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {book.approvedAt
                          ? `Approved ${new Date(book.approvedAt).toLocaleString()}`
                          : `Created ${new Date(book.createdAt).toLocaleString()}`}
                      </span>
                    </div>
                    <Badge variant={statusVariant(book.status)}>{book.status}</Badge>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ── Bottom AI assistant action strip ────────────────────────────── */}
      {active && active.status === "APPROVED" && active.approvedAt && (
        <div className="glass flex flex-col items-center justify-between gap-4 rounded-xl p-5 sm:flex-row">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div className="flex flex-col">
              <span className="text-sm font-semibold">
                Brand book approved {new Date(active.approvedAt).toLocaleString()}
              </span>
              <span className="text-xs text-muted-foreground">
                Every future generated image, video and post follows this identity.
              </span>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowHistory((v) => !v)}>
              <History className="h-4 w-4" />
              {showHistory ? "Close History" : "Open History"}
            </Button>
            <Button size="sm" onClick={() => void generateBook()} disabled={generatingBook}>
              {generatingBook ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Revise / New Book
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}