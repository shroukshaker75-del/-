import { z } from "zod";

// ─── Feature 36: goal-based campaign creation ──────────────────────────────────
// The user states an outcome ("I want 100 qualified leads a month for accounting
// services") and the AI turns it into a runnable campaign skeleton — objectives,
// channels, audience, budget split, and a suggested strategyId hook. Purely
// structural: nothing here is auto-published.

export const CampaignGoalSchema = z.object({
  goal: z.string().trim().min(5).max(300),
  businessName: z.string().max(120).optional(),
  industry: z.string().max(120).optional(),
  durationDays: z.number().int().min(1).max(365).optional(),
  budget: z.number().positive().optional(),
  priorChannels: z.array(z.string().trim().max(60)).max(10).optional(),
});
export type CampaignGoal = z.infer<typeof CampaignGoalSchema>;

export const GeneratedCampaignSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(400),
  objectives: z.record(z.string(), z.unknown()),
  audience: z.record(z.string(), z.unknown()),
  budget: z.record(z.string(), z.unknown()),
  channels: z.array(z.string().min(1).max(60)).min(1).max(12),
  tone: z.string().max(400),
  suggestedNext: z.array(z.string().max(200)).max(6),
});
export type GeneratedCampaign = z.infer<typeof GeneratedCampaignSchema>;

function buildUserPrompt(ctx: CampaignGoal & { businessName?: string; industry?: string }): string {
  const lines = [
    "Turn this marketing goal into ONE concrete campaign skeleton:",
    "",
    `Goal: ${ctx.goal}`,
    ctx.businessName ? `Business: ${ctx.businessName}` : null,
    ctx.industry ? `Industry: ${ctx.industry}` : null,
    ctx.durationDays ? `Campaign length: ${ctx.durationDays} days` : null,
    ctx.budget ? `Total budget: $${ctx.budget}` : null,
    ctx.priorChannels?.length ? `Channels used before: ${ctx.priorChannels.join(", ")}` : null,
    "",
    "Rules:",
    "- objectives: use snake_case keys (e.g. lead_volume, cpa, brand_recall).",
    "- audience: use snake_case keys (who, where, pain_points, buying_signals).",
    "- budget: use keys total, channel_split (object of channel → %), buffers.",
    "- channels: pick only from Email, Social, Paid Ads, SEO, Content, Influencer, Direct, Events, Webinar, Referral.",
    "- tone: 1 short sentence describing the voice.",
    "- suggestedNext: 2-4 concrete next steps the operator can take today.",
    "- description: one persuasive sentence about the result (not tactics).",
  ];
  return lines.filter((l) => l !== null).join("\n");
}

const SYSTEM = [
  "You are a senior growth marketer who drafts campaign skeletons from business goals.",
  "Output strict JSON. Be specific and realistic — no invented budgets or audiences beyond what is given.",
  "When the goal is vague, make conservative default choices and say so in objectives.",
].join("\n");

export type GenerateCampaignStructure = (prompt: string, schema: unknown) => Promise<GeneratedCampaign>;

export function buildCampaignPrompt(ctx: CampaignGoal): string {
  return SYSTEM + "\n\n" + buildUserPrompt(ctx);
}

export async function runCampaignGoalGeneration(
  ctx: CampaignGoal,
  generate: GenerateCampaignStructure,
): Promise<GeneratedCampaign> {
  return generate(buildCampaignPrompt(ctx), GeneratedCampaignSchema);
}