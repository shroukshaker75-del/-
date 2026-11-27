import { z } from "zod";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import { getMeteredGateway } from "@/server/ai/ai-gateway";

// ─── Creative Library: Gemini auto-tagging ───────────────────────────────────
// Text-grounded tagging (prompt + type + filename + SVG text). Works for every
// asset kind — images, videos, vectors — without a vision pipeline. Tags are
// normalized lowercase single tokens so search + pills stay consistent.

export const CreativeTagsSchema = z.object({
  tags: z.array(z.string().min(2).max(30)).min(3).max(8),
});

export interface TaggableEvidence {
  prompt: string;
  type: string;
  kind: string;
  originalName?: string | null;
  svgText?: string | null;
}

const TAG_INSTRUCTIONS = [
  "You tag a marketing creative asset for a digital asset library.",
  "Rules:",
  "1. Use ONLY evidence in the prompt, type, filename, or SVG text. Never invent subjects.",
  "2. Return 3-8 tags: lowercase single tokens (camelCase collapsed, e.g. pour over -> pourover).",
  "3. Prefer concrete nouns: subject, setting, style, format, campaign use (e.g. specialtycoffee, farmorigin, productshot, minimalstudio).",
  "4. No generic #viral #fyp #love spam. No emojis. No '#' prefix.",
  'Return JSON: { tags: ["tag1", ...] }',
].join("\n");

const STOPWORDS = new Set(
  "a,an,the,and,or,for,with,from,into,that,this,these,those,are,is,was,were,be,been,of,on,in,to,at,by,as,it,its,you,your,we,our,they,their,video,photo,image,asset,file,master,golden,bean".split(","),
);

function fallbackTags(evidence: TaggableEvidence): string[] {
  const haystack = [evidence.prompt, evidence.originalName ?? "", evidence.svgText ?? ""]
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ");
  const words = haystack.split(/\s+/).filter((w) => w.length >= 4 && !STOPWORDS.has(w));
  const unique = [...new Set(words)].slice(0, 6);
  if (evidence.kind === "VIDEO") unique.push("video");
  if (evidence.type.startsWith("VECTOR")) unique.push("vector");
  return [...new Set(unique)].slice(0, 8);
}

function normalize(tags: string[]): string[] {
  return [
    ...new Set(
      tags
        .map((t) => t.toLowerCase().replace(/^#/, "").replace(/[^a-z0-9]/g, ""))
        .filter((t) => t.length >= 2),
    ),
  ].slice(0, 8);
}

export async function generateAssetTags(
  organizationId: string,
  evidence: TaggableEvidence,
): Promise<{ tags: string[]; fallback: boolean }> {
  if (!hasLLMProviderConfigured()) {
    return { tags: fallbackTags(evidence), fallback: true };
  }
  try {
    const gateway = getMeteredGateway({
      organizationId,
      feature: "creative-library/tags",
      step: "generate",
      lite: true,
    });
    const input = [
      `Prompt: ${evidence.prompt.slice(0, 800)}`,
      `Type: ${evidence.type} (${evidence.kind})`,
      evidence.originalName ? `Filename: ${evidence.originalName.slice(0, 200)}` : null,
      evidence.svgText ? `SVG text: ${evidence.svgText.slice(0, 800)}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    const raw = (await gateway.generateStructuredOutput(
      `${TAG_INSTRUCTIONS}\n\n${input}`,
      CreativeTagsSchema,
    )) as z.infer<typeof CreativeTagsSchema>;
    const parsed = CreativeTagsSchema.parse(raw);
    const tags = normalize(parsed.tags);
    if (tags.length < 3) return { tags: fallbackTags(evidence), fallback: true };
    return { tags, fallback: false };
  } catch {
    return { tags: fallbackTags(evidence), fallback: true };
  }
}
