import test from "node:test";
import assert from "node:assert/strict";
import { makeContentCalendarOutputSchema } from "./types";
import { monthDays } from "../month";

// ─── types.test.ts — per-request calendar schema refinement coverage ────────

const CONTEXT = {
  month: "2026-09",
  pillars: [
    { pillar: "Education", share: "30%", formats: ["blog", "reel"] },
    { pillar: "Product", share: "30%", formats: ["photo"] },
    { pillar: "Social Proof", share: "40%", formats: ["testimonial"] },
  ],
  allowedPlatforms: [
    "Paid Search (Google Ads)",
    "Paid Social (Meta / Instagram)",
    "SEO & Content Marketing",
    "Instagram",
  ],
};

interface Entry {
  date: string;
  platform: string;
  pillar: string;
  format: string;
  hook: string;
  why: string;
}

const WHY = "Persona evidence drives this entry."; // 36 chars ≥ 10
const HOOK = "Hook line for the entry";

/** Builds a valid 30-entry calendar: one entry per day, share-exact 9/9/12. */
function buildValidEntries(): Entry[] {
  const days = monthDays("2026-09");
  const plan: Array<{ pillar: string; format: string }> = [
    ...Array.from({ length: 9 }, () => ({ pillar: "Education", format: "blog" })),
    ...Array.from({ length: 9 }, () => ({ pillar: "Product", format: "photo" })),
    ...Array.from({ length: 12 }, () => ({ pillar: "Social Proof", format: "testimonial" })),
  ];
  return days.map((date, i) => ({
    date,
    platform: CONTEXT.allowedPlatforms[i % CONTEXT.allowedPlatforms.length],
    pillar: plan[i].pillar,
    format: plan[i].format,
    hook: HOOK,
    why: WHY,
  }));
}

/** Reallocates entries to hit exact per-pillar counts over a shorter month subset. */
function buildShortEntries(): Entry[] {
  const days = monthDays("2026-09").slice(0, 16);
  const plan: Array<{ pillar: string; format: string }> = [
    ...Array.from({ length: 5 }, () => ({ pillar: "Education", format: "blog" })),
    ...Array.from({ length: 5 }, () => ({ pillar: "Product", format: "photo" })),
    ...Array.from({ length: 6 }, () => ({ pillar: "Social Proof", format: "testimonial" })),
  ];
  return days.map((date, i) => ({
    date,
    platform: CONTEXT.allowedPlatforms[i % CONTEXT.allowedPlatforms.length],
    pillar: plan[i].pillar,
    format: plan[i].format,
    hook: HOOK,
    why: WHY,
  }));
}

function schema() {
  return makeContentCalendarOutputSchema({
    month: CONTEXT.month,
    pillars: CONTEXT.pillars.map((p) => ({ ...p })),
    allowedPlatforms: [...CONTEXT.allowedPlatforms],
  });
}

test("valid full-month calendar parses", () => {
  const result = schema().safeParse({ entries: buildValidEntries() });
  assert.equal(result.success, true);
});

test("moving 3 entries to another pillar (9 → 6) fails share check", () => {
  const entries = buildValidEntries();
  const education = entries.filter((e) => e.pillar === "Education").slice(0, 3);
  for (const entry of education) {
    entry.pillar = "Social Proof";
    entry.format = "testimonial";
  }
  const result = schema().safeParse({ entries });
  assert.equal(result.success, false);
});

test("moving 1 entry (9 → 8, within ±1) still passes", () => {
  const entries = buildValidEntries();
  const education = entries.find((e) => e.pillar === "Education");
  if (education) {
    education.pillar = "Social Proof";
    education.format = "testimonial";
  }
  const result = schema().safeParse({ entries });
  assert.equal(result.success, true);
});

test("duplicate date fails", () => {
  const entries = buildValidEntries();
  entries[entries.length - 1].date = entries[0].date;
  const result = schema().safeParse({ entries });
  assert.equal(result.success, false);
});

test("out-of-month date fails", () => {
  const entries = buildValidEntries();
  entries[0].date = "2026-10-04";
  const result = schema().safeParse({ entries });
  assert.equal(result.success, false);
});

test("invented platform fails", () => {
  const entries = buildValidEntries();
  entries[0].platform = "TikTok";
  const result = schema().safeParse({ entries });
  assert.equal(result.success, false);
});

test("platform paraphrase canonicalizes to the allowed platform", () => {
  const entries = buildValidEntries();
  entries[0].platform = "Meta / Instagram";
  const result = schema().safeParse({ entries });
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.entries[0].platform, "Paid Social (Meta / Instagram)");
  }
});

test("exact allowed platform passes unchanged", () => {
  const entries = buildValidEntries();
  entries[0].platform = "Instagram";
  const result = schema().safeParse({ entries });
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.entries[0].platform, "Instagram");
  }
});

test("16 entries fail the one-entry-per-day rule (even share-exact)", () => {
  const result = schema().safeParse({ entries: buildShortEntries() });
  assert.equal(result.success, false);
});

test("why longer than 400 chars fails", () => {
  const entries = buildValidEntries();
  entries[0].why = "a".repeat(401);
  const result = schema().safeParse({ entries });
  assert.equal(result.success, false);
});
