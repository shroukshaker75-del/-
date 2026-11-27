import {
  capPromptText,
  sanitizePromptArray,
  sanitizePromptField,
} from "../prompt-utils";
import {
  FORMAT_LABELS,
  IMAGE_TYPE_GUIDANCE,
  IMAGE_TYPE_LABELS,
  IMAGE_TYPE_SIZES,
  REQUIRES_SOURCE,
  VIDEO_FORMAT_RULES,
  VIDEO_TYPE_GUIDANCE,
  VIDEO_TYPE_LABELS,
} from "./catalog";

// ─── Media prompt builders (Features 14 + 15) ────────────────────────────────
// Image/video generation is promptware like the copy domain: every prompt
// embeds the Brain + BRAND GUIDELINES (the brand book's visual equivalents)
// + the approved strategy, then the per-type composition rules. User text is
// sanitized + capped exactly like content/prompt.ts.

/** Every evidence layer the media is generated from, sanitized + capped. */
export interface MediaPromptLayers {
  brain?: unknown;
  brandBook?: unknown;
  strategy?: unknown;
  personas?: unknown;
  /** Products/services the visuals can anchor on (name + description). */
  products?: unknown;
  /** Which image type to generate. */
  type: string;
  /** What to render (required for graphics, optional extra direction for photos). */
  brief?: string;
  /** Optional user-supplied creative direction appended to the prompt. */
  instructions?: string;
  /** Optional focus product/service name. */
  productName?: string;
}

/** Video variant: same layers plus the requested format. */
export interface MediaVideoPromptLayers extends Omit<
  MediaPromptLayers,
  "type"
> {
  /** Which video type to generate. */
  type: string;
  /** SHORT (vertical) or LONG (horizontal). */
  format: string;
}

/** Human-readable label for an image type (raw enum token as fallback). */
function imageTypeLabel(type: string): string {
  return IMAGE_TYPE_LABELS[type as keyof typeof IMAGE_TYPE_LABELS] ?? type;
}

/** Human-readable label for a video type (raw enum token as fallback). */
function videoTypeLabel(type: string): string {
  return VIDEO_TYPE_LABELS[type as keyof typeof VIDEO_TYPE_LABELS] ?? type;
}

// ─── Image prompt ────────────────────────────────────────────────────────────

export function buildImagePrompt(layers: MediaPromptLayers): string {
  const brief = capPromptText(sanitizePromptField(layers.brief) ?? "", 2000);
  const instructions = capPromptText(
    sanitizePromptField(layers.instructions) ?? "",
    500,
  );
  const productName = capPromptText(
    sanitizePromptField(layers.productName) ?? "",
    120,
  );
  const type = layers.type as keyof typeof IMAGE_TYPE_GUIDANCE;
  const size = IMAGE_TYPE_SIZES[type];
  const isPhotoType =
    REQUIRES_SOURCE[layers.type as keyof typeof REQUIRES_SOURCE] === true;

  const sections: string[] = [
    `Generate one ${imageTypeLabel(layers.type)} image.`,
    "",
    "=== BUSINESS CONTEXT (from the Business Brain) ===",
    serializeBrain(layers.brain),
    "",
    "=== BRAND GUIDELINES (every image follows this) ===",
    serializeBrandGuidelines(layers.brandBook),
    "",
    "=== MARKETING STRATEGY ===",
    serializeStrategy(layers.strategy),
    "",
  ];

  if (Array.isArray(layers.personas) && layers.personas.length > 0) {
    sections.push(
      "=== CUSTOMER PERSONAS (who this image must reach) ===",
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

  const taskLines: string[] = [
    "=== YOUR TASK ===",
    `Generate ONE ${imageTypeLabel(layers.type)} image.`,
    `Composition: ${IMAGE_TYPE_GUIDANCE[type] ?? "type-appropriate commercial image"}.`,
  ];
  if (size) {
    taskLines.push(`Aspect ratio ${size.aspectRatio}, size ${size.size}.`);
  }
  if (isPhotoType) {
    taskLines.push(
      "A reference product photo is attached. THE PRODUCT MUST STAY IDENTICAL: keep its exact shape, proportions, colors, materials, labels, packaging and branding. Do not redesign the product, change its colors, add or remove labels, replace it with a different product, or ignore the reference.",
    );
  }
  if (instructions) {
    taskLines.push(`User instructions for this image: ${instructions}`);
  }
  if (brief) {
    taskLines.push(`Brief: ${brief}`);
  }
  if (productName) {
    taskLines.push(`Product/service in focus: ${productName}`);
  }
  sections.push(...taskLines);

  return sections.join("\n");
}

// ─── Render prompt ───────────────────────────────────────────────────────────
// Diffusion models (FLUX.1 Schnell etc.) draw what the *natural-language
// foreground* says — a long document with "=== SECTION ===" headers and
// strategy bloat dilutes the actual instruction. buildRenderPrompt therefore
// emits a short, focused scene directive + the product-fidelity rule. The full
// evidence document (buildImagePrompt) still exists for auditing/trace, but
// this is what is actually sent to the model.

/**
 * Product anchor for the render prompt. Photo types always want a product
 * (the user's pick first, else the brain's first product — the reference
 * image is that product). Graphic types get the product only when the user
 * explicitly named one — never auto-inject from the brain, or a pure prompt
 * like "NEW DROP" narrates around a product the creator never asked for.
 */
function renderProduct(
  layers: MediaPromptLayers,
  isPhotoType: boolean,
): string | null {
  const productName = sanitizePromptField(layers.productName) ?? null;
  if (productName) return productName;
  if (!isPhotoType) return null;
  if (Array.isArray(layers.products) && layers.products.length > 0) {
    const first = layers.products[0] as
      Record<string, unknown> | null | undefined;
    if (first && typeof first === "object") {
      const name =
        sanitizePromptField(first.name as string | undefined) ?? null;
      if (name) return name;
    }
  }
  return null;
}

export function buildRenderPrompt(layers: MediaPromptLayers): string {
  const brief = capPromptText(sanitizePromptField(layers.brief) ?? "", 2000);
  const instructions = capPromptText(
    sanitizePromptField(layers.instructions) ?? "",
    500,
  );
  const type = layers.type as keyof typeof IMAGE_TYPE_GUIDANCE;
  const isPhotoType =
    REQUIRES_SOURCE[layers.type as keyof typeof REQUIRES_SOURCE] === true;
  const product = renderProduct(layers, isPhotoType);
  const style = renderStyleHint(layers.brandBook);

  const lines: string[] = [];

  if (product) {
    lines.push(
      `Generate a ${imageTypeLabel(layers.type)} image of "${product}".`,
    );
  } else {
    lines.push(`Generate a ${imageTypeLabel(layers.type)} image.`);
  }

  if (isPhotoType) {
    lines.push(
      "A reference photo of the product is attached. THE PRODUCT MUST STAY IDENTICAL — keep its exact shape, proportions, colors, materials, labels, packaging and branding. Do not redesign the product, change its colors, add or remove labels, or replace it with a different product. Only the scene around it (background, environment, lighting, camera angle, props, styling) may change.",
    );
  }

  if (instructions) {
    lines.push(`Scene instructions: ${instructions}`);
  } else if (isPhotoType || brief) {
    const scene = isPhotoType
      ? brief || (IMAGE_TYPE_GUIDANCE[type] ?? "commercial product photography")
      : brief;
    lines.push(`Scene: ${scene}`);
  }

  if (style) {
    lines.push(`Style: ${style}`);
  }

  return lines.join(" ");
}

/** Short style hint from the brand book (visual direction / photography style). */
function renderStyleHint(book: unknown): string | null {
  if (typeof book !== "object" || book === null) return null;
  const record = book as Record<string, unknown>;
  const parts: string[] = [];
  const visual = sanitizePromptField(
    record.visualDirection as string | undefined,
  );
  const photo = sanitizePromptField(
    record.photographyStyle as string | undefined,
  );
  const graphic = sanitizePromptField(
    record.graphicStyle as string | undefined,
  );
  if (visual) parts.push(visual);
  if (photo) parts.push(photo);
  if (graphic) parts.push(graphic);
  return parts.length > 0 ? capPromptText(parts.join(". "), 300) : null;
}

// ─── Video prompt ────────────────────────────────────────────────────────────

export function buildVideoPrompt(layers: MediaVideoPromptLayers): string {
  const brief = capPromptText(sanitizePromptField(layers.brief) ?? "", 2000);
  const productName = capPromptText(
    sanitizePromptField(layers.productName) ?? "",
    120,
  );
  const type = layers.type as keyof typeof VIDEO_TYPE_GUIDANCE;
  const format = layers.format as keyof typeof VIDEO_FORMAT_RULES;
  // Defensive: an unknown format falls back to SHORT instead of crashing on
  // an undefined rule lookup (the image builder guards its lookups the same way).
  const rules = VIDEO_FORMAT_RULES[format] ?? VIDEO_FORMAT_RULES.SHORT;
  const formatLabel = FORMAT_LABELS[format] ?? format;

  const sections: string[] = [
    `Generate one ${videoTypeLabel(layers.type)} video.`,
    "",
    "=== BUSINESS CONTEXT (from the Business Brain) ===",
    serializeBrain(layers.brain),
    "",
    "=== BRAND GUIDELINES (every video follows this) ===",
    serializeBrandGuidelines(layers.brandBook),
    "",
    "=== MARKETING STRATEGY ===",
    serializeStrategy(layers.strategy),
    "",
  ];

  if (Array.isArray(layers.personas) && layers.personas.length > 0) {
    sections.push(
      "=== CUSTOMER PERSONAS (who this video must reach) ===",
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

  const taskLines: string[] = [
    "=== YOUR TASK ===",
    `Generate ONE ${formatLabel} video (${rules.durationSeconds}s, ${rules.aspectRatio}).`,
    `Approach: ${VIDEO_TYPE_GUIDANCE[type] ?? "type-appropriate marketing video"}.`,
    `Brief: ${brief}`,
  ];
  if (productName) {
    taskLines.push(`Product/service in focus: ${productName}`);
  }
  sections.push(...taskLines);

  return sections.join("\n");
}

// ─── Evidence serializers (defensive, capped — mirrors content/prompt.ts) ────

export function serializeBrain(brain: unknown): string {
  if (typeof brain !== "object" || brain === null) return "(none provided)";
  const record = brain as Record<string, unknown>;
  const lines: string[] = [];
  const businessName = sanitizePromptField(
    record.businessName as string | undefined,
  );
  const industry = sanitizePromptField(record.industry as string | undefined);
  const description = sanitizePromptField(
    record.businessDescription as string | undefined,
  );
  const goalDesc = sanitizePromptField(
    record.primaryGoalDescription as string | undefined,
  );
  const primaryGoal = sanitizePromptField(
    record.primaryGoal as string | undefined,
  );
  if (businessName) lines.push(`Business name: ${businessName}`);
  if (industry) lines.push(`Industry: ${industry}`);
  if (description) lines.push(`Business description: ${description}`);
  if (primaryGoal)
    lines.push(
      `Primary goal: ${primaryGoal.replaceAll("_", " ").toLowerCase()}`,
    );
  if (goalDesc) lines.push(`Goal detail: ${goalDesc}`);
  return lines.length > 0 ? lines.join("\n") : "(none provided)";
}

export function serializeProducts(products: unknown): string {
  if (!Array.isArray(products)) return "(none)";
  const lines: string[] = [];
  for (const product of products.slice(0, 5)) {
    if (product === null || typeof product !== "object") continue;
    const p = product as Record<string, unknown>;
    const name = sanitizePromptField(p.name as string | undefined);
    if (!name) continue;
    const description = capPromptText(
      sanitizePromptField(p.description as string | undefined) ?? "",
      200,
    );
    lines.push(`- ${name}${description ? `: ${description}` : ""}`);
  }
  return lines.length > 0 ? lines.join("\n") : "(none)";
}

export function serializeStrategy(strategy: unknown): string {
  if (typeof strategy !== "object" || strategy === null) return "(none)";
  const record = strategy as Record<string, unknown>;

  const lines: string[] = [];
  if (record.objective && typeof record.objective === "object") {
    const objective = record.objective as Record<string, unknown>;
    const statement = sanitizePromptField(
      objective.statement as string | undefined,
    );
    if (statement) lines.push(`Objective: ${statement}`);
  }
  if (Array.isArray(record.channels)) {
    const channels = record.channels
      .slice(0, 8)
      .map((channel) =>
        channel && typeof channel === "object"
          ? sanitizePromptField(
              (channel as Record<string, unknown>).channel as
                string | undefined,
            )
          : null,
      )
      .filter((c): c is string => c !== null);
    if (channels.length > 0) lines.push(`Channels: ${channels.join(", ")}`);
  }
  if (Array.isArray(record.contentPillars)) {
    lines.push("Content pillars (the visuals are built from these):");
    for (const pillar of record.contentPillars.slice(0, 5)) {
      if (pillar === null || typeof pillar !== "object") continue;
      const p = pillar as Record<string, unknown>;
      const name = sanitizePromptField(p.pillar as string | undefined);
      if (!name) continue;
      const description =
        sanitizePromptField(p.description as string | undefined) ?? "";
      const formats = sanitizePromptArray(p.formats, 5);
      lines.push(
        `- Pillar "${name}": ${description}${formats.length > 0 ? ` Formats: ${formats.join(", ")}` : ""}`,
      );
    }
  }
  if (Array.isArray(record.campaigns)) {
    const campaigns = record.campaigns
      .slice(0, 4)
      .map((campaign) =>
        campaign && typeof campaign === "object"
          ? sanitizePromptField(
              (campaign as Record<string, unknown>).name as string | undefined,
            )
          : null,
      )
      .filter((c): c is string => c !== null);
    if (campaigns.length > 0)
      lines.push(`Campaigns to weave in: ${campaigns.join(", ")}`);
  }
  return lines.length > 0 ? capPromptText(lines.join("\n"), 3500) : "(none)";
}

export function serializePersonas(personas: unknown): string {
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

/**
 * Brand guidelines for visuals: the brand book's voice/tone/dos/donts
 * translated to composition directives — the visual equivalents of the
 * brand voice.
 */
export function serializeBrandGuidelines(book: unknown): string {
  if (typeof book !== "object" || book === null) return "(none provided)";
  const record = book as Record<string, unknown>;
  const lines: string[] = [];
  if (typeof record.voice === "string" && record.voice)
    lines.push(`Voice: ${record.voice}`);
  if (typeof record.tone === "string" && record.tone)
    lines.push(`Tone: ${record.tone}`);
  const dos = sanitizePromptArray(record.dos, 5);
  if (dos.length > 0) lines.push(`Do: ${dos.join("; ")}`);
  const donts = sanitizePromptArray(record.donts, 5);
  if (donts.length > 0) lines.push(`Don't: ${donts.join("; ")}`);
  if (typeof record.visualDirection === "string" && record.visualDirection) {
    lines.push(`Visual direction: ${record.visualDirection}`);
  }
  if (typeof record.photographyStyle === "string" && record.photographyStyle) {
    lines.push(`Photography style: ${record.photographyStyle}`);
  }
  if (typeof record.graphicStyle === "string" && record.graphicStyle) {
    lines.push(`Graphic style: ${record.graphicStyle}`);
  }
  if (typeof record.imagery === "string" && record.imagery) {
    lines.push(`Imagery: ${record.imagery}`);
  }
  if (lines.length > 0) {
    lines.push(
      "Treat the above as visual equivalents of the brand voice: apply the do's to composition and mood, avoid the don'ts in framing, styling and color choices.",
    );
  }
  return lines.length > 0
    ? capPromptText(lines.join("\n"), 1200)
    : "(none provided)";
}
