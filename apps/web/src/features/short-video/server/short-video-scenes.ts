import { z } from "zod";
import { hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import { getMeteredGateway } from "@/server/ai/ai-gateway";

// ─── Scene planning for short-video-maker ────────────────────────────────────
// The server renders { scenes: [{ text (English narration), searchTerms }],
// config } — narration is voiced with Kokoro (English-only) and captioned with
// Whisper, while searchTerms drive the Pexels background lookup. Google AI
// Studio (GEMINI_API_KEY) writes the plan; a deterministic splitter covers
// the no-LLM case.

export interface PlannedScene {
  text: string;
  searchTerms: string[];
}

export interface ScenePlan {
  scenes: PlannedScene[];
  caption: string | null;
  hashtags: string[];
}

const ScenePlanSchema = z.object({
  scenes: z
    .array(
      z.object({
        text: z.string(),
        searchTerms: z.array(z.string()).min(1).max(4),
      }),
    )
    .min(1)
    .max(10),
  caption: z.string().nullable(),
  hashtags: z.array(z.string()).max(10),
});

const STOPWORDS = new Set(
  "a,an,the,and,or,for,with,without,from,into,that,this,these,those,are,is,was,were,be,been,of,on,in,to,at,by,as,it,its,you,your,we,our,they,their,he,she,will,shall,can,could,should,would,make,makes,made,create,video,short,reel,second,seconds,vertical,clip,ad,show,showing,showcase,featuring,please".split(
    ",",
  ),
);

function keywords(sentence: string, count: number): string[] {
  const words = sentence
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
  const unique = [...new Set(words)];
  return unique.slice(0, count);
}

function fallbackPlan(prompt: string, sceneCount: number): ScenePlan {
  const sentences = prompt
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const base = sentences.length > 0 ? sentences : [prompt.slice(0, 500)];
  // Cycle through the brief's sentences so long targets still get enough
  // scenes (each scene renders ~10s of footage) even without an LLM.
  const scenes = Array.from({ length: sceneCount }, (_, i) => {
    const text = base[i % base.length].slice(0, 500);
    const words = keywords(text, 3);
    const kw = words.length > 0 ? words : ["nature", "city", "ocean"];
    return { text, searchTerms: kw };
  });
  return { scenes, caption: null, hashtags: [] };
}

export async function planScenes(
  organizationId: string,
  prompt: string,
  targetSeconds = 15,
): Promise<ScenePlan> {
  // One scene renders ~10s of footage: scale the plan with the requested
  // length (capped — very long renders take many minutes on the MCP server).
  const sceneCount = Math.min(10, Math.max(1, Math.ceil(targetSeconds / 10)));
  if (!hasLLMProviderConfigured()) return fallbackPlan(prompt, sceneCount);
  try {
    const gateway = getMeteredGateway({
      organizationId,
      feature: "reels/ai-shorts",
      step: "scene-plan",
      lite: true,
    });
    const raw = (await gateway.generateStructuredOutput(
      [
        "You write narration for a 9:16 faceless short video (English only — the voice cannot speak other languages).",
        `Split the brief into exactly ${sceneCount} scenes for a ~${targetSeconds}s video (each scene voices ~10s). Return JSON: { scenes: [{ text: English narration for the voiceover (1-3 sentences), searchTerms: 2-3 single concrete visual nouns for stock footage, e.g. ["snow", "boots", "mountain"] }], caption: one punchy Instagram caption (or null), hashtags: up to 8 lowercase tags without # }`,
        "Brief: " + prompt.slice(0, 1000),
      ].join("\n"),
      ScenePlanSchema,
    )) as z.infer<typeof ScenePlanSchema>;
    const plan = ScenePlanSchema.parse(raw);
    const scenes = plan.scenes
      .map((s) => ({
        text: s.text.trim().slice(0, 500),
        searchTerms:
          s.searchTerms
            .map((t) => t.trim().toLowerCase().split(/\s+/)[0] ?? "")
            .filter(Boolean)
            .slice(0, 4).length > 0
            ? s.searchTerms
                .map((t) => t.trim().toLowerCase().split(/\s+/)[0] ?? "")
                .filter(Boolean)
                .slice(0, 4)
            : ["nature", "city", "ocean"],
      }))
      .filter((s) => s.text.length > 0);
    if (scenes.length === 0) return fallbackPlan(prompt, sceneCount);
    return { scenes: scenes.slice(0, sceneCount), caption: plan.caption, hashtags: plan.hashtags };
  } catch {
    return fallbackPlan(prompt, sceneCount);
  }
}
