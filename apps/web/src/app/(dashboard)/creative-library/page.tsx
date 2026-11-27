"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import {
  BadgeCheck,
  Clapperboard,
  Download,
  Film,
  Image as ImageIcon,
  Layers,
  Library,
  Loader2,
  Search,
  Tags,
  Upload,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { getOrgId } from "@/lib/org-client";

// ─── Creative Library (Create section) ───────────────────────────────────────
// Real data only: GET /api/creative-library returns the org's MediaAsset rows
// (IMAGE + VIDEO) plus aggregate stats from the same query. No mocked counts,
// sizes, providers, or tags. Layout only: sidebar + top bar untouched.

interface LibraryAsset {
  id: string;
  kind: "IMAGE" | "VIDEO" | string;
  type: string;
  status: string;
  prompt: string;
  url: string | null;
  error: string | null;
  meta: Record<string, unknown> | null;
  createdAt: string;
}

interface LibraryStats {
  total: number;
  videos: number;
  images: number;
  reelsReady: number;
  completed: number;
  pending: number;
}

type Category = "all" | "video" | "image" | "reels" | "vectors";
type Orientation = "all" | "vertical" | "video" | "image";

function isVector(asset: LibraryAsset): boolean {
  return asset.type.startsWith("VECTOR");
}

function assetTags(asset: LibraryAsset): string[] {
  const meta = asset.meta ?? {};
  return Array.isArray(meta["tags"])
    ? (meta["tags"] as unknown[]).filter((t): t is string => typeof t === "string")
    : [];
}

function isVertical(asset: LibraryAsset): boolean {
  if (asset.type === "INSTAGRAM_REEL") return true;
  const meta = asset.meta ?? {};
  return (
    meta["vertical"] === true ||
    meta["vertical"] === "9:16" ||
    (typeof meta["aspectRatio"] === "string" && meta["aspectRatio"].includes("9:16"))
  );
}

function assetLabel(asset: LibraryAsset): string {
  const short = asset.prompt.split(".")[0]?.trim() || asset.type;
  return short.length > 60 ? `${short.slice(0, 60)}…` : short;
}

export default function CreativeLibraryPage() {
  const [assets, setAssets] = useState<LibraryAsset[]>([]);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<Category>("all");
  const [orientation, setOrientation] = useState<Orientation>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [taggingId, setTaggingId] = useState<string | null>(null);
  const [batchTagging, setBatchTagging] = useState(false);
  const [tagNotice, setTagNotice] = useState<string | null>(null);
  const vectorInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/creative-library", {
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        const body = (await res.json()) as { assets?: LibraryAsset[]; stats?: LibraryStats };
        setAssets(body.assets ?? []);
        setStats(body.stats ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (category === "video" && (a.kind !== "VIDEO" || isVector(a))) return false;
      if (category === "image" && (a.kind !== "IMAGE" || isVector(a))) return false;
      if (category === "vectors" && !isVector(a)) return false;
      if (category === "reels" && !(a.kind === "VIDEO" && isVertical(a) && a.status === "COMPLETED")) return false;
      if (orientation === "vertical" && !isVertical(a)) return false;
      if (orientation === "video" && (a.kind !== "VIDEO" || isVertical(a))) return false;
      if (orientation === "image" && a.kind !== "IMAGE") return false;
      if (q && !`${a.prompt} ${a.type} ${a.kind} ${assetTags(a).join(" ")}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [assets, search, category, orientation]);

  const onVectorChosen = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/creative-library/upload", {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
        body: form,
      });
      const body = (await res.json()) as { error?: string; assetId?: string };
      if (!res.ok) {
        setUploadError(body.error ?? "Vector upload failed.");
        return;
      }
      await load();
      if (body.assetId) {
        setSelectedId(body.assetId);
        setCategory("vectors");
      }
    } catch {
      setUploadError("Could not reach the upload endpoint.");
    } finally {
      setUploading(false);
      if (vectorInputRef.current) vectorInputRef.current.value = "";
    }
  };

  const autoTagOne = async (id: string) => {
    setTaggingId(id);
    setTagNotice(null);
    try {
      const res = await fetch(`/api/creative-library/${id}/tag`, {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
      });
      const body = (await res.json()) as { tags?: string[]; fallback?: boolean; error?: string };
      if (!res.ok) {
        setTagNotice(body.error ?? "Auto-tag failed.");
        return;
      }
      setTagNotice(
        body.fallback
          ? "Gemini is not configured — applied keyword tags. Set GEMINI_API_KEY for AI tags."
          : `Tagged: ${(body.tags ?? []).map((t) => `#${t}`).join(" ")}`,
      );
      await load();
    } finally {
      setTaggingId(null);
    }
  };

  const batchTag = async () => {
    const ids = filtered.filter((a) => assetTags(a).length === 0).map((a) => a.id);
    const target = (ids.length > 0 ? ids : filtered.map((a) => a.id)).slice(0, 20);
    if (target.length === 0) return;
    setBatchTagging(true);
    setTagNotice(null);
    try {
      const res = await fetch("/api/creative-library/tag-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-organization-id": getOrgId() },
        body: JSON.stringify({ ids: target }),
      });
      const body = (await res.json()) as { tagged?: number; total?: number; error?: string };
      if (!res.ok) {
        setTagNotice(body.error ?? "Batch tagging failed.");
        return;
      }
      setTagNotice(`Batch tagged ${body.tagged}/${body.total} assets.`);
      await load();
    } finally {
      setBatchTagging(false);
    }
  };

  const selected = assets.find((a) => a.id === selectedId) ?? filtered[0] ?? null;

  const counts = useMemo(
    () => ({
      all: assets.length,
      video: assets.filter((a) => a.kind === "VIDEO").length,
      image: assets.filter((a) => a.kind === "IMAGE").length,
      reels: assets.filter((a) => a.kind === "VIDEO" && isVertical(a) && a.status === "COMPLETED").length,
    }),
    [assets],
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Creative Library"
        description="Central repository of your generated images, videos, and reels-ready cuts — searchable, filterable, and one click from Content Factory, Ads, or the Calendar." data-tour="creative-library-creative-library"
      />

      {/* Action cluster */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
          <Library className="h-3.5 w-3.5" /> Multi-format asset management
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-500">
          <BadgeCheck className="h-3.5 w-3.5" /> Real data — no mock assets
        </span>
        <span className="flex-1" />
        <input
          ref={vectorInputRef}
          type="file"
          accept=".svg,.eps,image/svg+xml,application/postscript"
          className="hidden"
          aria-label="Upload vector"
          onChange={(e) => void onVectorChosen(e)}
        />
        <Button variant="outline" size="sm" onClick={() => void batchTag()} disabled={batchTagging || filtered.length === 0}>
          {batchTagging ? <Loader2 className="animate-spin" /> : <Tags />} Batch AI Tag
        </Button>
        <Button variant="outline" size="sm" onClick={() => vectorInputRef.current?.click()} disabled={uploading}>
          {uploading ? <Loader2 className="animate-spin" /> : <Upload />} Upload Vector (.svg/.eps)
        </Button>
        {selected?.url ? (
          <a
            href={selected.url}
            download
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-white/[0.04]"
          >
            <Download className="h-4 w-4" /> Export Selected
          </a>
        ) : (
          <Button variant="outline" size="sm" disabled title="Select an asset with a file to export">
            <Download /> Export Selected
          </Button>
        )}
        <Link
          href="/media/image"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-semibold text-primary-foreground shadow-sm hover:brightness-110"
        >
          <Upload className="h-4 w-4" /> Upload New Assets
        </Link>
      </div>
      {(uploadError || tagNotice) && (
        <p className={`text-xs ${uploadError ? "text-rose-400" : "text-muted-foreground"}`}>
          {uploadError ?? tagNotice}
        </p>
      )}

      {/* Telemetry bar — real stats */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card data-tour="creative-library-creative-library-page">
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Total Stored Assets</span>
            <span className="text-2xl font-bold">{stats?.total ?? (loading ? "…" : 0)} <span className="text-sm font-normal text-muted-foreground">files</span></span>
            <span className="text-[11px] text-muted-foreground">{stats?.completed ?? 0} completed · {stats?.pending ?? 0} pending</span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Brand Video &amp; B-Roll</span>
            <span className="text-2xl font-bold">{stats?.videos ?? 0} <span className="text-sm font-normal text-muted-foreground">clips</span></span>
            <span className="text-[11px] text-primary">{stats?.reelsReady ?? 0} reels ready (9:16)</span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Generated Images</span>
            <span className="text-2xl font-bold">{stats?.images ?? 0} <span className="text-sm font-normal text-muted-foreground">images</span></span>
            <span className="text-[11px] text-muted-foreground">Via Image Studio + AI shorts</span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Pipeline Health</span>
            <span className="text-2xl font-bold">{stats ? Math.round((stats.completed / Math.max(stats.total, 1)) * 100) : 0}<span className="text-sm font-normal text-muted-foreground">% completed</span></span>
            <span className="text-[11px] text-muted-foreground">Failed cuts surface their error inline</span>
          </CardContent>
        </Card>
      </div>

      {/* Search & filter ribbon */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="flex flex-col gap-2 lg:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search prompts, types, formats…"
                aria-label="Search assets"
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Select value={orientation} onChange={(e) => setOrientation(e.target.value as Orientation)} aria-label="Orientation" className="w-56">
                <option value="all">Orientation: All Ratios</option>
                <option value="vertical">9:16 Vertical (Reels / TikTok)</option>
                <option value="image">Images</option>
                <option value="video">16:9 Landscape Video</option>
              </Select>
              <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading} aria-label="Refresh">
                {loading ? <Loader2 className="animate-spin" /> : "Refresh"}
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { key: "all", label: `All Assets (${counts.all})` },
                { key: "video", label: `Video (${counts.video})` },
                { key: "image", label: `Images (${counts.image})` },
                { key: "vectors", label: `Vectors (${assets.filter((a) => isVector(a)).length})` },
                { key: "reels", label: `Reels Ready (${counts.reels})` },
              ] as { key: Category; label: string }[]
            ).map((pill) => (
              <button
                key={pill.key}
                type="button"
                onClick={() => setCategory(pill.key)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  category === pill.key ? "bg-primary text-primary-foreground shadow-sm" : "bg-white/[0.04] text-muted-foreground hover:text-foreground"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Workspace: grid + inspector */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <div className="flex flex-col gap-3 lg:col-span-8">
          <p className="px-1 text-xs text-muted-foreground">
            Displaying {filtered.length} of {assets.length} assets
          </p>
          {loading ? (
            <Card>
              <CardContent className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
                <Loader2 className="animate-spin" /> Loading your library…
              </CardContent>
            </Card>
          ) : filtered.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col gap-2 p-6">
                <p className="text-sm font-medium">No assets match — or the library is empty.</p>
                <p className="text-xs text-muted-foreground">
                  Generate images in <Link href="/media/image" className="text-primary hover:underline">Image Studio</Link>, cut
                  reels in <Link href="/media/video/reels" className="text-primary hover:underline">Video to Reels</Link>, then
                  return here.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {filtered.map((asset) => {
                const active = selected?.id === asset.id;
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => setSelectedId(asset.id)}
                    className={`group relative flex flex-col overflow-hidden rounded-xl border bg-card text-left transition-all hover:shadow-md ${
                      active ? "border-primary/60 ring-2 ring-primary" : "border-border"
                    }`}
                  >
                    <div className="relative aspect-[4/5] w-full overflow-hidden bg-neutral-900">
                      {isVector(asset) && asset.type === "VECTOR_EPS" ? (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
                          <ImageIcon className="h-6 w-6 text-muted-foreground" />
                          <p className="text-[11px] text-muted-foreground">EPS vector — download to preview</p>
                        </div>
                      ) : asset.kind === "IMAGE" && asset.url ? (
                        <img src={asset.url} alt={assetLabel(asset)} className="h-full w-full object-cover" loading="lazy" />
                      ) : asset.kind === "VIDEO" && asset.url && asset.status === "COMPLETED" ? (
                        <video src={asset.url} className="h-full w-full object-cover" preload="metadata" />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
                          {asset.status === "PENDING" ? (
                            <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
                          ) : asset.kind === "VIDEO" ? (
                            <Film className="h-6 w-6 text-muted-foreground" />
                          ) : (
                            <ImageIcon className="h-6 w-6 text-muted-foreground" />
                          )}
                          <p className="text-[11px] text-muted-foreground">{asset.status.toLowerCase()}{asset.error ? ` — ${asset.error}` : ""}</p>
                        </div>
                      )}
                      <div className="absolute left-2.5 top-2.5 flex gap-1.5">
                        <span className="rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur-sm">
                          {isVector(asset) ? "Vector Mark" : asset.kind === "VIDEO" && isVertical(asset) ? "9:16 Reel" : asset.kind === "VIDEO" ? "Video" : "Image"}
                        </span>
                      </div>
                      {asset.kind === "VIDEO" && isVertical(asset) && asset.status === "COMPLETED" && (
                        <div className="absolute bottom-2.5 left-2.5">
                          <span className="rounded-full bg-emerald-500/90 px-2 py-0.5 text-[11px] font-semibold text-white">Reels Pipeline Ready</span>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-1 flex-col gap-1 p-3">
                      <p className="truncate text-sm font-semibold">{assetLabel(asset)}</p>
                      <p className="text-[11px] text-muted-foreground">{asset.type} · {new Date(asset.createdAt).toLocaleDateString()}</p>
                      {assetTags(asset).length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {assetTags(asset).slice(0, 3).map((t) => (
                            <span key={t} className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-muted-foreground">#{t}</span>
                          ))}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Inspector */}
        <div className="flex flex-col gap-3 lg:col-span-4 lg:sticky lg:top-20">
          <Card>
            <CardContent className="flex flex-col gap-3 p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">Selected Asset Inspector</p>
              {!selected ? (
                <p className="text-xs text-muted-foreground">Select an asset to inspect it.</p>
              ) : (
                <>
                  <p className="text-sm font-semibold leading-snug">{assetLabel(selected)}</p>
                  <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-neutral-900">
                    {isVector(selected) && selected.type === "VECTOR_EPS" ? (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
                        EPS vector — preview not supported in browser.
                        {selected.url && <a href={selected.url} download className="text-primary hover:underline">Download EPS</a>}
                      </div>
                    ) : selected.kind === "IMAGE" && selected.url ? (
                      <img src={selected.url} alt={assetLabel(selected)} className="h-full w-full object-cover" />
                    ) : selected.kind === "VIDEO" && selected.url && selected.status === "COMPLETED" ? (
                      <video src={selected.url} controls className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center p-4 text-center text-xs text-muted-foreground">
                        {selected.status.toLowerCase()}{selected.error ? ` — ${selected.error}` : ""}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-xs font-semibold">
                        <Tags className="h-3.5 w-3.5 text-primary" /> Visual Semantic Tags ({assetTags(selected).length})
                      </span>
                      <Button variant="ghost" size="sm" onClick={() => void autoTagOne(selected.id)} disabled={taggingId === selected.id}>
                        {taggingId === selected.id ? <Loader2 className="animate-spin" /> : "Auto-tag"}
                      </Button>
                    </div>
                    {assetTags(selected).length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {assetTags(selected).map((t) => (
                          <span key={t} className="rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] text-muted-foreground">#{t}</span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-muted-foreground">No tags yet — run Auto-tag or Batch AI Tag.</p>
                    )}
                  </div>
                  <div className="flex flex-col gap-2">
                    <Link
                      href="/content-factory"
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:brightness-110"
                    >
                      <Layers className="h-4 w-4" /> Use in Content Factory
                    </Link>
                    <div className="grid grid-cols-2 gap-2">
                      <Link
                        href="/ads"
                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-white/[0.04] text-xs font-medium hover:bg-white/[0.07]"
                      >
                        Send to Ads
                      </Link>
                      <Link
                        href="/content-calendar"
                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-white/[0.04] text-xs font-medium hover:bg-white/[0.07]"
                      >
                        <Clapperboard className="h-3.5 w-3.5" /> Post to Calendar
                      </Link>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5 rounded-xl bg-white/[0.03] p-3 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="uppercase text-muted-foreground">Kind / Type</span>
                      <span className="font-medium">{selected.kind} · {selected.type}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="uppercase text-muted-foreground">Status</span>
                      <span className="font-medium">{selected.status}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="uppercase text-muted-foreground">Created</span>
                      <span className="font-medium">{new Date(selected.createdAt).toLocaleString()}</span>
                    </div>
                    <div className="flex flex-col gap-1 border-t border-border pt-2">
                      <span className="uppercase text-muted-foreground">Generation prompt</span>
                      <p className="break-words leading-relaxed text-muted-foreground">{selected.prompt}</p>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Selection ribbon */}
      {selected && (
        <div className="sticky bottom-4 z-40 w-full">
          <div className="flex flex-col items-center justify-between gap-3 rounded-2xl bg-neutral-900/95 p-3 px-5 text-white shadow-2xl backdrop-blur-xl sm:flex-row">
            <p className="text-xs">
              Selected: <strong>{assetLabel(selected)}</strong> · {selected.kind} · {selected.status.toLowerCase()}
            </p>
            <div className="flex gap-2">
              {selected.url ? (
                <a href={selected.url} download className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-semibold text-white hover:brightness-110">
                  <Download className="h-3.5 w-3.5" /> Download
                </a>
              ) : (
                <span className="inline-flex h-8 items-center rounded-lg bg-white/10 px-3.5 text-xs text-white/60">No file yet</span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
