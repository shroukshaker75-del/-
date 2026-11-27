"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Sparkles, Trash2, Users } from "lucide-react";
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
import { useAudienceForm } from "@/features/business-brain/hooks/use-audience-form";
import { MagicAutofillBar } from "@/features/business-brain/components/MagicAutofillBar";

interface Audience {
  id: string;
  name: string;
  description?: string | null;
  ageMin?: number | null;
  ageMax?: number | null;
  locations?: string[];
  gender?: string[];
  interests?: string[];
  incomeRange?: string | null;
  problems?: string[];
  goals?: string[];
  objections?: string[];
  buyingBehavior?: string | null;
}

export default function AudiencesPage() {
  const [audiences, setAudiences] = useState<Audience[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refineOpen, setRefineOpen] = useState(false);
  // AI-suggested customer groups: proposed from the Business Brain, added only
  // when the user picks them. Nothing here persists on its own.
  const [suggestions, setSuggestions] = useState<
    { name: string; description: string; problems: string[]; reason: string }[]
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
  } = useAudienceForm(async (body) => {
    await api("/business-brain/audiences", { method: "POST", body });
    await load();
  });

  /**
   * Whether the user has given the AI anything of their own to work from.
   *
   * The autofill bar states its inputs rather than waiting for a failure to
   * explain them, and "the AI needs an answer" is only true while both visible
   * inputs are still blank.
   */
  const hasAnswer = form.name.trim().length > 0 || form.description.trim().length > 0;

  const load = useCallback(async () => {
    try {
      const data = await api<{ audiences: Audience[] }>("/business-brain/audiences");
      setAudiences(data.audiences);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audiences");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * Open the advanced section when autofill writes into it.
   *
   * Without this the form would look empty after a run — the AI filled
   * interests, goals and objections, but they sit inside a collapsed panel the
   * user has no reason to open. Reviewing suggestions is the whole contract, so
   * whatever the AI touched has to be on screen.
   */
  useEffect(() => {
    const collapsed = new Set([
      "ageMin",
      "ageMax",
      "locations",
      "gender",
      "interests",
      "incomeRange",
      "problems",
      "goals",
      "objections",
      "buyingBehavior",
    ]);
    if (filledFields.some((field) => collapsed.has(field))) {
      setRefineOpen(true);
    }
  }, [filledFields]);

  async function handleDelete(id: string) {
    try {
      await api(`/business-brain/audiences/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete audience");
    }
  }

  async function handleSuggest() {
    setSuggesting(true);
    setSuggestError(null);
    try {
      const data = await api<{
        suggestions: { name: string; description: string; problems: string[]; reason: string }[];
      }>("/business-brain/audiences/suggest", { method: "POST" });
      // Belt and braces with the server-side filter: never offer a group
      // that is already tracked, even if the lists raced.
      const tracked = new Set(audiences.map((a) => a.name.trim().toLowerCase()));
      setSuggestions(
        (data.suggestions ?? []).filter((s) => !tracked.has(s.name.trim().toLowerCase())),
      );
    } catch (err) {
      setSuggestError(
        errorDescriptionOf(err) ?? {
          code: "SUGGEST_FAILED",
          title: "Could not suggest customer groups",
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
    description: string;
    problems: string[];
  }) {
    setAddingName(suggestion.name);
    setError(null);
    try {
      await api("/business-brain/audiences", {
        method: "POST",
        body: {
          name: suggestion.name,
          description: suggestion.description,
          problems: suggestion.problems,
        },
      });
      setSuggestions((prev) => prev.filter((s) => s.name !== suggestion.name));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add audience");
    } finally {
      setAddingName(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Customers"
        description="Tell us who you sell to. Two sentences is enough."
      />

      <Card data-tour="business-brain-audiences-add-a-customer-group">
        <CardHeader>
          <CardTitle className="text-base">Add a customer group</CardTitle>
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
              entityLabel="audience"
              hasAnswer={hasAnswer}
              improveHref="/business-brain/profile"
              startHint="Type who they are in “Who are we talking about?” below (one line is enough), then press Fill in for me."
            />

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="name">Who are we talking about?</Label>
              <Input id="name" value={form.name} onChange={set("name")} required placeholder="e.g. Restaurant owners in New York" />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="description">Describe them in a sentence</Label>
              <Textarea
                id="description"
                value={form.description}
                onChange={set("description")}
                placeholder="Owners of small restaurants who need more regular customers and hate juggling marketing tools."
              />
            </div>

            <button
              type="button"
              onClick={() => setRefineOpen((v) => !v)}
              className="self-start text-xs text-muted-foreground underline underline-offset-2"
            >
              {refineOpen ? "Hide" : "Where they are and how to target them"} (optional — AI can guess this)
            </button>

            {refineOpen && (
              <div className="flex flex-col gap-4 rounded-lg border border-border p-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="locations">Where are they?</Label>
                  <Input id="locations" value={form.locations} onChange={set("locations")} placeholder="New York, London" />
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="ageMin">Min age</Label>
                    <Input id="ageMin" value={form.ageMin} onChange={set("ageMin")} type="number" min="0" max="120" placeholder="18" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="ageMax">Max age</Label>
                    <Input id="ageMax" value={form.ageMax} onChange={set("ageMax")} type="number" min="0" max="120" placeholder="45" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="gender">Gender</Label>
                    <Input id="gender" value={form.gender} onChange={set("gender")} placeholder="Female, Male" />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="incomeRange">Income range</Label>
                    <Input id="incomeRange" value={form.incomeRange} onChange={set("incomeRange")} placeholder="e.g. $50k-$100k" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="interests">Interests</Label>
                    <Input id="interests" value={form.interests} onChange={set("interests")} placeholder="fitness, tech" />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="buyingBehavior">Buying behavior</Label>
                  <Input id="buyingBehavior" value={form.buyingBehavior} onChange={set("buyingBehavior")} placeholder="e.g. Researches before purchasing" />
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="problems">Problems</Label>
                    <Textarea id="problems" value={form.problems} onChange={set("problems")} placeholder="problem one, problem two" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="goals">Goals</Label>
                    <Textarea id="goals" value={form.goals} onChange={set("goals")} placeholder="goal one, goal two" />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="objections">Objections</Label>
                    <Textarea id="objections" value={form.objections} onChange={set("objections")} placeholder="objection one, objection two" />
                  </div>
                </div>
              </div>
            )}

            <Button type="submit" disabled={submitting} className="self-start">
              {submitting ? "Creating…" : "Create segment"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card data-tour="business-brain-audiences-not-sure-who-to-sell-to">
        <CardHeader>
          <CardTitle className="text-base">Not sure who to sell to?</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            The AI suggests customer groups from your Business Brain — each one
            tied to a pain your offers fix. Pick the ones worth tracking; the
            rest are discarded.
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
              {suggesting ? "Suggesting…" : suggestions.length > 0 ? "Suggest again" : "Suggest customer groups"}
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
                    <p className="text-xs text-muted-foreground">{suggestion.description}</p>
                    {suggestion.problems.length > 0 && (
                      <p className="mt-1 text-xs text-muted-foreground/80">
                        Pains: {suggestion.problems.join("; ")}
                      </p>
                    )}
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
        <p className="text-sm text-muted-foreground">Loading audiences…</p>
      ) : audiences.length === 0 ? (
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No audience segments yet"
          description="Add your first segment above to start defining who you target."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {audiences.map((audience) => (
            <Card key={audience.id}>
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="text-base">{audience.name}</CardTitle>
                  <Button variant="ghost" size="icon" className="h-8 w-8 hover:bg-destructive/20" onClick={() => void handleDelete(audience.id)} title="Delete">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 text-sm">
                {audience.description && (
                  <p className="text-muted-foreground">{audience.description}</p>
                )}
                {(audience.ageMin || audience.ageMax) && (
                  <p className="text-muted-foreground">
                    Age: {audience.ageMin ?? "?"} – {audience.ageMax ?? "?"}
                  </p>
                )}
                {audience.interests && audience.interests.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {audience.interests.map((i) => (
                      <span key={i} className="rounded-md border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                        {i}
                      </span>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
