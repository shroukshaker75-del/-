import test from "node:test";
import assert from "node:assert/strict";
import {
  ContentCalendarError,
  runContentCalendar,
  type ContentCalendarGenerateStructuredOutput,
} from "./engine";
import { makeContentCalendarOutputSchema, type ContentCalendarSchemaContext } from "./types";
import { monthDays } from "../month";

// ─── engine.test.ts — repair pass and failure semantics ─────────────────────

const SCHEMA_CONTEXT: ContentCalendarSchemaContext = {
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

function validOutput(): { entries: Array<Record<string, string>> } {
  const days = monthDays("2026-09");
  const plan: Array<{ pillar: string; format: string }> = [
    ...Array.from({ length: 9 }, () => ({ pillar: "Education", format: "blog" })),
    ...Array.from({ length: 9 }, () => ({ pillar: "Product", format: "photo" })),
    ...Array.from({ length: 12 }, () => ({ pillar: "Social Proof", format: "testimonial" })),
  ];
  return {
    entries: days.map((date, i) => ({
      date,
      platform: SCHEMA_CONTEXT.allowedPlatforms[i % SCHEMA_CONTEXT.allowedPlatforms.length],
      pillar: plan[i].pillar,
      format: plan[i].format,
      hook: "Hook line for the entry",
      why: "Persona evidence drives this entry.",
    })),
  };
}

/** Stub gateway: returns each queued response in order (cast through unknown). */
function stubGateway(
  responses: unknown[],
): ContentCalendarGenerateStructuredOutput {
  let call = 0;
  return (<T>(_prompt: string, _schema: unknown): Promise<T> => {
    const response = responses[Math.min(call, responses.length - 1)];
    call += 1;
    return Promise.resolve(response as T);
  }) as ContentCalendarGenerateStructuredOutput;
}

/** Stub gateway that records the prompt of every call. */
function recordingGateway(
  responses: unknown[],
): { prompts: string[]; gateway: ContentCalendarGenerateStructuredOutput } {
  const prompts: string[] = [];
  let call = 0;
  const gateway = (<T>(prompt: string, _schema: unknown): Promise<T> => {
    prompts.push(prompt);
    const response = responses[Math.min(call, responses.length - 1)];
    call += 1;
    return Promise.resolve(response as T);
  }) as ContentCalendarGenerateStructuredOutput;
  return { prompts, gateway };
}

/**
 * An otherwise-valid output with an invented platform on the given indices.
 * "TikTok" is not in any allowed platform's token set, so the canonicalizer
 * leaves it alone and the membership check rejects it.
 */
function outputWithBadPlatforms(indices: number[]): { entries: Array<Record<string, string>> } {
  const output = validOutput();
  for (const i of indices) output.entries[i].platform = "TikTok";
  return output;
}

test("invalid first call is repaired by the second call", async () => {
  const result = await runContentCalendar({
    layers: {
      month: SCHEMA_CONTEXT.month,
      allowedPlatforms: SCHEMA_CONTEXT.allowedPlatforms,
    },
    schemaContext: SCHEMA_CONTEXT,
    generateStructuredOutput: stubGateway([
      { entries: "not-an-array" },
      validOutput(),
    ]),
  });

  assert.equal(result.calendar.entries.length, 30);
  assert.deepEqual(result.warnings, []);
});

/**
 * Realistic evidence layers. The whole point of the delta repair is that it
 * drops these: the original prompt has to carry the business brain, personas
 * and history to write 30 hooks, while the repair only needs the pillar /
 * platform lookup tables.
 */
const EVIDENCE_LAYERS = {
  month: SCHEMA_CONTEXT.month,
  allowedPlatforms: SCHEMA_CONTEXT.allowedPlatforms,
  brain: {
    businessName: "Northwind Coffee Roasters",
    industry: "Specialty coffee retail and subscription",
    businessDescription:
      "A specialty roaster supplying single-origin coffee to independent cafes and direct-to-consumer subscribers across the EU, with a subscription box and a wholesale programme for hospitality clients.",
    primaryGoal: "increase_revenue",
    primaryGoalDescription:
      "Grow recurring subscription revenue while keeping wholesale accounts on longer contracts.",
  },
  strategy: {
    objective: {
      statement:
        "Become the default specialty roaster for independent European cafes within three years.",
    },
    channels: SCHEMA_CONTEXT.allowedPlatforms.map((channel) => ({ channel })),
    contentPillars: SCHEMA_CONTEXT.pillars.map((p) => ({
      pillar: p.pillar,
      share: p.share,
      description: `Build authority and trust around ${p.pillar.toLowerCase()}.`,
      formats: p.formats,
    })),
    campaigns: [{ name: "Autumn Origin Series" }, { name: "Wholesale Autumn Push" }],
  },
  personas: [
    {
      name: "Ines the Café Owner",
      ageRange: "30-45",
      pains: ["inconsistent supply", "staff training on the machine"],
      goals: ["consistent quality", "margin"],
      platforms: ["Instagram", "SEO & Content Marketing"],
      buyingBehavior: "Orders weekly, negotiates on volume, loyal to a reliable supplier.",
    },
    {
      name: "Tom the Home Subscriber",
      ageRange: "25-40",
      pains: ["stale beans", "too much choice"],
      goals: ["freshness", "discoverability"],
      platforms: ["Paid Social (Meta / Instagram)"],
      buyingBehavior: "Buys on subscription, pauses easily, responds to origin storytelling.",
    },
  ],
  brandBook: {
    voice: "Warm, precise, never snobbish",
    tone: "Encouraging expert",
    dos: ["name the farm", "explain the roast"],
    donts: ["coffee snobbery", "unfalsifiable claims"],
  },
  history: [
    { type: "campaign", title: "Kenya Launch", metrics: { ctr: "3.1%", roas: "4.2" } },
    { type: "campaign", title: "Subscription Promo", metrics: { ctr: "1.8%", roas: "2.6" } },
  ],
};

test("per-entry failures are repaired by a delta pass, not a regeneration", async () => {
  const bad = outputWithBadPlatforms([2, 11, 29]);
  const { prompts, gateway } = recordingGateway([
    bad,
    // The delta repair returns only the three broken entries, by index.
    {
      entries: [2, 11, 29].map((index) => ({
        index,
        date: bad.entries[index].date,
        platform: SCHEMA_CONTEXT.allowedPlatforms[index % SCHEMA_CONTEXT.allowedPlatforms.length],
        pillar: bad.entries[index].pillar,
        format: bad.entries[index].format,
        hook: bad.entries[index].hook,
        why: bad.entries[index].why,
      })),
    },
  ]);

  const result = await runContentCalendar({
    layers: EVIDENCE_LAYERS,
    schemaContext: SCHEMA_CONTEXT,
    generateStructuredOutput: gateway,
  });

  assert.equal(prompts.length, 2);
  // The original brief carried every evidence layer…
  assert.match(prompts[0], /BUSINESS CONTEXT/);
  assert.match(prompts[0], /CUSTOMER PERSONAS/);
  assert.match(prompts[0], /APPROVED BRAND BOOK/);
  // …the repair must not re-send any of them.
  assert.doesNotMatch(prompts[1], /BUSINESS CONTEXT/);
  assert.doesNotMatch(prompts[1], /CUSTOMER PERSONAS/);
  assert.doesNotMatch(prompts[1], /APPROVED BRAND BOOK/);
  // It must be smaller than the original brief.
  assert.ok(
    prompts[1].length < prompts[0].length,
    `repair prompt (${prompts[1].length}) should be smaller than the original (${prompts[0].length})`,
  );
  // It names only the broken entries, with their problems.
  for (const index of [2, 11, 29]) assert.match(prompts[1], new RegExp(`--- entry ${index} ---`));
  assert.doesNotMatch(prompts[1], /--- entry 3 ---/);
  // Only the 3 broken entries are echoed, not the whole 30-entry calendar.
  const echoed = prompts[1].match(/^current: /gm)?.length ?? 0;
  assert.equal(
    echoed,
    3,
    `repair prompt echoed ${echoed} entries — it should echo only the 3 broken ones`,
  );
  // The untouched entries survive the merge byte-identical.
  assert.equal(result.calendar.entries.length, 30);
  assert.equal(result.calendar.entries[2].platform, SCHEMA_CONTEXT.allowedPlatforms[2]);
  assert.deepEqual(result.calendar.entries[0], bad.entries[0]);
});

test("structural failures still take the full-regeneration path", async () => {
  // Too few entries: the count issue has path ["entries"], which no per-entry
  // patch can fix, so the engine asks for the whole calendar again.
  const { prompts, gateway } = recordingGateway([
    { entries: validOutput().entries.slice(0, 20) },
    validOutput(),
  ]);

  const result = await runContentCalendar({
    layers: { month: SCHEMA_CONTEXT.month, allowedPlatforms: SCHEMA_CONTEXT.allowedPlatforms },
    schemaContext: SCHEMA_CONTEXT,
    generateStructuredOutput: gateway,
  });

  assert.equal(result.calendar.entries.length, 30);
  assert.equal(prompts.length, 2);
  // Full regeneration reuses the previous attempt but still drops the evidence.
  assert.doesNotMatch(prompts[1], /BUSINESS CONTEXT/);
  assert.match(prompts[1], /FULL corrected calendar/);
});

test("invalid output on both calls throws ContentCalendarError (after repair)", async () => {
  await assert.rejects(
    runContentCalendar({
      layers: {
        month: SCHEMA_CONTEXT.month,
        allowedPlatforms: SCHEMA_CONTEXT.allowedPlatforms,
      },
      schemaContext: SCHEMA_CONTEXT,
      generateStructuredOutput: stubGateway([
        { entries: "not-an-array" },
        { entries: "still-not-an-array" },
      ]),
    }),
    (error: unknown) => {
      assert.ok(error instanceof ContentCalendarError);
      assert.match(error.message, /after repair/);
      return true;
    },
  );
});

// Compile-time sanity: the local helper output must satisfy the real schema.
void makeContentCalendarOutputSchema(SCHEMA_CONTEXT).safeParse(validOutput());
