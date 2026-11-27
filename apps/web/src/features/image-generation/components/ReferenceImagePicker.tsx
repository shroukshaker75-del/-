"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ImagePlus, Link2, Loader2, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getOrgId } from "@/features/workspace/hooks/selection";

// ─── Reference image picker (reusable across video generators) ───────────────
// Lets the user give an img2video generator a starting image from three
// sources: the image-generation Library (GET /api/media/image), an uploaded
// product photo (POST /api/media/upload), or a pasted public URL. Selected
// items resolve to a fetchable url, but generators are responsible for
// org-scope validation + making local /api/media/file/:id urls reachable.
// Pairs with the Agnes img2video route.

interface ImageAssetRow {
  id: string;
  url: string | null;
  prompt?: string | null;
}

interface UploadRow {
  id: string;
  filename: string;
  url: string | null;
}

interface ReferenceImagePickerProps {
  value: string;
  onChange: (value: string) => void;
}

type PickerTab = "library" | "upload" | "url";

export function ReferenceImagePicker({
  value,
  onChange,
}: ReferenceImagePickerProps) {
  // Upload-first: most users start from their own product photo, so Upload is
  // the default tab — Library and URL stay one click away as options.
  const [tab, setTab] = useState<PickerTab>("upload");
  const [library, setLibrary] = useState<ImageAssetRow[]>([]);
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadImages = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/media/image", {
        headers: { "x-organization-id": getOrgId() },
      });
      if (res.ok) {
        const body = (await res.json()) as { assets?: ImageAssetRow[] };
        setLibrary(body.assets ?? []);
        const uploadRes = await fetch("/api/media/upload", {
          headers: { "x-organization-id": getOrgId() },
        });
        if (uploadRes.ok) {
          const uploadBody = (await uploadRes.json()) as {
            images?: UploadRow[];
          };
          setUploads(uploadBody.images ?? []);
        }
      } else {
        setError("Could not load your image library.");
      }
    } catch {
      setError("Could not load your image library.");
      setTab("url");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadImages();
  }, [loadImages]);

  const handleUpload = async (file: File) => {
    setError(null);
    setLoading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/media/upload", {
        method: "POST",
        headers: { "x-organization-id": getOrgId() },
        body: form,
      });
      const body = (await res.json()) as {
        url?: string;
        error?: string;
        message?: string;
      };
      if (!res.ok || !body.url) {
        setError(body.message ?? body.error ?? "Upload failed.");
        return;
      }
      setUploads((prev) => [
        { id: crypto.randomUUID(), filename: file.name, url: body.url ?? null },
        ...prev,
      ]);
      onChange(body.url);
    } catch {
      setError("Could not reach the uploader.");
    } finally {
      setLoading(false);
    }
  };

  const clearError = () => setError(null);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            {
              id: "upload",
              label: "Upload",
              icon: <Upload className="h-3.5 w-3.5" />,
            },
            {
              id: "library",
              label: "Library",
              icon: <ImagePlus className="h-3.5 w-3.5" />,
            },
            {
              id: "url",
              label: "URL",
              icon: <Link2 className="h-3.5 w-3.5" />,
            },
          ] as { id: PickerTab; label: string; icon: ReactNode }[]
        ).map((t) => (
          <Button
            key={t.id}
            type="button"
            size="sm"
            variant={tab === t.id ? "default" : "outline"}
            onClick={() => setTab(t.id)}
            className="h-7 gap-1 px-2 text-[11px]"
          >
            {t.icon}
            {t.label}
          </Button>
        ))}
        {value && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onChange("")}
            className="h-7 gap-1 px-2 text-[11px] text-muted-foreground"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </Button>
        )}
      </div>

      {tab === "library" && (
        <div className="flex flex-col gap-2">
          {error && <p className="text-xs text-rose-400">{error}</p>}
          {loading ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading your image library…
            </p>
          ) : library.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No generated images yet — head to the Image Studio to create some,
              or upload a product photo.
            </p>
          ) : (
            <div className="grid max-h-44 grid-cols-4 gap-1.5 overflow-y-auto">
              {library.map((img) => (
                <button
                  key={img.id}
                  type="button"
                  title={img.prompt ?? `Image ${img.id}`}
                  onClick={() => {
                    if (img.url) onChange(img.url);
                    clearError();
                  }}
                  className={`group relative aspect-square overflow-hidden rounded-lg border bg-white/[0.03] transition-shadow hover:shadow-md ${
                    value === img.url
                      ? "border-primary/70 ring-1 ring-primary/40"
                      : "border-border"
                  }`}
                >
                  <img
                    src={img.url ?? ""}
                    alt={img.prompt ?? "Library image"}
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "upload" && (
        <div className="flex flex-col gap-2">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground hover:border-primary/50 hover:text-foreground">
            <Upload className="h-4 w-4" />
            {loading
              ? "Uploading…"
              : "Choose a product photo (JPEG / PNG / WebP, ≤10MB)"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              disabled={loading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUpload(file);
                e.target.value = "";
              }}
            />
          </label>
          {error && <p className="text-xs text-rose-400">{error}</p>}
          {uploads.length > 0 && (
            <div className="grid max-h-36 grid-cols-4 gap-1.5 overflow-y-auto">
              {uploads.map((img) => (
                <button
                  key={img.id}
                  type="button"
                  title={img.filename}
                  onClick={() => {
                    if (img.url) onChange(img.url);
                    clearError();
                  }}
                  className={`group relative aspect-square overflow-hidden rounded-lg border bg-white/[0.03] ${
                    value === img.url
                      ? "border-primary/70 ring-1 ring-primary/40"
                      : "border-border"
                  }`}
                >
                  <img
                    src={img.url ?? ""}
                    alt={img.filename}
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "url" && (
        <Input
          value={value.startsWith("http") ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Paste a public image URL to start the video from (img2video)…"
          aria-label="Reference image URL"
          className="max-w-xl"
        />
      )}

      {value && (
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          {value.startsWith("/") ? (
            <>
              Using a library / uploaded image — it will be URL-verified at
              generation.
            </>
          ) : value.startsWith("http") ? (
            <span className="line-clamp-1">Using image: {value}</span>
          ) : (
            <>Reference cleared.</>
          )}
        </div>
      )}
    </div>
  );
}
