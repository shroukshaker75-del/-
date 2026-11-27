import {
  capPromptText,
  sanitizePromptArray,
  sanitizePromptField,
} from "../prompt-utils";
import { TYPE_GUIDANCE, TONE_GUIDANCE, TYPE_LABELS, TONE_LABELS } from "./catalog";

// ─── Content prompt builders (Features 12 + 13) ───────────────────────────────
// Content here is promptware, not logic: it shapes the LLM's answer. The
// engines in engine.ts own all validation afterwards — every constraint stated
// below (pillar names, lengths, requested types) is enforced by the Zod
// refinements, trust but verify.

export const COPYWRITER_SYSTEM_PROMPT =
  "You are a senior copywriter with 15+ years of experience writing " +
  "marketing content for small and medium businesses. You write BOTTOM-UP " +
  "from evidence: the approved marketing strategy's content pillars, the " +
  "brand book's voice and tone, and customer personas — never from generic " +
  "playbooks. Every asset must cite the evidence behind it. Never say " +
  "'it's popular' — say WHO this reaches, WHICH strategy pillar it serves " +
  "and WHAT the business's own evidence shows. You invent nothing: pillars " +
  "come only from the provided strategy. BREVITY IS MANDATORY: every `why` " +
  "is 1-3 sentences; every `hook` is one line under 120 characters; every " +
  "`body` is only as long as the format requires.";

/** Every evidence layer the copy is written from, sanitized + capped. */
export interface ContentPromptLayers {
  brain?: unknown;
  strategy?: unknown;
  personas?: unknown;
  brandBook?: unknown;
  history?: unknown;
  /** Products/services the copy can anchor on (name + description). */
  products?: unknown;
  warnings?: string[];
  /** What to write — the campaign brief or message. */
  brief: string;
  /** Optional focus product/service name. */
  productName?: string;
  /** Which type (generator) to run — single-asset mode. */
  type: string;
  /** Which tone shapes the voice. */
  tone: string;
  /** Pillar names from the approved strategy (exact strings). */
  pillars: string[];
}

/** Human-readable label for a catalog type (raw enum token as fallback). */
function typeLabel(type: string): string {
  return TYPE_LABELS[type as keyof typeof TYPE_LABELS] ?? type;
}

/** Human-readable label for a catalog tone (raw enum token as fallback). */
function toneLabel(tone: string): string {
  return TONE_LABELS[tone as keyof typeof TONE_LABELS] ?? tone;
}

// ─── Shared evidence block (single-asset, factory, and variants) ─────────────
// These three builders all open with the SAME evidence stack — brain, strategy,
// products, personas, brand book, history, warnings — in the same order. That
// block is the single biggest token cost in the content feature (~1.4k tokens
// against a realistic workspace), and when it was written three times it was
// also three chances for the three prompts to drift apart: the copy a user gets
// from /api/content could silently stop matching the copy they get from
// /api/content/batch. One builder, three callers.

/** The evidence + brief fields every builder shares, with or without `type`. */
type SharedPromptLayers = Omit<ContentPromptLayers, "type">;

function buildEvidenceSections(layers: SharedPromptLayers): string[] {
  const sections: string[] = [
    "=== BUSINESS CONTEXT (from the Business Brain) ===",
    serializeBrain(layers.brain),
    "",
    "=== APPROVED MARKETING STRATEGY (every asset maps onto this) ===",
    serializeStrategy(layers.strategy),
    "",
  ];

  if (Array.isArray(layers.products) && layers.products.length > 0) {
    sections.push(
      "=== PRODUCTS / SERVICES (from the Business Brain) ===",
      serializeProducts(layers.products),
      "",
    );
  }
  if (Array.isArray(layers.personas) && layers.personas.length > 0) {
    sections.push(
      "=== CUSTOMER PERSONAS (who this copy must reach) ===",
      serializePersonas(layers.personas),
      "",
    );
  }
  if (layers.brandBook) {
    sections.push(
      "=== APPROVED BRAND BOOK (voice/tone is the base layer) ===",
      serializeBrandBook(layers.brandBook),
      "",
    );
  }
  if (Array.isArray(layers.history) && layers.history.length > 0) {
    sections.push(
      "=== MARKETING HISTORY (what was run before, with metrics) ===",
      serializeHistory(layers.history),
      "",
    );
  }
  if (layers.warnings && layers.warnings.length > 0) {
    sections.push(
      "=== PREREQUISITE WARNINGS (account for these gaps) ===",
      layers.warnings.map((w) => `- ${w}`).join("\n"),
      "",
    );
  }

  return sections;
}

/** The brief plus the product-focus clauses, shared by all three builders. */
function buildBriefLines(layers: SharedPromptLayers): {
  brief: string;
  productLine: string;
  focusLine: string;
} {
  const brief = capPromptText(sanitizePromptField(layers.brief) ?? "", 2000);
  const productName = capPromptText(sanitizePromptField(layers.productName) ?? "", 120);
  return {
    brief,
    productLine: productName ? ` The product/service in focus is "${productName}".` : "",
    focusLine: productName
      ? ` Focus on the product: ${productName} — use its facts above when present.`
      : "",
  };
}

/** Factory variant: same evidence layers, but a type SET instead of one type. */
export interface ContentFactoryPromptLayers extends Omit<ContentPromptLayers, "type"> {
  /** Which types (generators) to run — one asset each. */
  types: string[];
}

// ─── Single-asset prompt (Feature 13's specialized generators) ────────────────

export function buildContentPrompt(layers: ContentPromptLayers): string {
  const { brief, productLine, focusLine } = buildBriefLines(layers);

  const sections: string[] = [
    `Write one ${typeLabel(layers.type)} asset in a ${toneLabel(layers.tone)} tone.`,
    "",
    ...buildEvidenceSections(layers),
  ];

  sections.push(
    "=== THE BRIEF ===",
    `${brief}${productLine}`,
    "",
    "=== YOUR TASK ===",
    `Write ONE ${typeLabel(layers.type)} asset from the brief above.${focusLine}`,
    `The asset's "body" must contain: ${TYPE_GUIDANCE[layers.type as keyof typeof TYPE_GUIDANCE] ?? "type-appropriate marketing copy"}.`,
    `Tone: ${layers.tone}${TONE_GUIDANCE[layers.tone as keyof typeof TONE_GUIDANCE] ? ` — ${TONE_GUIDANCE[layers.tone as keyof typeof TONE_GUIDANCE]}` : ""}. The brand book's voice (above) is the base layer this tone modulates.`,
    `- The asset's "pillar" is the EXACT pillar name from the strategy above: ${layers.pillars.join(" | ")}.`,
    "- `hook` is the scroll-stopper (max 120 chars); `body` is the copy itself (10-4000 chars);",
    "  `why` cites strategy, persona or brand-book evidence (1-3 sentences) — never 'it's popular'.",
    "- `meta` carries type-specific extras as string values (e.g. email subject, hashtag list,",
    "  CTA button text). Omit it when the type needs no extras.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences. The JSON must " +
      "have EXACTLY the keys shown below, with \"meta\" optional " +
      "(omit it when the type has no structured extras):",
    [
      "{",
      '  "asset": {',
      `    "type": "${layers.type}",`,
      `    "tone": "${layers.tone}",`,
      '    "hook": "<string, 1-120 chars>",',
      '    "body": "<string, 10-4000 chars, the copy itself>",',
      '    "why": "<string, 1-3 sentences citing evidence>",',
      '    "pillar": "<exact strategy pillar>",',
      '    "meta": { "<key>": "<value>" }',
      "  }",
      "}",
    ].join("\n"),
  );

  return sections.join("\n");
}

// ─── Factory prompt (Feature 12: one brief → many assets) ─────────────────────

export function buildContentFactoryPrompt(layers: ContentFactoryPromptLayers): string {
  const { brief, productLine, focusLine } = buildBriefLines(layers);

  const sections: string[] = [
    `Write a batch of ${layers.types.length} marketing assets, all in a ${toneLabel(layers.tone)} tone, from one campaign brief.`,
    "",
    ...buildEvidenceSections(layers),
  ];

  const typeLines = layers.types.map(
    (type, index) =>
      `${index + 1}. ${typeLabel(type)} — its "body" must contain: ${TYPE_GUIDANCE[type as keyof typeof TYPE_GUIDANCE] ?? "type-appropriate marketing copy"}.`,
  );

  sections.push(
    "=== THE BRIEF ===",
    `${brief}${productLine}`,
    "",
    "=== YOUR TASK ===",
    `Write ALL ${layers.types.length} assets below from the brief above — each asset's "type" must be the requested type, exactly once per type:${focusLine}`,
    ...typeLines,
    `Tone for every asset: ${layers.tone}${TONE_GUIDANCE[layers.tone as keyof typeof TONE_GUIDANCE] ? ` — ${TONE_GUIDANCE[layers.tone as keyof typeof TONE_GUIDANCE]}` : ""}. The brand book's voice (above) is the base layer this tone modulates.`,
    `Every asset's "pillar" is the EXACT pillar name from the strategy above: ${layers.pillars.join(" | ")}.`,
    "All assets share the campaign thread from the brief, but each stands alone —",
    "a reader who sees only one asset must get its full value.",
    "- Per asset: `hook` is the scroll-stopper (max 120 chars); `body` is the copy itself",
    "  (10-4000 chars); `why` cites strategy, persona or brand-book evidence (1-3",
    "  sentences) — never 'it's popular'; `meta` carries type-specific extras as string",
    "  values. Omit `meta` when the type needs no extras.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences. The JSON must " +
      "have EXACTLY the keys shown below, with \"meta\" optional " +
      "(omit it when the type has no structured extras):",
    [
      "{",
      '  "assets": [',
      '    { "type": "<requested type>", "tone": "' + layers.tone + '", "hook": "<string, 1-120 chars>", "body": "<string, 10-4000 chars>", "why": "<string, 1-3 sentences citing evidence>", "pillar": "<exact strategy pillar>", "meta": { "<key>": "<value>" } }',
      "  ]",
      "}",
    ].join("\n"),
  );

  return sections.join("\n");
}

// ─── Variants prompt (N distinct takes on ONE brief, in ONE call) ────────────

/** One directive per variant — the angle that must differ between them. */
export type VariantDirective = string;

export interface ContentVariantsPromptLayers extends ContentPromptLayers {
  /** One hook-angle directive per variant, index-aligned to `1..count`. */
  directives: VariantDirective[];
}

export function buildContentVariantsPrompt(layers: ContentVariantsPromptLayers): string {
  const { brief, productLine, focusLine } = buildBriefLines(layers);
  const count = layers.directives.length;

  const sections: string[] = [
    `Write ${count} DIFFERENT ${typeLabel(layers.type)} assets in a ${toneLabel(layers.tone)} tone, all from the one brief below.`,
    "",
    ...buildEvidenceSections(layers),
  ];

  const directiveLines = layers.directives.map(
    (directive, index) =>
      `Variant ${index + 1}: ${directive} Keep the same pillar, persona and tone as the brief — differentiate through the hook angle and opening, not cosmetic rewording.`,
  );

  sections.push(
    "=== THE BRIEF ===",
    `${brief}${productLine}`,
    "",
    "=== YOUR TASK ===",
    `Write ${count} variants of the SAME ${typeLabel(layers.type)} asset from the brief above.${focusLine}`,
    `The asset's "body" must contain: ${TYPE_GUIDANCE[layers.type as keyof typeof TYPE_GUIDANCE] ?? "type-appropriate marketing copy"}.`,
    `Tone: ${layers.tone}${TONE_GUIDANCE[layers.tone as keyof typeof TONE_GUIDANCE] ? ` — ${TONE_GUIDANCE[layers.tone as keyof typeof TONE_GUIDANCE]}` : ""}. The brand book's voice (above) is the base layer this tone modulates.`,
    `Every variant's "pillar" is the EXACT pillar name from the strategy above: ${layers.pillars.join(" | ")}.`,
    "",
    "MANDATORY DIFFERENTIATION — the three options must be genuinely different copy, not the same asset reworded:",
    ...directiveLines,
    "Every \"hook\" must be a different line. If two hooks could be swapped between",
    "variants without anyone noticing, that pair is a failure — rewrite them.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences. The JSON must " +
      "have EXACTLY the keys shown below, with \"meta\" optional " +
      "(omit it when the type has no structured extras):",
    [
      "{",
      '  "variants": [',
      '    { "variant": 1, "asset": { "type": "' + layers.type + '", "tone": "' + layers.tone + '", "hook": "<string, 1-120 chars>", "body": "<string, 10-4000 chars, the copy itself>", "why": "<string, 1-3 sentences citing evidence>", "pillar": "<exact strategy pillar>", "meta": { "<key>": "<value>" } } }',
      `    // ...exactly ${count} entries, each with a "variant" number 1..${count} and its own nested "asset" object`,
      "  ]",
      "}",
    ].join("\n"),
  );

  return sections.join("\n");
}

function serializeBrain(brain: unknown): string {
  if (typeof brain !== "object" || brain === null) return "(none provided)";
  const record = brain as Record<string, unknown>;
  const lines: string[] = [];
  const businessName = sanitizePromptField(record.businessName as string | undefined);
  const industry = sanitizePromptField(record.industry as string | undefined);
  const description = sanitizePromptField(record.businessDescription as string | undefined);
  const goalDesc = sanitizePromptField(record.primaryGoalDescription as string | undefined);
  const primaryGoal = sanitizePromptField(record.primaryGoal as string | undefined);
  if (businessName) lines.push(`Business name: ${businessName}`);
  if (industry) lines.push(`Industry: ${industry}`);
  if (description) lines.push(`Business description: ${description}`);
  if (primaryGoal) lines.push(`Primary goal: ${primaryGoal.replaceAll("_", " ").toLowerCase()}`);
  if (goalDesc) lines.push(`Goal detail: ${goalDesc}`);
  return lines.length > 0 ? lines.join("\n") : "(none provided)";
}

function serializeProducts(products: unknown): string {
  if (!Array.isArray(products)) return "(none)";
  const lines: string[] = [];
  for (const product of products.slice(0, 5)) {
    if (product === null || typeof product !== "object") continue;
    const p = product as Record<string, unknown>;
    const name = sanitizePromptField(p.name as string | undefined);
    if (!name) continue;
    const description = capPromptText(sanitizePromptField(p.description as string | undefined) ?? "", 200);
    lines.push(`- ${name}${description ? `: ${description}` : ""}`);
  }
  return lines.length > 0 ? lines.join("\n") : "(none)";
}

function serializeStrategy(strategy: unknown): string {
  if (typeof strategy !== "object" || strategy === null) return "(none)";
  const record = strategy as Record<string, unknown>;

  const lines: string[] = [];
  if (record.objective && typeof record.objective === "object") {
    const objective = record.objective as Record<string, unknown>;
    const statement = sanitizePromptField(objective.statement as string | undefined);
    if (statement) lines.push(`Objective: ${statement}`);
  }
  if (Array.isArray(record.channels)) {
    const channels = record.channels
      .slice(0, 8)
      .map((channel) =>
        channel && typeof channel === "object"
          ? sanitizePromptField((channel as Record<string, unknown>).channel as string | undefined)
          : null,
      )
      .filter((c): c is string => c !== null);
    if (channels.length > 0) lines.push(`Channels: ${channels.join(", ")}`);
  }
  if (Array.isArray(record.contentPillars)) {
    lines.push("Content pillars (the copy is built from these):");
    for (const pillar of record.contentPillars.slice(0, 5)) {
      if (pillar === null || typeof pillar !== "object") continue;
      const p = pillar as Record<string, unknown>;
      const name = sanitizePromptField(p.pillar as string | undefined);
      if (!name) continue;
      const description = sanitizePromptField(p.description as string | undefined) ?? "";
      const formats = sanitizePromptArray(p.formats, 5);
      const share = sanitizePromptField(p.share as string | undefined) ?? "";
      lines.push(
        `- Pillar "${name}" (share ${share}): ${description}${formats.length > 0 ? ` Formats: ${formats.join(", ")}` : ""}`,
      );
    }
  }
  if (Array.isArray(record.campaigns)) {
    const campaigns = record.campaigns
      .slice(0, 4)
      .map((campaign) =>
        campaign && typeof campaign === "object"
          ? sanitizePromptField((campaign as Record<string, unknown>).name as string | undefined)
          : null,
      )
      .filter((c): c is string => c !== null);
    if (campaigns.length > 0) lines.push(`Campaigns to weave in: ${campaigns.join(", ")}`);
  }
  return lines.length > 0 ? capPromptText(lines.join("\n"), 3500) : "(none)";
}

function serializePersonas(personas: unknown): string {
  if (!Array.isArray(personas)) return "(none)";
  const lines: string[] = [];
  for (const persona of personas.slice(0, 6)) {
    if (persona === null || typeof persona !== "object") continue;
    const p = persona as Record<string, unknown>;
    const name = sanitizePromptField(p.name as string | undefined);
    if (!name) continue;
    const parts: string[] = [];
    const pains = sanitizePromptArray(p.pains, 3);
    if (pains.length > 0) parts.push(`pains: ${pains.join(", ")}`);
    const goals = sanitizePromptArray(p.goals, 3);
    if (goals.length > 0) parts.push(`goals: ${goals.join(", ")}`);
    const platforms = sanitizePromptArray(p.platforms, 4);
    if (platforms.length > 0) parts.push(`lives on: ${platforms.join(", ")}`);
    if (typeof p.buyingBehavior === "string" && p.buyingBehavior) {
      parts.push(sanitizePromptField(p.buyingBehavior) ?? "");
    }
    lines.push(`Persona "${name}" — ${parts.join("; ")}`);
  }
  return lines.length > 0 ? lines.join("\n") : "(none)";
}

function serializeBrandBook(book: unknown): string {
  if (typeof book !== "object" || book === null) return "(none)";
  const record = book as Record<string, unknown>;
  const lines: string[] = [];
  if (typeof record.voice === "string" && record.voice) lines.push(`Voice: ${record.voice}`);
  if (typeof record.tone === "string" && record.tone) lines.push(`Tone: ${record.tone}`);
  const dos = sanitizePromptArray(record.dos, 5);
  if (dos.length > 0) lines.push(`Do: ${dos.join("; ")}`);
  const donts = sanitizePromptArray(record.donts, 5);
  if (donts.length > 0) lines.push(`Don't: ${donts.join("; ")}`);
  return lines.length > 0 ? lines.join("\n") : "(none)";
}

function serializeHistory(history: unknown): string {
  if (!Array.isArray(history)) return "(none)";
  const lines: string[] = [];
  for (const entry of history.slice(0, 6)) {
    if (entry === null || typeof entry !== "object") continue;
    const h = entry as Record<string, unknown>;
    const title = sanitizePromptField(h.title as string | undefined);
    if (!title) continue;
    const type = typeof h.type === "string" ? h.type.toLowerCase() : "campaign";
    const metrics =
      h.metrics && typeof h.metrics === "object"
        ? Object.entries(h.metrics as Record<string, unknown>)
            .map(([key, value]) => `${key}=${value}`)
            .join(", ")
        : "";
    lines.push(`${type} "${title}"${metrics ? ` (${metrics})` : ""}`);
  }
  return lines.length > 0 ? lines.join("\n") : "(none)";
}
