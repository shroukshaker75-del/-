"use client";

import { useCallback, useEffect, useState } from "react";
import { Brain, Pencil, Plus, Sparkles, Swords, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, errorDescriptionOf } from "@/shared/http/api";
import { useCompetitorForm } from "@/features/business-brain/hooks/use-competitor-form";
import { MagicAutofillBar } from "@/features/business-brain/components/MagicAutofillBar";
import { ErrorNotice } from "@/components/ErrorNotice";
import type { ErrorDescription } from "@/shared/errors/guidance";

interface Competitor {
  id: string;
  name: string;
  websiteUrl?: string | null;
  products?: string[];
  pricing?: Record<string, string>;
  strengths?: string[];
  weaknesses?: string[];
  positioning?: string | null;
  lastAnalyzedAt?: string | null;
  intelSummary?: { text?: string } | null;
}

export default function CompetitorsPage() {
  const [competitors, setCompetitors] = useState<Competitor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [analyzing, setAnalyzing] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  // AI-suggested rivals: proposed from the Business Brain, added only when
  // the user picks them. Nothing here persists on its own.
  const [suggestions, setSuggestions] = useState<
    { name: string; positioning: string; reason: string }[]
  >([]);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<ErrorDescription | null>(null);
  const [addingName, setAddingName] = useState<string | null>(null);

  const {
    form,
    set,
    submitting,
    handleSubmit,
    autofill,
    autofilling,
    autofillError,
    autofillNotes,
    filledFields,
    canUndoAutofill,
    undoAutofill,
  } = useCompetitorForm(async (body) => {
    await api("/business-brain/competitors", { method: "POST", body });
    await load();
  });

  // The bar tells the user what the AI needs before it runs, so it needs to
  // know whether they have already supplied an answer in their own words.
  const hasAnswer =
    form.name.trim().length > 0 || form.positioning.trim().length > 0;

  // Pricing, strengths and weaknesses sit behind a collapsed panel. Open it
  // when autofill writes into it, otherwise the confirmation says it filled
  // those fields while the user is looking at empty inputs.
  useEffect(() => {
    const collapsed = new Set(["pricing", "strengths", "weaknesses"]);
    if (filledFields.some((field) => collapsed.has(field))) {
      setDetailOpen(true);
    }
  }, [filledFields]);

  const load = useCallback(async () => {
    try {
      const data = await api<{ competitors: Competitor[] }>("/business-brain/competitors");
      setCompetitors(data.competitors);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load competitors");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSuggest() {
    setSuggesting(true);
    setSuggestError(null);
    try {
      const data = await api<{
        suggestions: { name: string; positioning: string; reason: string }[];
      }>("/business-brain/competitors/suggest", { method: "POST" });
      // Belt and braces with the server-side filter: never offer a rival
      // that is already tracked, even if the lists raced.
      const tracked = new Set(competitors.map((c) => c.name.trim().toLowerCase()));
      setSuggestions(
        (data.suggestions ?? []).filter((s) => !tracked.has(s.name.trim().toLowerCase())),
      );
    } catch (err) {
      setSuggestError(
        errorDescriptionOf(err) ?? {
          code: "SUGGEST_FAILED",
          title: "Could not suggest competitors",
          message: "Something went wrong. Please try again.",
          severity: "error",
        },
      );
    } finally {
      setSuggesting(false);
    }
  }

  async function handleAddSuggestion(suggestion: {
    name: string;
    positioning: string;
  }) {
    setAddingName(suggestion.name);
    setError(null);
    try {
      await api("/business-brain/competitors", {
        method: "POST",
        body: { name: suggestion.name, positioning: suggestion.positioning },
      });
      setSuggestions((prev) => prev.filter((s) => s.name !== suggestion.name));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add competitor");
    } finally {
      setAddingName(null);
    }
  }

  async function handleDelete(id: string) {    try {
      await api(`/business-brain/competitors/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete competitor");
    }
  }

  async function handleAnalyze(c: Competitor) {
    setAnalyzing(c.id);
    setError(null);
    try {
      await api(`/competitors/${c.id}/analyze`, { method: "POST" });
      setTimeout(() => void load(), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to queue analysis");
    } finally {
      setAnalyzing(null);
    }
  }

  async function startRename(c: Competitor) {
    setEditing(c.id);
    setEditName(c.name);
  }

  async function commitRename(id: string) {
    await api(`/business-brain/competitors/${id}`, {
      method: "PATCH",
      body: { name: editName },
    });
    setEditing(null);
    setEditName("");
    await load();
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Competitors"
        description="Track the competitive landscape and how you compare."
      />

      <Card data-tour="business-brain-competitors-add-a-competitor">
        <CardHeader>
          <CardTitle className="text-base">Add a competitor</CardTitle>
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
              entityLabel="competitor"
              hasAnswer={hasAnswer}
              improveHref="/business-brain/profile"
              startHint="Type the competitor's name in “Competitor name” below, then press Fill in for me."
              // A nameless competitor fill is a designed dead end: the prompt
              // tells the model to return {} rather than invent a rival, which
              // surfaces as AUTOFILL_EMPTY after minutes of provider time. The
              // hint above already states step 1, so a disabled button here is
              // guided, not dead.
              disabled={submitting || form.name.trim().length === 0}
            />

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="name">Competitor name</Label>
              <Input id="name" value={form.name} onChange={set("name")} required placeholder="Who do customers compare you to?" />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="websiteUrl">Their website</Label>
              <Input id="websiteUrl" value={form.websiteUrl} onChange={set("websiteUrl")} placeholder="https://…" />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="positioning">How do they market themselves?</Label>
              <Textarea
                id="positioning"
                value={form.positioning}
                onChange={set("positioning")}
                placeholder="Budget-friendly, lots of discounts, appeals to first-time buyers."
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="products">What do they offer?</Label>
              <Textarea id="products" value={form.products} onChange={set("products")} placeholder="product one, product two" />
            </div>

            <button
              type="button"
              onClick={() => setDetailOpen((v) => !v)}
              className="self-start text-xs text-muted-foreground underline underline-offset-2"
            >
              {detailOpen ? "Hide" : "Pricing, strengths and social accounts"} (optional — AI can guess this)
            </button>

            {detailOpen && (
              <div className="flex flex-col gap-4 rounded-lg border border-border p-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="pricing">Pricing</Label>
                    <Textarea id="pricing" value={form.pricing} onChange={set("pricing")} placeholder="starter: $29, pro: $99" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="socialAccounts">Social accounts</Label>
                    <Input id="socialAccounts" value={form.socialAccounts} onChange={set("socialAccounts")} placeholder="instagram: url, linkedin: url" />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="strengths">Their strengths</Label>
                    <Textarea id="strengths" value={form.strengths} onChange={set("strengths")} placeholder="strength one, strength two" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="weaknesses">Their weaknesses</Label>
                    <Textarea id="weaknesses" value={form.weaknesses} onChange={set("weaknesses")} placeholder="weakness one, weakness two" />
                  </div>
                </div>
              </div>
            )}

            <Button type="submit" disabled={submitting} className="self-start">
              {submitting ? "Creating…" : "Add competitor"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Not sure who to track?</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            The AI suggests rivals from your Business Brain — no typing needed.
            Pick the ones you actually fight with; the rest are discarded.
          </p>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleSuggest()}
              disabled={suggesting}
            >
              <Sparkles className="mr-1.5 h-3.5 w-3.5" />
              {suggesting ? "Suggesting…" : suggestions.length > 0 ? "Suggest again" : "Suggest competitors"}
            </Button>
          </div>

          {suggestError && (
            <ErrorNotice error={suggestError} onRetry={() => void handleSuggest()} />
          )}

          {suggestions.length > 0 && (
            <ul className="flex flex-col gap-2">
              {suggestions.map((suggestion) => (
                <li
                  key={suggestion.name}
                  className="flex items-start justify-between gap-3 rounded-lg border border-border p-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{suggestion.name}</p>
                    <p className="text-xs text-muted-foreground">{suggestion.positioning}</p>
                    <p className="mt-1 text-xs text-muted-foreground/80">{suggestion.reason}</p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    disabled={addingName !== null}
                    onClick={() => void handleAddSuggestion(suggestion)}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    {addingName === suggestion.name ? "Adding…" : "Add"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {error && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading competitors…</p>
      ) : competitors.length === 0 ? (
        <EmptyState
          icon={<Swords className="h-6 w-6" />}
          title="No competitors yet"
          description="Add your first competitor above to start watching the market."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {competitors.map((competitor) => (
            <Card key={competitor.id}>
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  {editing === competitor.id ? (
                    <input
                      autoFocus
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onBlur={() => void commitRename(competitor.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void commitRename(competitor.id);
                        if (e.key === "Escape") setEditing(null);
                      }}
                      className="h-8 flex-1 rounded-lg border border-border bg-transparent px-2 text-sm"
                    />
                  ) : (
                    <CardTitle className="text-base">{competitor.name}</CardTitle>
                  )}
                  <div className="flex shrink-0 gap-1">
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => startRename(competitor)} title="Rename">
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8 hover:bg-destructive/20" onClick={() => void handleDelete(competitor.id)} title="Delete">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm">
                {competitor.websiteUrl && (
                  <a href={competitor.websiteUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                    {competitor.websiteUrl}
                  </a>
                )}
                {competitor.strengths && competitor.strengths.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {competitor.strengths.map((s) => (
                      <span key={s} className="rounded-md border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                        {s}
                      </span>
                    ))}
                  </div>
                )}

                {competitor.intelSummary?.text ? (
                  <div className="mt-1 flex flex-col gap-1 rounded-lg border border-border bg-muted/40 p-3">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <Brain className="h-3.5 w-3.5 text-primary" />
                      Intelligence
                      {competitor.lastAnalyzedAt && (
                        <span className="ml-auto font-normal">
                          {new Date(competitor.lastAnalyzedAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                    <p className="text-sm leading-relaxed text-foreground">{competitor.intelSummary.text}</p>
                  </div>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-1 self-start"
                    disabled={analyzing === competitor.id}
                    onClick={() => void handleAnalyze(competitor)}
                  >
                    <Brain className="mr-1.5 h-3.5 w-3.5" />
                    {analyzing === competitor.id ? "Analyzing…" : "Analyze"}
                  </Button>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
