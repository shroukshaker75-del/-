"use client";


import "react";

import { Check, Copy } from "lucide-react";

import "@/components/ui/badge";

import { Button } from "@/components/ui/button";

import { Card } from "@/components/ui/card";

import "@/components/ErrorNotice";

import "@/components/ui/input";

import "@/components/ui/label";

import "@/shared/errors/guidance";

import "@/features/workspace/hooks/selection";

import "@/features/workspace/hooks/use-accounts";


// ─── Types (mirroring package/domain/src/branding/types.ts shapes) ──────────

export interface LogoConcept {
  name: string;
  symbol: string;
  wordmark: string;
  construction: string;
  usage: string;
}


export interface ColorSwatch {
  role: string;
  name: string;
  hex: string;
  rationale: string;
}


export interface BookTypography {
  headingFont?: string;
  bodyFont?: string;
  headingRationale?: string;
  availability?: string;
  usage?: string;
}


export interface BookRow {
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


export interface NameIdeaRow {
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


export const TARGETS = [
  { value: "business", label: "Business" },
  { value: "product", label: "Product" },
  { value: "service", label: "Service" },
] as const;


// ─── Pure helpers ────────────────────────────────────────────────────────────

export function str(value: string | null | undefined): string {
  return value?.trim() ?? "";
}


export function strList(value: string[] | null | undefined): string[] {
  return Array.isArray(value) && value.length > 0 ? value.slice() : [];
}


export function list<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) && value.length > 0 ? value.slice() : [];
}


export function initials(value: string): string {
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


export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex.trim());
  if (!m) return [0, 0, 0];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}


export function hexToHsl(hex: string): [number, number, number] {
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


export function readableTextOn(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? "#0b1c30" : "#ffffff";
}


export function statusVariant(
  status: BookRow["status"],
): "success" | "warning" | "outline" {
  if (status === "APPROVED") return "success";
  if (status === "DRAFT") return "warning";
  return "outline";
}


export function statusLabel(status: BookRow["status"]): string {
  if (status === "APPROVED") return "Brand Book Active";
  if (status === "DRAFT") return "Draft — Awaiting Review";
  return "Superseded";
}


export function computeHealth(book: BookRow): number {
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


export function buildPromptPack(book: BookRow, brandName: string): string {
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


export function downloadBook(book: BookRow) {
  const blob = new Blob([JSON.stringify(book, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `brand-book-${book.id.slice(0, 8)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}


export function downloadNames(ideas: NameIdeaRow[]) {
  const blob = new Blob([JSON.stringify(ideas, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "name-ideas.json";
  a.click();
  URL.revokeObjectURL(url);
}


export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}


// ─── Small presentational pieces ─────────────────────────────────────────────

export function MicroChip({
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


export function SectionHeader({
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


export function CopyButton({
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


export function Ring({ value, label }: { value: number; label: string }) {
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


export function FactCard({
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


export function MonoRow({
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

export function LogoConceptCard({ concept, index }: { concept: LogoConcept; index: number }) {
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

export function SwatchCard({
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
