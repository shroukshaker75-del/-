"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  BusinessInfoSchema,
  currencyOptions,
  pricingModelOptions,
  businessSizeOptions,
  type BusinessInfo,
} from "@ai-marketing-os/domain/client";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Rocket,
  Store,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { api } from "@/shared/http/api";
import { cn } from "@/shared/utils";

const DEFAULT_FORM: BusinessInfo = {
  businessName: "",
  industry: "",
  country: "",
  city: "",
  websiteUrl: "",
  businessDescription: "",
  productsServices: [""],
  pricingModel: "SUBSCRIPTION",
  currency: "USD",
  businessSize: "SMALL",
  employeeCount: 0,
  businessModel: "B2C",
  presenceType: "BOTH",
};

/* ══════════════════════════════════════════════════════════════════════════
   Quick setup.

   The old step 1 was a flat 13-input form. It was thorough, which is exactly
   the problem: the person filling it in is a solo YouTuber or a baker, not a
   marketing director, and a wall of currency/employee-count/presence toggles
   reads as "this is not for me" before they type a word.

   So step 0 is now a single question — what do you do? — and picking an answer
   fills in everything a form would have asked for. The person then only types
   three things that can genuinely only come from them. Everything the form
   still collects is unchanged and validated by the same BusinessInfoSchema,
   so the POST /api/onboarding payload is byte-identical to before.
   ══════════════════════════════════════════════════════════════════════════ */

interface PersonaPreset {
  id: string;
  title: string;
  blurb: string;
  icon: LucideIcon;
  /** What you sell — used as the products/services hint. */
  sells: string;
  preset: Partial<BusinessInfo>;
}

const PERSONA_PRESETS: PersonaPreset[] = [
  {
    id: "creator",
    title: "YouTube or content creator",
    blurb: "Grow your channel and turn viewers into something you can sell.",
    icon: Users,
    sells: "What do you make videos about?",
    preset: {
      industry: "Media & Entertainment",
      businessModel: "B2C",
      presenceType: "ONLINE",
      pricingModel: "FREE",
      businessSize: "SOLO",
      employeeCount: 0,
    },
  },
  {
    id: "ecommerce",
    title: "Online store",
    blurb: "Get product photos, captions and launch campaigns for every SKU.",
    icon: Store,
    sells: "What do you sell? (e.g. handmade candles, sneakers)",
    preset: {
      industry: "E-commerce",
      businessModel: "B2C",
      presenceType: "ONLINE",
      pricingModel: "ONE_TIME",
      businessSize: "SOLO",
      employeeCount: 0,
    },
  },
  {
    id: "services",
    title: "Freelance or dev service",
    blurb: "Bring inbound leads instead of chasing them one at a time.",
    icon: Wrench,
    sells: "What do you do? (e.g. I build Shopify apps for restaurants)",
    preset: {
      industry: "Professional Services",
      businessModel: "B2B",
      presenceType: "BOTH",
      pricingModel: "CUSTOM",
      businessSize: "SOLO",
      employeeCount: 0,
    },
  },
  {
    id: "local",
    title: "Local business",
    blurb: "Stay booked with posts, ads and follow-ups that run themselves.",
    icon: Rocket,
    sells: "What do you offer? (e.g. bakery, barber, dental clinic)",
    preset: {
      industry: "Local Services",
      businessModel: "B2C",
      presenceType: "PHYSICAL",
      pricingModel: "CUSTOM",
      businessSize: "SMALL",
      employeeCount: 2,
    },
  },
];

export default function OnboardingStep1Page() {
  const router = useRouter();
  const [form, setForm] = useState<BusinessInfo>(DEFAULT_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [setupState, setSetupState] = useState<"checking" | "ready" | "done">(
    "checking",
  );
  /** null = still on the "what do you do?" screen. */
  const [personaId, setPersonaId] = useState<string | null>(null);
  /** The full 13-field form, for anyone who wants control. */
  const [showAllFields, setShowAllFields] = useState(false);

  const persona = PERSONA_PRESETS.find((p) => p.id === personaId) ?? null;

  const ONBOARDING_SKIP_KEY = "onboarding-skipped";

  // Skipping stores a local reminder (overview banner + alerts feed) so the
  // user can complete onboarding later. The step-1 draft stays in
  // sessionStorage so resuming restores what was already typed.
  const skip = () => {
    try {
      localStorage.setItem(ONBOARDING_SKIP_KEY, String(Date.now()));
    } catch { /* Optional persisted preference: continue with the in-memory value. */ }
    router.push("/content");
  };

  // Gate the form on whether this workspace is already set up.
  //
  // Onboarding is one-time per workspace (POST /api/onboarding answers 409
  // otherwise), so there is nothing to gain from showing a long form to someone
  // whose brain already exists — they used to fill all of it in only to be told
  // at the very end that it was already done. `?force=1` is the deliberate
  // escape hatch, mirroring the server.
  //
  // "checking" is the initial state on purpose: without it the form renders for
  // a frame before the redirect, which reads as a flash of the wrong page.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      if (new URLSearchParams(window.location.search).get("force") === "1") {
        if (!cancelled) setSetupState("ready");
        return;
      }
      try {
        const status = await api<{ completed: boolean }>("/onboarding");
        if (cancelled) return;
        setSetupState(status.completed ? "done" : "ready");
      } catch {
        // Never lock someone out of setup because the status check failed —
        // POST still guards the real write, so a false "ready" is safe.
        if (!cancelled) setSetupState("ready");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (setupState === "done") router.replace("/content");
  }, [setupState, router]);

  const update = <K extends keyof BusinessInfo>(key: K, value: BusinessInfo[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };
  const handleProductsChange = (index: number, value: string) => {
    const next = [...form.productsServices];
    next[index] = value;
    update("productsServices", next);
  };

  const addProduct = () => {
    update("productsServices", [...form.productsServices, ""]);
  };

  const removeProduct = (index: number) => {
    update(
      "productsServices",
      form.productsServices.filter((_, i) => i !== index),
    );
  };

  /** Picking a persona fills every field the form would have asked for. */
  const choosePersona = (p: PersonaPreset) => {
    setForm((prev) => ({ ...prev, ...p.preset }));
    setPersonaId(p.id);
    setErrors({});
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = BusinessInfoSchema.safeParse({
      ...form,
      websiteUrl: form.websiteUrl || undefined,
      businessDescription: form.businessDescription || undefined,
      productsServices: form.productsServices.filter((p) => p.trim() !== ""),
    });

    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const path = issue.path.join(".");
        fieldErrors[path] = issue.message;
      }
      setErrors(fieldErrors);
      return;
    }

    setErrors({});
    // Persist step 1 data (in-memory for this scaffold; production would store server-side)
    sessionStorage.setItem("onboarding-step1", JSON.stringify(parsed.data));
    router.push("/onboarding/goals");
  };

  if (setupState !== "ready") {
    return (
      <div className="flex w-full max-w-2xl flex-col gap-4">
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {setupState === "checking"
              ? "Checking your workspace…"
              : "This workspace is already set up. Taking you to your dashboard…"}
          </CardContent>
        </Card>
      </div>
    );
  }

  /* ── Step 0: what do you do? ─────────────────────────────────────────── */
  /* NOTE: the guard is on personaId, not persona — "other" is a valid
     selection with no preset, and checking !persona trapped it here. */
  if (personaId === null) {
    return (
      <div className="flex w-full max-w-3xl flex-col gap-6">
        <div className="text-center">
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
            What do you do?
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            Pick the closest one. We&apos;ll fill in everything else and you can
            change it later.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {PERSONA_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => choosePersona(p)}
              className="group flex items-start gap-4 rounded-xl border border-border bg-card p-5 text-left transition-all hover:border-primary/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <p.icon className="size-5" />
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                  {p.title}
                  <ArrowRight className="size-3.5 -translate-x-1 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" />
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  {p.blurb}
                </span>
              </span>
            </button>
          ))}
        </div>

        {/* Escape hatch — never remove a path, just stop leading with it. */}
        <div className="text-center">
          <button
            type="button"
            onClick={() => {
              setPersonaId("other");
              setShowAllFields(true);
            }}
            className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            None of these — I&apos;ll fill in the full form
          </button>
        </div>
      </div>
    );
  }

  /* ── Step 1: three questions ─────────────────────────────────────────── */
  return (
    <div className="flex w-full max-w-2xl flex-col gap-4">
      <button
        type="button"
        onClick={() => {
          setPersonaId(null);
          setShowAllFields(false);
        }}
        className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-3" />
        Change
      </button>

      <Card>
        <CardHeader>
          <CardTitle>Three quick questions</CardTitle>
          <CardDescription>
            {personaId === "other"
              ? "Everything below is used to build your marketing plan."
              : `Great — we've set you up as ${persona?.title.toLowerCase()}. Fill these in and you're done.`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Q1 */}
            <div className="space-y-2">
              <Label htmlFor="businessName">
                <span className="text-muted-foreground">1. </span>
                What&apos;s your business called?
              </Label>
              <Input
                id="businessName"
                value={form.businessName}
                onChange={(e) => update("businessName", e.target.value)}
                placeholder="Acme Coffee"
                autoFocus
              />
              {errors.businessName && (
                <p className="text-xs text-destructive">{errors.businessName}</p>
              )}
            </div>

            {/* Q2 */}
            <div className="space-y-2">
              <Label htmlFor="primaryProduct">
                <span className="text-muted-foreground">2. </span>
                {persona?.sells ?? "What do you sell?"}
              </Label>
              <Input
                id="primaryProduct"
                value={form.productsServices[0] ?? ""}
                onChange={(e) => handleProductsChange(0, e.target.value)}
                placeholder="Specialty coffee, beans, pastries"
              />
              {errors.productsServices && (
                <p className="text-xs text-destructive">
                  {errors.productsServices}
                </p>
              )}
            </div>

            {/* Q3 — country + city, kept as one question */}
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium leading-none">
                <span className="text-muted-foreground">3. </span>
                Where are you based?
              </legend>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Input
                    id="country"
                    aria-label="Country"
                    value={form.country}
                    onChange={(e) => update("country", e.target.value)}
                    placeholder="Country"
                  />
                  {errors.country && (
                    <p className="text-xs text-destructive">{errors.country}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <Input
                    id="city"
                    aria-label="City"
                    value={form.city}
                    onChange={(e) => update("city", e.target.value)}
                    placeholder="City"
                  />
                  {errors.city && (
                    <p className="text-xs text-destructive">{errors.city}</p>
                  )}
                </div>
              </div>
            </fieldset>

            {/* Optional */}
            <div className="space-y-2">
              <Label htmlFor="websiteUrl">
                <span className="text-muted-foreground">Optional. </span>
                Your website or channel link
              </Label>
              <Input
                id="websiteUrl"
                type="url"
                value={form.websiteUrl}
                onChange={(e) => update("websiteUrl", e.target.value)}
                placeholder="https://…"
              />
              {errors.websiteUrl && (
                <p className="text-xs text-destructive">{errors.websiteUrl}</p>
              )}
              <p className="text-xs text-muted-foreground">
                We&apos;ll read it to fill in the rest, so you don&apos;t have to.
              </p>
            </div>

            {/* ── The full form, unchanged, behind a disclosure ──────────── */}
            <div className="rounded-xl border border-dashed border-border">
              <button
                type="button"
                onClick={() => setShowAllFields((v) => !v)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-medium"
              >
                <span className="text-muted-foreground">
                  Show all details and fine-tune everything
                </span>
                <ChevronDown
                  className={cn(
                    "size-4 shrink-0 text-muted-foreground transition-transform",
                    showAllFields && "rotate-180",
                  )}
                />
              </button>

              {showAllFields && (
                <div className="space-y-6 border-t border-border px-4 pb-5 pt-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="industry">Industry</Label>
                      <Input
                        id="industry"
                        value={form.industry}
                        onChange={(e) => update("industry", e.target.value)}
                        placeholder="E-commerce, SaaS, Restaurant…"
                      />
                      {errors.industry && (
                        <p className="text-xs text-destructive">{errors.industry}</p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="businessDescription">
                        Business Description
                      </Label>
                      <Textarea
                        id="businessDescription"
                        value={form.businessDescription}
                        onChange={(e) =>
                          update("businessDescription", e.target.value)
                        }
                        placeholder="What does your business do?"
                        rows={2}
                      />
                      {errors.businessDescription && (
                        <p className="text-xs text-destructive">
                          {errors.businessDescription}
                        </p>
                      )}
                    </div>

                    <div className="space-y-2 sm:col-span-2">
                      <Label>All products / services</Label>
                      <div className="space-y-2">
                        {form.productsServices.map((product, index) => (
                          <div key={index} className="flex gap-2">
                            <Input
                              value={product}
                              onChange={(e) =>
                                handleProductsChange(index, e.target.value)
                              }
                              placeholder={`Product/service ${index + 1}`}
                            />
                            {form.productsServices.length > 1 && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => removeProduct(index)}
                                aria-label="Remove product"
                              >
                                ×
                              </Button>
                            )}
                          </div>
                        ))}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={addProduct}
                        >
                          + Add product
                        </Button>
                      </div>
                      {errors.productsServices && (
                        <p className="text-xs text-destructive">
                          {errors.productsServices}
                        </p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="pricingModel">Pricing Model</Label>
                      <Select
                        id="pricingModel"
                        value={form.pricingModel}
                        onChange={(e) =>
                          update(
                            "pricingModel",
                            e.target.value as BusinessInfo["pricingModel"],
                          )
                        }
                      >
                        {pricingModelOptions.map((option) => (
                          <option key={option} value={option} className="bg-popover">
                            {option.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                          </option>
                        ))}
                      </Select>
                      {errors.pricingModel && (
                        <p className="text-xs text-destructive">{errors.pricingModel}</p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="currency">Currency</Label>
                      <Select
                        id="currency"
                        value={form.currency}
                        onChange={(e) =>
                          update(
                            "currency",
                            e.target.value as BusinessInfo["currency"],
                          )
                        }
                      >
                        {currencyOptions.map((currency) => (
                          <option key={currency} value={currency} className="bg-popover">
                            {currency}
                          </option>
                        ))}
                      </Select>
                      {errors.currency && (
                        <p className="text-xs text-destructive">{errors.currency}</p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="businessSize">Business Size</Label>
                      <Select
                        id="businessSize"
                        value={form.businessSize}
                        onChange={(e) =>
                          update(
                            "businessSize",
                            e.target.value as BusinessInfo["businessSize"],
                          )
                        }
                      >
                        {businessSizeOptions.map((option) => (
                          <option key={option} value={option} className="bg-popover">
                            {option.toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                          </option>
                        ))}
                      </Select>
                      {errors.businessSize && (
                        <p className="text-xs text-destructive">{errors.businessSize}</p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="employeeCount">Employee Count</Label>
                      <Input
                        id="employeeCount"
                        type="number"
                        min={0}
                        value={form.employeeCount === 0 ? "" : form.employeeCount}
                        onChange={(e) =>
                          update("employeeCount", Number(e.target.value))
                        }
                        placeholder="0"
                      />
                      {errors.employeeCount && (
                        <p className="text-xs text-destructive">{errors.employeeCount}</p>
                      )}
                    </div>

                    <div className="space-y-2 sm:col-span-2">
                      <Label>Business Model</Label>
                      <RadioGroup
                        value={form.businessModel}
                        onValueChange={(value) =>
                          update(
                            "businessModel",
                            value as BusinessInfo["businessModel"],
                          )
                        }
                        className="gap-2"
                      >
                        <RadioGroupItem value="B2B" />
                        <RadioGroupItem value="B2C" />
                        <RadioGroupItem value="B2B2C" />
                      </RadioGroup>
                      {errors.businessModel && (
                        <p className="text-xs text-destructive">{errors.businessModel}</p>
                      )}
                    </div>

                    <div className="space-y-2 sm:col-span-2">
                      <Label>Presence</Label>
                      <RadioGroup
                        value={form.presenceType}
                        onValueChange={(value) =>
                          update(
                            "presenceType",
                            value as BusinessInfo["presenceType"],
                          )
                        }
                        className="gap-2"
                      >
                        <RadioGroupItem value="ONLINE" />
                        <RadioGroupItem value="PHYSICAL" />
                        <RadioGroupItem value="BOTH" />
                      </RadioGroup>
                      {errors.presenceType && (
                        <p className="text-xs text-destructive">{errors.presenceType}</p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between">
              <Button
                type="button"
                variant="ghost"
                onClick={skip}
                className="text-muted-foreground hover:text-foreground"
                title="You can complete onboarding later from the overview page"
              >
                Skip for now
              </Button>
              <Button type="submit" size="lg">
                Continue
                <ArrowRight />
              </Button>
            </div>

            <p className="text-center text-xs text-muted-foreground">
              Step 1 of 2 · next you pick your goal
            </p>
          </form>
        </CardContent>
      </Card>

      {/* The AI interview stays offered, never forced. */}
      <Card className="border-dashed">
        <CardContent className="flex flex-col items-start justify-between gap-3 py-4 sm:flex-row sm:items-center">
          <div className="text-sm text-muted-foreground">
            Prefer a conversation? Our AI interviewer asks one question at a time
            and builds your Business Brain as you chat.
          </div>
          <Link
            href="/interview"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Start AI interview
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
