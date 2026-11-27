"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ImageIcon, Loader2, Sparkles, Upload, XCircle } from "lucide-react";
import { IMAGE_TYPE_LABELS, IMAGE_TYPES } from "@ai-marketing-os/domain/client";
import { PageHeader } from "@/components/PageHeader";
import { ErrorNotice } from "@/components/ErrorNotice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toErrorDescription, type ErrorDescription } from "@/shared/errors/guidance";
import { getOrgId } from "@/features/workspace/hooks/selection";
import { usePersistentState } from "@/shared/hooks/persistent-state";

// ─── Image Studio (Feature 14) ────────────────────────────────────────────────
// Upload a product photo once, then generate product photography from it
// (image-to-image) or social graphics from a brief. Image generation is
// synchronous — no polling, the gallery refreshes after each run.

interface UploadRow {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  createdAt: string;
}

interface MediaAssetRow {
  id: string;
  type: string;
  status: "PENDING" | "COMPLETED" | "FAILED";
  url: string | null;
  sourceImageId: string | null;
  createdAt: string;
  meta?: { provider?: string; model?: string } | null;
}

const PHOTO_TYPES = IMAGE_TYPES.filter((t) => t.startsWith("PHOTO_"));
const GRAPHIC_TYPES = IMAGE_TYPES.filter((t) => t.startsWith("GRAPHIC_"));

type ImageProvider = "gemini" | "pollinations";

interface ProviderOption {
  id: ImageProvider;
  name: string;
  tagline: string;
  detail: string;
  keyHint: string | null;
}

// The two free ways to generate images (Feature 14 · provider picker):
//   1. Gemini  — Google free tier with the Nano Banana image model.
//   2. Pollinations.ai — FLUX.1 Schnell on its free generation API.
const PROVIDER_OPTIONS: ProviderOption[] = [
  {
    id: "gemini",
    name: "Google Gemini",
    tagline: "Nano Banana · free tier",
    detail:
      "Google's free tier renders images with the Nano Banana technology — a generous daily limit (≈50 images/day on some tiers). Uses your uploaded product photo for image-to-image shots.",
    keyHint: "GEMINI_API_KEY",
  },
  {
    id: "pollinations",
    name: "Pollinations.ai",
    tagline: "FLUX.1 Schnell · API key",
    detail:
      "A free text-to-image API using your Pollinations key, defaulting to the FLUX.1 Schnell model from Black Forest Labs. Can also edit your uploaded product photo (image-to-image) for fast reference shots.",
    keyHint: "POLLINATIONS_API_KEY",
  },
];

function typeLabel(type: string): string {
  return IMAGE_TYPE_LABELS[type as keyof typeof IMAGE_TYPE_LABELS] ?? type;
}

export default function ImageStudioPage() {
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [assets, setAssets] = useState<MediaAssetRow[]>([]);
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  // Draft inputs persist so a refresh never wipes the brief. Gallery rows
  // persist server-side and reload via loadAll.
  const [provider, setProvider] = usePersistentState<ImageProvider>(
    "image-studio:provider",
    "gemini",
  );
  const [sourceImageId, setSourceImageId] = usePersistentState(
    "image-studio:sourceImageId",
    "",
  );
  const [photoType, setPhotoType] = usePersistentState(
    "image-studio:photoType",
    PHOTO_TYPES[0],
  );
  const [graphicType, setGraphicType] = usePersistentState(
    "image-studio:graphicType",
    GRAPHIC_TYPES[0],
  );
  const [brief, setBrief] = usePersistentState("image-studio:brief", "");
  const [productName, setProductName] = usePersistentState(
    "image-studio:productName",
    "",
  );
  const [creativeDirection, setCreativeDirection] = usePersistentState(
    "image-studio:creativeDirection",
    "",
  );
  const [error, setError] = useState<ErrorDescription | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UploadRow | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadAll = useCallback(async () => {
    try {
      const headers = { "x-organization-id": getOrgId() };
      const [uploadsRes, assetsRes] = await Promise.all([
        fetch("/api/media/upload", { headers }),
        fetch("/api/media/image", { headers }),
      ]);
      if (uploadsRes.ok) {
        const body = (await uploadsRes.json()) as { images?: UploadRow[] };
        setUploads(body.images ?? []);
      }
      if (assetsRes.ok) {
        const body = (await assetsRes.json()) as { assets?: MediaAssetRow[] };
        setAssets(body.assets ?? []);
      }
    } catch {
      // Listing is best-effort.
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const deleteUpload = async (id: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/media/upload/${id}`, {
        method: "DELETE",
        headers: { "x-organization-id": getOrgId() },
      });
      const body = (await res.json()) as {
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        setError(
          toErrorDescription({
            status: res.status,
            error: body.error ?? `HTTP ${res.status}`,
            message: body.message ?? "Could not delete the photo.",
          }),
        );
        return;
      }
      if (sourceImageId === id) {
        setSourceImageId("");
      }
      void loadAll();
    } catch {
      setError(
        toErrorDescription({
          status: 0,
          error: "NETWORK",
          message: "Could not reach the upload endpoint.",
        }),
      );
    }
  };

  const upload = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/media/upload", {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
        body: form,
      });
      const body = (await res.json()) as {
        error?: string;
        message?: string;
        imageId?: string;
      };
      if (!res.ok) {
        setError(
          toErrorDescription({
            status: res.status,
            error: body.error ?? `HTTP ${res.status}`,
            message: body.message ?? "Upload failed.",
          }),
        );
        return;
      }
      if (body.imageId) {
        setSourceImageId(body.imageId);
      }
      void loadAll();
    } catch {
      setError(
        toErrorDescription({
          status: 0,
          error: "NETWORK",
          message: "Could not reach the upload endpoint.",
        }),
      );
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const generateImage = async (
    type: string,
    request: Record<string, unknown>,
  ) => {
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch("/api/media/image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-organization-id": getOrgId(),
        },
        body: JSON.stringify({ type, provider, ...request }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(
          toErrorDescription({
            status: res.status,
            error: body.error ?? `HTTP ${res.status}`,
            message: body.message ?? "Image generation failed.",
          }),
        );
        return;
      }
      setBrief("");
      void loadAll();
    } catch {
      setError(
        toErrorDescription({
          status: 0,
          error: "NETWORK",
          message: "Could not reach the image agent.",
        }),
      );
    } finally {
      setGenerating(false);
    }
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    setDeleteTarget(null);
    void deleteUpload(id);
  };

  const selectedProvider = PROVIDER_OPTIONS.find((p) => p.id === provider);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Image Studio"
        description="Upload a product photo once — then generate studio-grade product photography and on-brand social graphics, every image on your approved strategy."
      />

      <Card data-tour="media-image-image-provider">
        <CardHeader>
          <CardTitle className="text-base">Image provider</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Two free ways to generate — pick the backend for this run.
          </p>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {PROVIDER_OPTIONS.map((option) => {
              const active = provider === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => {
                    setProvider(option.id);
                    setError(null);
                  }}
                  aria-pressed={active}
                  className={`rounded-lg border p-3 text-left transition-colors ${
                    active
                      ? "border-primary bg-primary/[0.06]"
                      : "border-border hover:border-primary/50"
                  }`}
                >
                  <span className="flex flex-col gap-1">
                    <span className="flex items-center justify-between gap-2">
                      <span
                        className={`text-sm font-semibold ${active ? "text-primary" : ""}`}
                      >
                        {option.name}
                      </span>
                      <span className="shrink-0 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-500">
                        Free
                      </span>
                    </span>
                    <span className="text-xs font-medium text-muted-foreground">
                      {option.tagline}
                    </span>
                    <span className="text-xs leading-snug text-muted-foreground/80">
                      {option.detail}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            {selectedProvider?.keyHint
              ? `Key: set ${selectedProvider.keyHint} in your .env and restart the server.`
              : "No key needed — this provider works out of the box."}
          </p>
        </CardContent>
      </Card>

      <Card data-tour="media-image-product-photo-library">
        <CardHeader>
          <CardTitle className="text-base">Product photo library</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Upload a clean photo of your product (JPEG/PNG/WebP, max 10MB) —
            product photography types use it as the reference so the product
            stays faithful.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
              }}
            />
            <Button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? (
                <>
                  <Loader2 className="animate-spin" />
                  Uploading…
                </>
              ) : (
                <>
                  <Upload />
                  Upload product photo
                </>
              )}
            </Button>
          </div>
          {uploads.length > 0 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
              {uploads.map((image) => (
                <div
                  key={image.id}
                  className={`relative overflow-hidden rounded-lg border ${
                    sourceImageId === image.id ? "border-ring" : "border-border"
                  }`}
                >
                  {/* Legacy tooling note: framework-specific rule is not part of this ESLint configuration.*/}
                  <img
                    src={image.url}
                    alt={image.filename}
                    className="aspect-square w-full cursor-pointer object-cover"
                    onClick={() => setSourceImageId(image.id)}
                  />
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(image)}
                    aria-label={`Delete ${image.filename}`}
                    className="absolute right-1.5 top-1.5 rounded-full bg-black/60 p-1 text-white hover:bg-rose-600"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                  </button>
                  <p className="truncate px-1.5 py-1 text-[10px] text-muted-foreground">
                    {image.filename}
                  </p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {error && !generating && !uploading && <ErrorNotice error={error} />}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card data-tour="media-image-product-photography">
          <CardHeader>
            <CardTitle className="text-base">Product Photography</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              Image-to-image from your uploaded photo — the model is told to
              keep the product identical (shape, colors, labels) and only change
              the scene around it. Add optional creative direction to steer the
              look.
            </p>
            <Select
              value={sourceImageId}
              onChange={(e) => setSourceImageId(e.target.value)}
              aria-label="Source product photo"
            >
              <option value="">Select a product photo…</option>
              {uploads.map((image) => (
                <option key={image.id} value={image.id}>
                  {image.filename}
                </option>
              ))}
            </Select>
            <div className="grid grid-cols-2 gap-2">
              {PHOTO_TYPES.map((type) => (
                <Button
                  key={type}
                  variant={photoType === type ? "default" : "outline"}
                  onClick={() => setPhotoType(type)}
                  className="justify-start"
                >
                  {typeLabel(type)}
                </Button>
              ))}
            </div>
            <div className="flex flex-col gap-2">
              <Textarea
                value={creativeDirection}
                onChange={(e) => setCreativeDirection(e.target.value)}
                placeholder="Creative direction (optional) — e.g. 'lay the bottle on wet slate with soft morning light'"
                aria-label="Creative direction (optional)"
                maxLength={500}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="Product name (optional)"
                  className="w-56"
                  aria-label="Product name (optional)"
                />
                <Button
                  onClick={() =>
                    void generateImage(photoType, {
                      sourceImageId,
                      ...(productName.trim()
                        ? { productName: productName.trim() }
                        : {}),
                      ...(creativeDirection.trim()
                        ? { instructions: creativeDirection.trim() }
                        : {}),
                    })
                  }
                  disabled={generating || !sourceImageId}
                >
                  {generating ? (
                    <>
                      <Loader2 className="animate-spin" />
                      Generating…
                    </>
                  ) : (
                    <>
                      <Sparkles />
                      Generate photo
                    </>
                  )}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card data-tour="media-image-social-graphics">
          <CardHeader>
            <CardTitle className="text-base">Social Graphics</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              Brand-consistent graphics for every platform — no reference photo
              needed, just describe what the graphic must communicate.
            </p>
            <div className="grid grid-cols-2 gap-2">
              {GRAPHIC_TYPES.map((type) => (
                <Button
                  key={type}
                  variant={graphicType === type ? "default" : "outline"}
                  onClick={() => setGraphicType(type)}
                  className="justify-start"
                >
                  {typeLabel(type)}
                </Button>
              ))}
            </div>
            <Textarea
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder="What should the graphic say or show?"
              aria-label="Graphic brief"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                placeholder="Product name (optional)"
                className="w-56"
                aria-label="Product name (optional)"
              />
              <Button
                onClick={() =>
                  void generateImage(graphicType, {
                    brief: brief.trim(),
                    ...(productName.trim()
                      ? { productName: productName.trim() }
                      : {}),
                  })
                }
                disabled={generating || brief.trim().length < 3}
              >
                {generating ? (
                  <>
                    <Loader2 className="animate-spin" />
                    Generating…
                  </>
                ) : (
                  <>
                    <ImageIcon />
                    Generate graphic
                  </>
                )}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {assets.length > 0 && (
        <Card data-tour="media-image-image-gallery">
          <CardHeader>
            <CardTitle className="text-base">Image gallery</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {assets.map((asset) => (
                <div key={asset.id} className="flex flex-col gap-1.5">
                  {asset.url ? (
                    // Legacy tooling note: framework-specific rule is not part of this ESLint configuration.
                    <img
                      src={asset.url}
                      alt={typeLabel(asset.type)}
                      className="w-full rounded-lg border border-border object-cover"
                    />
                  ) : (
                    <div className="flex aspect-square w-full items-center justify-center rounded-lg border border-border text-xs text-muted-foreground">
                      {asset.status}
                    </div>
                  )}
                  <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-foreground">
                    {typeLabel(asset.type)}
                  </span>
                  {asset.meta?.provider && (
                    <span className="truncate rounded border border-border/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {asset.meta.provider}
                      {asset.meta.model
                        ? ` · ${asset.meta.model.split("/").pop()}`
                        : ""}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this photo?"
        description={`${deleteTarget?.filename ?? "This photo"} will be removed from your library and can't be used as a reference for new images anymore.`}
        confirmLabel="Delete"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
