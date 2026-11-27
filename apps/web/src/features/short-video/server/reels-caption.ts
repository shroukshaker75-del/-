import { z } from "zod";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import { getMeteredGateway } from "@/server/ai/ai-gateway";

// ─── Video-to-Reels: Gemini smart-caption generator ──────────────────────────
// Grounded ONLY on the clip's own evidence (title, hook, transcript slice,
// source summary). Never invents topics, prices, or claims beyond the input.

export const ReelsCaptionSchema = z.object({
  caption: z.string().min(10).max(2200),
  hashtags: z.array(z.string()).max(10),
});

export type ReelsCaption = z.infer<typeof ReelsCaptionSchema>;

export interface ReelsCaptionInput {
  title: string;
  hook: string;
  transcriptSlice?: string | null;
  sourceTopic?: string | null;
  sourceKeywords?: string[];
  tone?: string;
  platforms?: string[];
}

const CAPTION_INSTRUCTIONS = [
  "You write Instagram Reels / TikTok / YouTube Shorts captions for a vertical clip cut from a longer video.",
  "Rules:",
  "1. Ground EVERY claim in the provided title, hook, or transcript slice. Never invent facts, prices, names, or results.",
  "2. First line = hook-first (<=80 chars), curiosity or payoff, no clickbait lies.",
  "3. Then 1-2 short sentences of value from the transcript slice.",
  "4. Then one soft CTA (e.g. 'Save this for later' or 'Link in bio for the full breakdown').",
  "5. Keep the caption <=400 characters excluding hashtags.",
  "6. Hashtags: 5-8 lowercase tags without '#', concrete niche terms (e.g. specialtycoffee, pour over -> pourover). No generic #viral #fyp spam.",
  "7. No emojis spam: max 3 emojis total.",
  "8. Detect the transcript language and write the caption in that same language.",
  'Return JSON: { caption: "...", hashtags: ["tag1", ...] }',
].join("\n");

function fallbackCaption(input: ReelsCaptionInput): ReelsCaption {
  const hook = input.hook.trim() || input.title.trim();
  const caption = `${hook}\n\n${input.title.trim()}\n\nSave this for later — full breakdown in the original video.`;
  const tags = [...(input.sourceKeywords ?? [])]
    .map((t) => t.toLowerCase().replace(/[^a-z0-9]/g, ""))
    .filter((t) => t.length >= 3)
    .slice(0, 6);
  return { caption: caption.slice(0, 2000), hashtags: tags.length > 0 ? tags : ["reels", "shorts"] };
}

export async function generateReelsCaption(
  organizationId: string,
  input: ReelsCaptionInput,
): Promise<{ caption: string; hashtags: string[]; fallback: boolean }> {
  if (!hasLLMProviderConfigured()) {
    return { ...fallbackCaption(input), fallback: true };
  }
  try {
    const gateway = getMeteredGateway({
      organizationId,
      feature: "reels/caption",
      step: "generate",
      lite: true,
    });
    const evidence = [
      `Title: ${input.title.slice(0, 200)}`,
      `Hook: ${input.hook.slice(0, 300)}`,
      input.transcriptSlice ? `Transcript slice: ${input.transcriptSlice.slice(0, 1500)}` : null,
      input.sourceTopic ? `Source topic: ${input.sourceTopic.slice(0, 200)}` : null,
      input.sourceKeywords?.length ? `Keywords: ${input.sourceKeywords.slice(0, 12).join(", ")}` : null,
      input.tone ? `Tone: ${input.tone}` : null,
      input.platforms?.length ? `Platforms: ${input.platforms.join(", ")}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    const raw = (await gateway.generateStructuredOutput(
      `${CAPTION_INSTRUCTIONS}\n\n${evidence}`,
      ReelsCaptionSchema,
    )) as z.infer<typeof ReelsCaptionSchema>;
    const parsed = ReelsCaptionSchema.parse(raw);
    const hashtags = parsed.hashtags
      .map((t) => t.toLowerCase().replace(/^#/, "").replace(/[^a-z0-9]/g, ""))
      .filter((t) => t.length >= 2)
      .slice(0, 8);
    return { caption: parsed.caption.trim(), hashtags, fallback: false };
  } catch {
    return { ...fallbackCaption(input), fallback: true };
  }
}
