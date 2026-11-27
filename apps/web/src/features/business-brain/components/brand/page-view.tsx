"use client";

import { useEffect, useState } from "react";
import { Palette, PenLine, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, errorDescriptionOf } from "@/shared/http/api";
import { ErrorNotice } from "@/components/ErrorNotice";
import type { ErrorDescription } from "@/shared/errors/guidance";
import { MagicAutofillBar } from "@/features/business-brain/components/MagicAutofillBar";
import {
  useBrandForm,
  brandFormFromData,
} from "@/features/business-brain/hooks/use-brand-form";

interface BrandResponse {
  brand: {
    brandName?: string | null;
    logoUrl?: string | null;
    colors?: unknown;
    fonts?: unknown;
    tone?: string | null;
    voice?: string | null;
    positioning?: string | null;
    tagline?: string | null;
    visualStyle?: string | null;
    forbiddenTerms?: unknown;
    preferredTerminology?: unknown;
  } | null;
}

export default function BrandPage() {
  const [hasBrand, setHasBrand] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [styleOpen, setStyleOpen] = useState(false);
  // AI-proposed brand angles: picked into the form above, never saved directly.
  const [angles, setAngles] = useState<
    { tagline: string; positioning: string; differentiator: string; voice: string }[]
  >([]);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<ErrorDescription | null>(null);

  const {
    form,
    set,
    setForm,
    submitting,
    error,
    handleSubmit,
    autofill,
    autofilling,
    autofillError,
    autofillNotes,
    filledFields,
    canUndoAutofill,
    undoAutofill,
  } = useBrandForm(async (body) => {
    await api("/business-brain/brand", { method: "POST", body });
    setHasBrand(true);
    setSavedMessage("Brand saved.");
    setTimeout(() => setSavedMessage(null), 3000);
  });

  useEffect(() => {
    async function load() {
      try {
        const data = await api<BrandResponse>("/business-brain/brand");
        if (data.brand) {
          setForm(brandFormFromData(data.brand as Record<string, unknown>));
          setHasBrand(true);
        }
      } catch {
        // ignore load errors, show empty form
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [setForm]);

  // The bar tells the user what the AI needs before it runs, so it needs to
  // know whether they have already supplied an answer in their own words.
  const hasAnswer =
    form.brandName.trim().length > 0 || form.positioning.trim().length > 0;

  // Open the advanced section when autofill writes into it, so nothing the AI
  // filled is hidden behind a collapsed panel the user has no reason to open.
  useEffect(() => {
    const collapsed = new Set([
      "tone",
      "colors",
      "fonts",
      "voice",
      "visualStyle",
      "forbiddenTerms",
      "preferredTerminology",
    ]);
    if (filledFields.some((field) => collapsed.has(field))) {
      setStyleOpen(true);
    }
  }, [filledFields]);

  async function handleSuggestAngles() {
    setSuggesting(true);
    setSuggestError(null);
    try {
      const data = await api<{
        suggestions: { tagline: string; positioning: string; differentiator: string; voice: string }[];
      }>("/business-brain/brand/suggest", { method: "POST" });
      setAngles(data.suggestions ?? []);
    } catch (err) {
      setSuggestError(
        errorDescriptionOf(err) ?? {
          code: "SUGGEST_FAILED",
          title: "Could not suggest brand angles",
          message: "Something went wrong. Please try again.",
          severity: "error",
        },
      );
    } finally {
      setSuggesting(false);
    }
  }

  // An angle lands in the form as editable text the user still saves — and
  // only into blank inputs, so picking an angle never wipes their own words.
  function handleUseAngle(angle: {
    tagline: string;
    positioning: string;
    voice: string;
  }) {
    setForm({
      ...form,
      tagline: form.tagline.trim().length > 0 ? form.tagline : angle.tagline,
      positioning:
        form.positioning.trim().length > 0 ? form.positioning : angle.positioning,
      voice: form.voice.trim().length > 0 ? form.voice : angle.voice,
    });
    setStyleOpen(true);
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Brand"
          description="Your brand identity — visual style, tone, voice, and positioning."
        />
        {/* Skeleton, not a bare line: a cold /business-brain/brand used to show
            only "Loading brand…" with no heading, which read as a broken page. */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Loading your brand…</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3" aria-busy="true">
            <div className="h-9 w-full animate-pulse rounded-md bg-muted" />
            <div className="h-9 w-full animate-pulse rounded-md bg-muted" />
            <div className="h-20 w-full animate-pulse rounded-md bg-muted" />
            <div className="h-9 w-40 animate-pulse rounded-md bg-muted" />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Brand"
        description="Your brand identity — visual style, tone, voice, and positioning."
      />

      <Card data-tour="business-brain-brand-has-brand-edit-your-brand-define-your-brand">
        <CardHeader>
          <CardTitle className="text-base">
            {hasBrand ? "Edit your brand" : "Define your brand"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <MagicAutofillBar
              onAutofill={() => void autofill()}
              onUndo={canUndoAutofill ? undoAutofill : undefined}
              autofilling={autofilling}
              filledFields={filledFields}
              notes={autofillNotes}
              error={autofillError}
              entityLabel="brand"
              hasAnswer={hasAnswer}
              improveHref="/business-brain/profile"
              startHint="Type your brand name (and one line about the business) below, then press Fill in for me."
              disabled={submitting}
            />

            {(error || savedMessage) && (
              <p
                className={
                  error
                    ? "rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                    : "rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground"
                }
              >
                {error ?? savedMessage}
              </p>
            )}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="brandName">Your brand name</Label>
              <Input id="brandName" value={form.brandName} onChange={set("brandName")} placeholder="Your brand" />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tagline">Your tagline</Label>
              <Input id="tagline" value={form.tagline} onChange={set("tagline")} placeholder="What you want people to remember" />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="positioning">How would you describe your business to a customer?</Label>
              <Textarea
                id="positioning"
                value={form.positioning}
                onChange={set("positioning")}
                placeholder="We help small restaurants fill quieter tables with regulars, without needing a marketing team."
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tone">Tone of voice</Label>
                <Input id="tone" value={form.tone} onChange={set("tone")} placeholder="e.g. friendly, straightforward" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="logoUrl">Logo link</Label>
                <Input id="logoUrl" value={form.logoUrl} onChange={set("logoUrl")} placeholder="https://…" />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setStyleOpen((v) => !v)}
              className="self-start text-xs text-muted-foreground underline underline-offset-2"
            >
              {styleOpen ? "Hide" : "Colors, fonts and wording"} (optional — AI can guess this)
            </button>

            {styleOpen && (
              <div className="flex flex-col gap-4 rounded-lg border border-border p-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="colors">Brand colors</Label>
                    <Textarea id="colors" value={form.colors} onChange={set("colors")} placeholder="primary: #0ea5e9, accent: #f59e0b" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="fonts">Fonts</Label>
                    <Textarea id="fonts" value={form.fonts} onChange={set("fonts")} placeholder="heading: Inter, body: Inter" />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="voice">Voice</Label>
                    <Input id="voice" value={form.voice} onChange={set("voice")} placeholder="e.g. conversational" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="visualStyle">Visual style</Label>
                    <Input id="visualStyle" value={form.visualStyle} onChange={set("visualStyle")} placeholder="e.g. minimal, bold" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="forbiddenTerms">Words to avoid</Label>
                    <Textarea id="forbiddenTerms" value={form.forbiddenTerms} onChange={set("forbiddenTerms")} placeholder="term one, term two" />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="preferredTerminology">Words you prefer</Label>
                  <Textarea
                    id="preferredTerminology"
                    value={form.preferredTerminology}
                    onChange={set("preferredTerminology")}
                    placeholder="term one, term two"
                  />
                </div>
              </div>
            )}

            <Button type="submit" disabled={submitting} className="self-start">
              {submitting ? "Saving…" : "Save brand"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card data-tour="business-brain-brand-stuck-on-how-to-say-it">
        <CardHeader>
          <CardTitle className="text-base">Stuck on how to say it?</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            The AI proposes brand angles from your Business Brain — each one
            hangs off a fact competitors can&apos;t copy. Pick one to drop it
            into the form above (only blank fields change), then edit and save.
          </p>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleSuggestAngles()}
              disabled={suggesting}
            >
              <Sparkles className="mr-1.5 h-3.5 w-3.5" />
              {suggesting ? "Suggesting…" : angles.length > 0 ? "Suggest again" : "Suggest brand angles"}
            </Button>
          </div>

          {suggestError && (
            <ErrorNotice error={suggestError} onRetry={() => void handleSuggestAngles()} />
          )}

          {angles.length > 0 && (
            <ul className="flex flex-col gap-2">
              {angles.map((angle) => (
                <li
                  key={angle.tagline}
                  className="flex items-start justify-between gap-3 rounded-lg border border-border p-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium">“{angle.tagline}”</p>
                    <p className="text-xs text-muted-foreground">{angle.positioning}</p>
                    <p className="mt-1 text-xs text-muted-foreground/80">
                      Uncopyable because: {angle.differentiator} · Voice: {angle.voice}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => handleUseAngle(angle)}
                  >
                    <PenLine className="mr-1 h-3.5 w-3.5" />
                    Use this
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {!hasBrand && (
        <EmptyState
          icon={<Palette className="h-6 w-6" />}
          title="No brand defined yet"
          description="Fill in the form above to define your brand identity."
        />
      )}
    </div>
  );
}
