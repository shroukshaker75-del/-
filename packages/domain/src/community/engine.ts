import { z } from "zod";
import type { CommunityReplyContext, SuggestedReplyInput } from "./types";

// ─── Feature 32: AI Community Manager — reply drafting ────────────────────────
// Drafts a platform-appropriate reply for an inbox message in the brand voice,
// classifies the handling needed, and flags whether a human must review before
// sending. Uses structured output against a local zod schema — no free-form
// JSON parsing in the route.

const ReplySchema = z.object({
  reply: z.string().min(1).max(1000),
  rationale: z.string().min(1).max(500),
  action_type: z.enum(["REPLY", "ANSWER_QUESTION", "ESCALATE", "QUALIFY_LEAD", "FOLLOW_UP"]),
  needs_approval: z.boolean(),
  lead_qualification: z
    .object({
      score: z.number().int().min(0).max(100).optional(),
      next_step: z.string().max(300).optional(),
    })
    .optional(),
});

const SYSTEM = [
  "You are the community manager for a business social account.",
  "Reply to an incoming message in the brand's own voice. Keep it under 90 words.",
  "Match the author's tone: a complaint gets empathy + a concrete next step;",
  "a question gets a direct answer; a buyer gets a warm hand-off to booking/sales;",
  "praise gets a sincere thank-you.",
  "Never fabricate prices, availability, or commitments the business didn't state.",
  "If the message needs legal/sensitive handling or serious escalation, set",
  "needs_approval to true and pick action_type ESCALATE.",
  "Reply in the same language as the incoming message.",
].join("\n");

function buildUserPrompt(ctx: CommunityReplyContext): string {
  const lines = [
    `Business: ${ctx.businessName}`,
    `Industry: ${ctx.industry}`,
    `Brand voice: ${ctx.brandVoice}`,
    `What they sell: ${ctx.productSummary}`,
  ];
  if (ctx.escalationEmail?.trim()) {
    lines.push(
      `Escalation contact: if you pick action_type ESCALATE, tell the customer a specialist will follow up and give them this email for urgent help: ${ctx.escalationEmail.trim()}`,
    );
  }
  return [
    ...lines,
    "",
    `Incoming message from ${ctx.author}:`,
    `---`,
    ctx.message,
    `---`,
    `Classified as: ${ctx.category}${ctx.categoryReason ? ` (${ctx.categoryReason})` : ""}`,
  ].join("\n");
}

export type GenerateReply = (prompt: string, schema: z.ZodType) => Promise<z.infer<typeof ReplySchema>>;

export async function runDraftReply(
  context: CommunityReplyContext,
  generate: GenerateReply,
): Promise<SuggestedReplyInput> {
  const raw = await generate(SYSTEM + "\n\n" + buildUserPrompt(context), ReplySchema);
  return {
    reply: raw.reply,
    rationale: raw.rationale,
    actionType: raw.action_type,
    needsApproval: raw.needs_approval || raw.action_type === "ESCALATE",
    leadQualification: raw.lead_qualification
      ? {
          score: raw.lead_qualification.score,
          nextStep: raw.lead_qualification.next_step,
        }
      : undefined,
  };
}