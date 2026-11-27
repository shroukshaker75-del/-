import {
  capPromptText,
  sanitizePromptArray,
  sanitizePromptField,
} from "../prompt-utils";
import { FORMAT_LABELS, VIDEO_TYPE_LABELS } from "../media/catalog";
import {
  serializeBrain,
  serializeBrandGuidelines,
  serializePersonas,
  serializeProducts,
  serializeStrategy,
} from "../media/prompt";
import { HOOK_VARIANTS, MANDATED_HOOK_TYPES } from "./pipeline-types";

// ─── Feature 16: pipeline prompt builders ────────────────────────────────────
// Mirror the content/media promptware: every prompt embeds the Brain + brand
// guidelines + approved strategy + personas/products, then the task. User text
// is sanitized + capped exactly like the other builders.

export const VIDEO_PIPELINE_SYSTEM_PROMPT =
  "You are the video director for a marketing automation engine. You write short-form marketing " +
  "scripts that hold the first two seconds, then earn the rest. Every decision cites the business " +
  "evidence you are given — never generic advice, never 'it's popular'.";

/** Same evidence layers as the media video builder, plus the pipeline brief. */
export interface VideoHookPlanLayers {
  brain?: unknown;
  brandBook?: unknown;
  strategy?: unknown;
  personas?: unknown;
  products?: unknown;
  /** The campaign/description this whole pipeline serves. */
  brief: string;
  /** Human project label. */
  name?: string;
  /** SHORT or LONG — shapes pacing and scene count. */
  format: string;
  /** The catalog video type. */
  videoType: string;
}

/** Layers for the per-variant scene-plan call. */
export interface VideoScenePlanLayers extends VideoHookPlanLayers {
  /** The variant (key/hookType/hook/full script) the scenes must enact. */
  variant: {
    key: string;
    hookType: string;
    hook: string;
    script: string;
    pillar: string;
    tone: string;
  };
}

/**
 * Builds the 4-variant hook plan prompt. States the fixed key→hookType mapping
 * verbatim and lists the exact strategy pillars so the model picks from them.
 */
export function buildHookPlanPrompt(layers: VideoHookPlanLayers): string {
  const brief = capPromptText(sanitizePromptField(layers.brief) ?? "", 2000);
  const name = capPromptText(sanitizePromptField(layers.name) ?? "", 120);
  const formatLabel = FORMAT_LABELS[layers.format as keyof typeof FORMAT_LABELS] ?? layers.format;
  const videoLabel =
    VIDEO_TYPE_LABELS[layers.videoType as keyof typeof VIDEO_TYPE_LABELS] ?? layers.videoType;
  const pillars = strategyPillars(layers.strategy);

  const variantRules = HOOK_VARIANTS.map(
    (v) => `- "${v.key}" — hookType "${v.hookType}": ${hookTypeDirective(v.hookType)}`,
  ).join("\n");

  const sections: string[] = [
    "=== BUSINESS CONTEXT (from the Business Brain) ===",
    serializeBrain(layers.brain),
    "",
    "=== BRAND GUIDELINES (every script follows this voice) ===",
    serializeBrandGuidelines(layers.brandBook),
    "",
    "=== MARKETING STRATEGY ===",
    serializeStrategy(layers.strategy),
    "",
  ];

  if (Array.isArray(layers.personas) && layers.personas.length > 0) {
    sections.push(
      "=== CUSTOMER PERSONAS (who these videos must reach) ===",
      serializePersonas(layers.personas),
      "",
    );
  }
  if (Array.isArray(layers.products) && layers.products.length > 0) {
    sections.push(
      "=== PRODUCTS / SERVICES (from the Business Brain) ===",
      serializeProducts(layers.products),
      "",
    );
  }

  sections.push(
    "=== YOUR TASK ===",
    `Write the campaign "video scripts" for a ${formatLabel} ${videoLabel} video, from this brief:`,
    `Brief: ${brief}`,
    name ? `Project: ${name}` : "",
    "",
    `Produce EXACTLY 4 hook variants — one per key, each with a FULL read-aloud script (${formatShape(layers.format)}). The key→hookType mapping is FIXED:`,
    variantRules,
    "",
    `For every variant, the "pillar" field MUST be one of these exact strategy pillars (verbatim, do not paraphrase): ${pillars.length > 0 ? pillars.join(" | ") : "(no strategy pillars available — use the brief's core topic as the pillar)"}`,
    "",
    "STRICT JSON shape:",
    '{ "variants": [ { "key": "a"|"b"|"c"|"d", "hookType": "emotional"|"curiosity"|"controversial"|"educational", "hook": "≤120 chars", "script": "full read-aloud script 10-4000 chars", "rationale": "why this angle works for THIS business ≤300 chars", "pillar": "exact strategy pillar", "tone": "one of the 8 content tones" } ] }',
    "The four hooks are four DISTINCT angles on the same brief. The script is meant to be narrated, with strong first-line hooks and a clear payoff.",
  );

  return sections.filter(Boolean).join("\n");
}

/** Builds the scene-plan prompt for one variant + its script. */
export function buildScenePlanPrompt(layers: VideoScenePlanLayers): string {
  const variant = layers.variant;
  const brief = capPromptText(sanitizePromptField(layers.brief) ?? "", 2000);
  const formatLabel = FORMAT_LABELS[layers.format as keyof typeof FORMAT_LABELS] ?? layers.format;
  const videoLabel =
    VIDEO_TYPE_LABELS[layers.videoType as keyof typeof VIDEO_TYPE_LABELS] ?? layers.videoType;
  const ruleDuration = formatRuleDuration(layers.format);

  const sections: string[] = [
    "=== BUSINESS CONTEXT (from the Business Brain) ===",
    serializeBrain(layers.brain),
    "",
    "=== BRAND GUIDELINES (visual equivalents of the brand voice) ===",
    serializeBrandGuidelines(layers.brandBook),
    "",
    "=== CUSTOMER PERSONAS ===",
    serializePersonas(layers.personas),
    "",
  ];

  sections.push(
    "=== YOUR TASK ===",
    `Break this variant's script into a shot-per-scene plan for a ${formatLabel} ${videoLabel} video (max ${ruleDuration}s).`,
    `Brief: ${brief}`,
    `Variant "${variant.key}" (${variant.hookType}):`,
    `Hook: ${capPromptText(sanitizePromptField(variant.hook) ?? "", 120)}`,
    `Script: ${capPromptText(sanitizePromptField(variant.script) ?? "", 4000)}`,
    `Strategy pillar: ${capPromptText(sanitizePromptField(variant.pillar) ?? "", 120)}`,
    "",
    "Produce 3-8 scenes that together tell the whole script. For each scene give:",
    "- index (0-based order), title (≤60 chars), durationSeconds (sum ≈ the video length),",
    "- visual (what is on screen: subject, action, composition),",
    "- narration (the exact words spoken over this scene, sliced from the script),",
    "- caption (on-screen caption text, ≤120 chars — should be short and bold for social feeds),",
    "- onScreenText (optional extra overlay: brand name, stat, CTA — ≤120 chars).",
    "",
    "Captions and onScreenText will be burned/overlaid on the final video — write them so they read naturally at a glance.",
    "",
    "STRICT JSON shape:",
    '{ "scenes": [ { "index": 0, "title": "…", "durationSeconds": 2, "visual": "…", "narration": "…", "caption": "…", "onScreenText": "…" } ] }',
  );

  return sections.filter(Boolean).join("\n");
}

/** Exact strategy pillar names (defensively parsed, for the membership rule). */
function strategyPillars(strategy: unknown): string[] {
  if (typeof strategy !== "object" || strategy === null) return [];
  const record = strategy as Record<string, unknown>;
  if (!Array.isArray(record.contentPillars)) return [];
  const pillars: string[] = [];
  for (const pillar of record.contentPillars.slice(0, 5)) {
    if (pillar === null || typeof pillar !== "object") continue;
    const name = sanitizePromptField((pillar as Record<string, unknown>).pillar as string | undefined);
    if (name) pillars.push(name);
  }
  return pillars;
}

function hookTypeDirective(hookType: string): string {
  switch (hookType) {
    case "emotional":
      return "pull on a specific felt pain or joy this audience knows intimately";
    case "curiosity":
      return "open a question the audience can't help but close";
    case "controversial":
      return "take a confident, slightly provocative stance this audience will argue with or rally behind";
    case "educational":
      return "promise a specific, useful how-to payoff";
    default:
      return "a scroll-stopping angle";
  }
}

function formatShape(format: string): string {
  return format === "LONG" ? "~30s, horizontal pacing" : "~8s, tight vertical pacing";
}

function formatRuleDuration(format: string): number {
  return format === "LONG" ? 30 : 8;
}