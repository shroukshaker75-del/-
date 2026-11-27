"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api, errorDescriptionOf } from "@/shared/http/api";
import { ErrorNotice } from "@/components/ErrorNotice";
import type { ErrorDescription } from "@/shared/errors/guidance";
import { cn } from "@/shared/utils";
import {
  businessSizeOptions,
  pricingModelOptions,
  currencyOptions,
  primaryGoalOptions,
} from "@ai-marketing-os/domain/client";

/**
 * The canonical place to edit the Business Brain's core fields after onboarding.
 *
 * Onboarding is one-time by design, so this is the only supported way to correct
 * a business name, industry, location or goal that was entered wrong. It is the
 * target of the 409 that refuses a second onboarding run — previously that 409
 * pointed at /business-brain, which is a hub of links and no editor at all,
 * which left `?force=1` (a full overwrite) as the only option.
 *
 * Products, services, audiences, brand, competitors and marketing history each
 * have their own page; duplicating them here would give two ways to edit the
 * same rows.
 */

interface ContactInfo {
  email?: string;
  phone?: string;
  whatsapp?: string;
  address?: string;
  website?: string;
}

interface Profile {
  businessName: string;
  industry: string;
  country: string;
  city: string;
  websiteUrl?: string | null;
  businessDescription?: string | null;
  contactInfo?: ContactInfo | null;
  pricingModel?: string | null;
  currency?: string | null;
  businessSize?: string | null;
  employeeCount?: number | null;
  businessModel?: string | null;
  presenceType?: string | null;
  primaryGoal?: string | null;
  primaryGoalDescription?: string | null;
  secondaryGoal?: string | null;
}

interface ProfileResponse {
  profile: Profile | null;
}

const EMPTY: Profile = {
  businessName: "",
  industry: "",
  country: "",
  city: "",
  websiteUrl: "",
  businessDescription: "",
  contactInfo: {},
};

function readContact(raw: unknown): ContactInfo {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: ContactInfo = {};
  for (const key of ["email", "phone", "whatsapp", "address", "website"] as const) {
    const value = src[key];
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

export default function BusinessProfilePage() {
  const [form, setForm] = useState<Profile>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ErrorDescription | null>(null);
  const [saved, setSaved] = useState(false);

  const set = <K extends keyof Profile>(key: K, value: Profile[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
  };

  const setContact = (key: keyof ContactInfo, value: string) => {
    setForm((prev) => ({
      ...prev,
      contactInfo: { ...(prev.contactInfo ?? {}), [key]: value },
    }));
    setSaved(false);
  };

  useEffect(() => {
    async function load() {
      try {
        const data = await api<ProfileResponse>("/business-brain/profile");
        if (data.profile) {
          const p = data.profile;
          setForm({
            businessName: p.businessName ?? "",
            industry: p.industry ?? "",
            country: p.country ?? "",
            city: p.city ?? "",
            websiteUrl: p.websiteUrl ?? "",
            businessDescription: p.businessDescription ?? "",
            contactInfo: readContact(p.contactInfo),
            pricingModel: p.pricingModel ?? null,
            currency: p.currency ?? null,
            businessSize: p.businessSize ?? null,
            employeeCount: p.employeeCount ?? null,
            businessModel: p.businessModel ?? null,
            presenceType: p.presenceType ?? null,
            primaryGoal: p.primaryGoal ?? null,
            primaryGoalDescription: p.primaryGoalDescription ?? "",
            secondaryGoal: p.secondaryGoal ?? "",
          });
        }
      } catch (err) {
        // A workspace with no brain is a real state, not a crash — ErrorNotice
        // renders BRAIN_MISSING with a link that resolves it.
        setError(
          errorDescriptionOf(err) ?? {
            code: "PROFILE_LOAD_FAILED",
            title: "Could not load your profile",
            message: err instanceof Error ? err.message : "Unknown error",
            severity: "error",
            retryable: true,
          },
        );
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const contact = form.contactInfo ?? {};
      const contactInfo: Record<string, string> = {};
      for (const key of ["email", "phone", "whatsapp", "address", "website"] as const) {
        if (contact[key]?.trim()) contactInfo[key] = contact[key]!.trim();
      }
      await api("/business-brain/profile", {
        method: "PATCH",
        body: {
          businessName: form.businessName.trim(),
          industry: form.industry.trim(),
          country: form.country.trim(),
          city: form.city.trim(),
          websiteUrl: form.websiteUrl ?? "",
          businessDescription: form.businessDescription ?? "",
          contactInfo,
          pricingModel: form.pricingModel || undefined,
          currency: form.currency || undefined,
          businessSize: form.businessSize || undefined,
          employeeCount: form.employeeCount ?? undefined,
          businessModel: form.businessModel || undefined,
          presenceType: form.presenceType || undefined,
          primaryGoal: form.primaryGoal || undefined,
          primaryGoalDescription: form.primaryGoalDescription ?? "",
          secondaryGoal: form.secondaryGoal ?? "",
        },
      });
      setSaved(true);
    } catch (err) {
      setError(
        errorDescriptionOf(err) ?? {
          code: "PROFILE_SAVE_FAILED",
          title: "Could not save your profile",
          message: err instanceof Error ? err.message : "Unknown error",
          severity: "error",
          retryable: true,
        },
      );
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Business Profile"
          description="The core details the whole platform works from. Onboarding runs once — change anything here at any time."
        />
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Loading your business profile…</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3" aria-busy="true">
            <div className="h-9 w-full animate-pulse rounded-md bg-muted" />
            <div className="h-9 w-full animate-pulse rounded-md bg-muted" />
            <div className="h-9 w-full animate-pulse rounded-md bg-muted" />
            <div className="h-20 w-full animate-pulse rounded-md bg-muted" />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Business Profile"
        description="The core details the whole platform works from. Onboarding runs once — change anything here at any time."
      />

      {error && <ErrorNotice error={error} />}

      {saved && !error && (
        <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-foreground">
          Business profile saved.
        </p>
      )}

      <form onSubmit={save} className="flex flex-col gap-6">
        {/* ─── Identity ─────────────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Business</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="businessName">Business name</Label>
              <Input
                id="businessName"
                value={form.businessName}
                onChange={(e) => set("businessName", e.target.value)}
                required
              />
            </div>
            <div>
              <Label htmlFor="industry">Industry</Label>
              <Input
                id="industry"
                value={form.industry}
                onChange={(e) => set("industry", e.target.value)}
                required
              />
            </div>
            <div>
              <Label htmlFor="businessModel">Business model</Label>
              <Select
                id="businessModel"
                value={form.businessModel ?? ""}
                onChange={(e) => set("businessModel", e.target.value || null)}
              >
                <option value="">Not set</option>
                <option value="B2B">B2B</option>
                <option value="B2C">B2C</option>
                <option value="B2B2C">B2B2C</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="country">Country</Label>
              <Input
                id="country"
                value={form.country}
                onChange={(e) => set("country", e.target.value)}
                required
              />
            </div>
            <div>
              <Label htmlFor="city">City</Label>
              <Input id="city" value={form.city} onChange={(e) => set("city", e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="presenceType">Presence</Label>
              <Select
                id="presenceType"
                value={form.presenceType ?? ""}
                onChange={(e) => set("presenceType", e.target.value || null)}
              >
                <option value="">Not set</option>
                <option value="ONLINE">Online</option>
                <option value="PHYSICAL">Physical</option>
                <option value="BOTH">Both</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="websiteUrl">Website</Label>
              <Input
                id="websiteUrl"
                type="url"
                placeholder="https://"
                value={form.websiteUrl ?? ""}
                onChange={(e) => set("websiteUrl", e.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="businessDescription">What the business does</Label>
              <Textarea
                id="businessDescription"
                rows={4}
                value={form.businessDescription ?? ""}
                onChange={(e) => set("businessDescription", e.target.value)}
                placeholder="One or two sentences the AI can work from."
              />
            </div>
          </CardContent>
        </Card>

        {/* ─── Contact ──────────────────────────────────────────────────────── */}
        <Card data-tour="business-brain-profile-contact">
          <CardHeader>
            <CardTitle className="text-base">Contact</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="contactEmail">Email</Label>
              <Input
                id="contactEmail"
                type="email"
                value={form.contactInfo?.email ?? ""}
                onChange={(e) => setContact("email", e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="contactPhone">Phone</Label>
              <Input
                id="contactPhone"
                value={form.contactInfo?.phone ?? ""}
                onChange={(e) => setContact("phone", e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="contactWhatsapp">WhatsApp</Label>
              <Input
                id="contactWhatsapp"
                value={form.contactInfo?.whatsapp ?? ""}
                onChange={(e) => setContact("whatsapp", e.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="contactAddress">Address</Label>
              <Input
                id="contactAddress"
                value={form.contactInfo?.address ?? ""}
                onChange={(e) => setContact("address", e.target.value)}
              />
            </div>
          </CardContent>
        </Card>

        {/* ─── Commercial ───────────────────────────────────────────────────── */}
        <Card data-tour="business-brain-profile-commercial">
          <CardHeader>
            <CardTitle className="text-base">Commercial</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="pricingModel">Pricing model</Label>
              <Select
                id="pricingModel"
                value={form.pricingModel ?? ""}
                onChange={(e) => set("pricingModel", e.target.value || null)}
              >
                <option value="">Not set</option>
                {pricingModelOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="currency">Currency</Label>
              <Select
                id="currency"
                value={form.currency ?? ""}
                onChange={(e) => set("currency", e.target.value || null)}
              >
                <option value="">Not set</option>
                {currencyOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="businessSize">Business size</Label>
              <Select
                id="businessSize"
                value={form.businessSize ?? ""}
                onChange={(e) => set("businessSize", e.target.value || null)}
              >
                <option value="">Not set</option>
                {businessSizeOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="employeeCount">Employee count</Label>
              <Input
                id="employeeCount"
                type="number"
                min={0}
                value={form.employeeCount ?? ""}
                onChange={(e) =>
                  set("employeeCount", e.target.value === "" ? null : Number(e.target.value))
                }
              />
            </div>
          </CardContent>
        </Card>

        {/* ─── Goals ────────────────────────────────────────────────────────── */}
        <Card data-tour="business-brain-profile-goals">
          <CardHeader>
            <CardTitle className="text-base">Goals</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="primaryGoal">Primary goal</Label>
              <Select
                id="primaryGoal"
                value={form.primaryGoal ?? ""}
                onChange={(e) => set("primaryGoal", e.target.value || null)}
              >
                <option value="">Not set</option>
                {primaryGoalOptions.map((option) => (
                  <option key={option} value={option}>
                    {option.replaceAll("_", " ").toLowerCase()}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="secondaryGoal">Secondary goal</Label>
              <Input
                id="secondaryGoal"
                value={form.secondaryGoal ?? ""}
                onChange={(e) => set("secondaryGoal", e.target.value)}
                placeholder="Optional"
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="primaryGoalDescription">How you will measure it</Label>
              <Input
                id="primaryGoalDescription"
                value={form.primaryGoalDescription ?? ""}
                onChange={(e) => set("primaryGoalDescription", e.target.value)}
                placeholder="e.g. 100 qualified leads per month"
              />
            </div>
          </CardContent>
        </Card>

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
          <Link
            href="/business-brain"
            className={cn(buttonVariants({ variant: "ghost" }), "text-muted-foreground")}
          >
            Back to Business Brain
          </Link>
        </div>
      </form>
    </div>
  );
}
