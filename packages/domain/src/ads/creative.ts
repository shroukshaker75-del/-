import { z } from "zod";
import { CreativeBundleSchema } from "./types";
import type { CreativeBundle, CreativeContext, GenerateCreatives } from "./types";

const BUNDLE_PREFIX = "ad-creative-bundle";

// ─── Feature 37: Ad creative generator ─────────────────────────────────────────
// Generates A/B/C/D copy variants for one campaign in the brand voice. Each
// variant carries a mediaPrompt describing the visual for the Image/Video
// studio to render later. CTA stays brand-safe (no invented deals or prices).

const SYSTEM = [
  "You are an award-winning direct-response copywriter for paid social and search ads.",
  "Produce distinct, credible ad variants. Each variant must feel different from the others",
  "in angle and hook — no near-duplicates.",
  "Keep primaryText under 90 words. Use the business's real facts only; never invent",
  "prices, discounts, or proof that wasn't provided.",
  "MediaPrompt should describe ONE concrete visual scene for the ad (subject, setting, mood).",
].join("\n");

function buildUserPrompt(ctx: CreativeContext): string {
  return [
    `Business: ${ctx.businessName}`,
    `Industry: ${ctx.industry}`,
    `Products/services: ${ctx.products.join(", ") || "—"}`,
    ctx.websiteUrl ? `Website: ${ctx.websiteUrl}` : null,
    ctx.campaignType ? `Campaign type: ${ctx.campaignType}` : null,
    ctx.campaignGoal ? `Campaign goal: ${ctx.campaignGoal}` : null,
    ctx.targeting ? `Targeting: ${ctx.targeting}` : null,
    "",
    `Generate ${ctx.count} variants.`,
    "",
    "Respond with STRICT JSON only — EXACTLY these keys, no extras:",
    '{"variants": [{"variant": "A", "format": "IMAGE|VIDEO|CAROUSEL", "primaryText": "...", "headline": "...", "description": "...", "cta": "...", "mediaPrompt": "..."}]}',
  ]
    .filter(Boolean)
    .join("\n");
}

export async function runCreativeGeneration(
  ctx: CreativeContext,
  generate: GenerateCreatives,
): Promise<CreativeBundle> {
  return generate(SYSTEM + "\n\n" + buildUserPrompt(ctx), CreativeBundleSchema);
}

export { BUNDLE_PREFIX };