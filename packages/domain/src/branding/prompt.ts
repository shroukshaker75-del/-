import type { BrandNameTarget } from "./types";

// ─── Branding prompt builders ────────────────────────────────────────────────
// Content here is promptware, not logic. The engines in this module own all
// validation afterwards.

export const NAMING_STRATEGIST_SYSTEM_PROMPT =
  "You are a senior brand naming strategist with 15+ years of experience naming " +
  "companies, products and services. You create names that are short, memorable, " +
  "easy to pronounce and spell, legally distinctive (not descriptive), and loaded " +
  "with meaning that supports the positioning. You never suggest names that are " +
  "generic descriptions of the category. You suggest real, plausible domains and " +
  "social handles — but you never promise availability: everything is a suggestion " +
  "the user must check and register themselves.";

/**
 * Build the prompt for a brand-name generation run.
 *
 * `brain` is intentionally `unknown` (raw Prisma row). For product/service
 * targets the caller supplies a free-text `description` of what is being named.
 */
export function buildBrandNamesPrompt(
  target: BrandNameTarget,
  count: number,
  description: string | undefined,
  brain?: unknown,
  positioning?: unknown,
): string {
  const brainContext = serializeBrainContext(brain);
  const positioningContext = serializePositioning(positioning);

  const targetLine =
    target === "business"
      ? "a name for the BUSINESS as a whole"
      : `a name for a new ${target.toUpperCase()} this business is launching`;

  const sections: string[] = [
    `Generate ${count} brand name ideas for ${targetLine}.`,
    "",
    brainContext.length > 0
      ? "=== BUSINESS CONTEXT (from the Business Brain) ==="
      : "=== BUSINESS CONTEXT ===",
    brainContext.length > 0 ? brainContext : "(none provided)",
    "",
  ];

  if (description && description.trim().length > 0) {
    sections.push(
      "=== WHAT IS BEING NAMED (from the user) ===",
      description.trim(),
      "",
    );
  }

  if (positioningContext.length > 0) {
    sections.push(
      "=== APPROVED POSITIONING (names must support this) ===",
      positioningContext,
      "",
    );
  }

  sections.push(
    "=== YOUR TASK ===",
    `Create ${count} distinct name ideas. For each:`,
    "- name: short (1-3 words), memorable, easy to say and spell, NOT a generic category description.",
    "- meaning: what the name evokes and how it was constructed (roots, metaphor, wordplay).",
    "- positioning: one sentence of positioning this name supports.",
    "- domainSuggestions: 2-6 plausible domain variants (.com first, then .co/.shop/…). Informational only.",
    "- socialHandleSuggestions: 2-6 lowercase handle variants without @ (Instagram/TikTok/X style).",
    "",
    "Rules:",
    "- Never register or claim anything is available — these are suggestions to check.",
    "- Names must fit the business context and (when provided) the approved positioning.",
    "- Each idea must take a clearly different naming angle (metaphor, coined word, founder-style, evocative…).",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences. The JSON must have " +
      "EXACTLY this shape:",
    [
      "{",
      '  "names": [',
      "    {",
      '      "name": "<string>",',
      '      "meaning": "<string>",',
      '      "positioning": "<string>",',
      '      "domainSuggestions": ["<string>"],',
      '      "socialHandleSuggestions": ["<string>"]',
      "    }",
      "  ]",
      "}",
    ].join("\n"),
  );

  return sections.join("\n");
}

function serializeBrainContext(brain: unknown): string {
  if (brain === null || brain === undefined) return "";
  if (typeof brain !== "object") return "";

  const record = brain as Record<string, unknown>;
  const str = (key: string): string | null => {
    const value = record[key];
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
  };

  const lines: string[] = [];
  const businessName = str("businessName");
  const industry = str("industry");
  const businessDescription = str("businessDescription");
  const productsServices = Array.isArray(record.productsServices)
    ? record.productsServices.filter((p): p is string => typeof p === "string" && p.length > 0)
    : [];

  if (businessName) lines.push(`Business name: ${businessName}`);
  if (industry) lines.push(`Industry: ${industry}`);
  if (businessDescription) lines.push(`Business description: ${businessDescription}`);
  if (productsServices.length > 0) {
    lines.push(`Existing products/services: ${productsServices.join("; ")}`);
  }
  return lines.join("\n");
}

/** Serialize the approved positioning row so names support it. */
function serializePositioning(positioning: unknown): string {
  if (positioning === null || positioning === undefined) return "";
  if (typeof positioning !== "object") return "";

  const record = positioning as Record<string, unknown>;
  const lines: string[] = [];
  if (typeof record.uvp === "string" && record.uvp) lines.push(`UVP: ${record.uvp}`);
  if (typeof record.statement === "string" && record.statement) {
    lines.push(`Statement: ${record.statement}`);
  }
  if (Array.isArray(record.taglines)) {
    const taglines = record.taglines.filter((t): t is string => typeof t === "string" && t.length > 0);
    if (taglines.length > 0) lines.push(`Taglines: ${taglines.join(" | ")}`);
  }
  return lines.join("\n");
}

// ─── Brand Book ───────────────────────────────────────────────────────────────

export const BRAND_DESIGNER_SYSTEM_PROMPT =
  "You are a senior brand designer and art director with 15+ years of experience " +
  "building identity systems for small and medium businesses. You design complete, " +
  "coherent brand books: logo concepts (as precise creative direction, not images), " +
  "color palettes with real hex values, typography pairings, visual direction, " +
  "photography/icon/graphic styles, and written guidelines (voice, tone, do/don't, " +
  "imagery, layouts, messaging). Every choice must be grounded in the business's " +
  "facts and positioning, and must be specific enough that a designer — or a future " +
  "AI image generator — could execute it without asking questions.";

export function buildBrandBookPrompt(
  brain?: unknown,
  positioning?: unknown,
): string {
  const brainContext = serializeBrainContext(brain);
  const positioningContext = serializePositioning(positioning);

  const sections: string[] = [
    "Design a complete brand book for the following business.",
    "",
    brainContext.length > 0
      ? "=== BUSINESS CONTEXT (from the Business Brain) ==="
      : "=== BUSINESS CONTEXT ===",
    brainContext.length > 0 ? brainContext : "(none provided)",
    "",
  ];

  if (positioningContext.length > 0) {
    sections.push(
      "=== APPROVED POSITIONING (identity must express this) ===",
      positioningContext,
      "",
    );
  }

  // Existing manual brand facts inform rather than block the system.
  const brandContext = serializeBrandFacts(brain);
  if (brandContext.length > 0) {
    sections.push("=== EXISTING BRAND FACTS (respect where present) ===", brandContext, "");
  }

  sections.push(
    "=== YOUR TASK ===",
    "Produce a complete identity system:",
    "",
    "1. logoConcepts (3-4): text-based creative directions. Each has a concept name, " +
      "the symbol/mark idea + metaphor, wordmark treatment (type style, weight, spacing), " +
      "construction notes (geometry, craft cues), and usage guidance (primary, stacked, favicon).",
    "2. colorPalette (5-7): real hex values with roles (primary/secondary/accent/background/text), " +
      "evocative names, and a rationale tied to the business.",
    "3. typography: heading font + rationale, body font, availability note (prefer free/Google " +
      "fonts), and usage rules (hierarchy, weights, sizes).",
    "4. visualDirection: 2-3 sentences describing the overall look and feel.",
    "5. photographyStyle: what photos should look like (subjects, lighting, mood, composition).",
    "6. iconStyle: how icons are drawn (weight, corners, style).",
    "7. graphicStyle: supporting graphics — patterns, textures, borders, shapes.",
    "8. Guidelines: voice (how the brand speaks), tone (the attitude), dos and donts " +
      "(3-8 each, concrete and enforceable), imagery (what to always/never show), " +
      "layouts (grid/spacing/composition rules), messaging (core message hierarchy and phrasing).",
    "",
    "Rules:",
    "- Every choice must be specific to THIS business — never a generic template.",
    "- The identity must express the approved positioning when provided.",
    "- Hex values must be valid 6-digit hex codes.",
    "- Prefer free/Google fonts unless the business context justifies otherwise.",
    "",
    "Respond with STRICT JSON only. No markdown, no code fences. The JSON must have " +
      "EXACTLY this shape:",
    BRAND_BOOK_JSON_SHAPE,
  );

  return sections.join("\n");
}

const BRAND_BOOK_JSON_SHAPE = [
  "{",
  '  "logoConcepts": [ { "name": "<string>", "symbol": "<string>", "wordmark": "<string>", "construction": "<string>", "usage": "<string>" } ],',
  '  "colorPalette": [ { "role": "<string>", "name": "<string>", "hex": "#RRGGBB", "rationale": "<string>" } ],',
  '  "typography": { "headingFont": "<string>", "headingRationale": "<string>", "bodyFont": "<string>", "availability": "<string>", "usage": "<string>" },',
  '  "visualDirection": "<string>",',
  '  "photographyStyle": "<string>",',
  '  "iconStyle": "<string>",',
  '  "graphicStyle": "<string>",',
  '  "voice": "<string>",',
  '  "tone": "<string>",',
  '  "dos": ["<string>"],',
  '  "donts": ["<string>"],',
  '  "imagery": "<string>",',
  '  "layouts": "<string>",',
  '  "messaging": "<string>"',
  "}",
].join("\n");

function serializeBrandFacts(brain: unknown): string {
  if (brain === null || brain === undefined) return "";
  if (typeof brain !== "object") return "";

  const record = brain as Record<string, unknown>;
  if (!Array.isArray(record.brands)) return "";

  const lines: string[] = [];
  for (const brand of record.brands) {
    if (brand === null || typeof brand !== "object") continue;
    const b = brand as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof b.brandName === "string" && b.brandName) parts.push(`name: ${b.brandName}`);
    if (typeof b.tone === "string" && b.tone) parts.push(`tone: ${b.tone}`);
    if (typeof b.voice === "string" && b.voice) parts.push(`voice: ${b.voice}`);
    if (typeof b.tagline === "string" && b.tagline) parts.push(`tagline: ${b.tagline}`);
    if (parts.length > 0) lines.push(parts.join("; "));
  }
  return lines.join("\n");
}
