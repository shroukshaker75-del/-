"use client";

import { useState } from "react";

export const MARKETING_HISTORY_TYPES = ["CAMPAIGN", "AD", "CONTENT", "EMAIL"] as const;

export interface MarketingHistoryFormState {
  type: (typeof MARKETING_HISTORY_TYPES)[number];
  title: string;
  description: string;
  ctr: string;
  cpc: string;
  cpa: string;
  roas: string;
  conversions: string;
  revenue: string;
  startedAt: string;
  endedAt: string;
}

export const emptyMarketingHistoryForm: MarketingHistoryFormState = {
  type: "CAMPAIGN",
  title: "",
  description: "",
  ctr: "",
  cpc: "",
  cpa: "",
  roas: "",
  conversions: "",
  revenue: "",
  startedAt: "",
  endedAt: "",
};

export function toMarketingHistoryPayload(form: MarketingHistoryFormState) {
  const metrics: Record<string, number> = {};
  if (form.ctr) metrics.ctr = Number(form.ctr);
  if (form.cpc) metrics.cpc = Number(form.cpc);
  if (form.cpa) metrics.cpa = Number(form.cpa);
  if (form.roas) metrics.roas = Number(form.roas);
  if (form.conversions) metrics.conversions = Number(form.conversions);
  if (form.revenue) metrics.revenue = Number(form.revenue);

  return {
    type: form.type,
    title: form.title,
    description: form.description,
    metrics: Object.keys(metrics).length > 0 ? metrics : undefined,
    startedAt: form.startedAt ? new Date(form.startedAt).toISOString() : undefined,
    endedAt: form.endedAt ? new Date(form.endedAt).toISOString() : undefined,
  };
}

export function useMarketingHistoryForm(
  onSubmit: (body: ReturnType<typeof toMarketingHistoryPayload>) => Promise<void>,
) {
  const [form, setForm] = useState<MarketingHistoryFormState>(emptyMarketingHistoryForm);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set =
    (key: keyof MarketingHistoryFormState) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit(toMarketingHistoryPayload(form));
      setForm(emptyMarketingHistoryForm);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit record");
    } finally {
      setSubmitting(false);
    }
  }

  return { form, set, submitting, error, handleSubmit };
}
