import { z } from "zod";

// ─── Feature 32: AI Community Manager types ───────────────────────────────────
// The AI drafts replies for inbox messages, classifies the engagement type,
// and flags anything needing a human gate (complaints, escalations). Drafts
// are never sent without approval for sensitive categories.

export const ActionSchema = z.enum(["REPLY", "ANSWER_QUESTION", "ESCALATE", "QUALIFY_LEAD", "FOLLOW_UP"]);
export type CommunityAction = z.infer<typeof ActionSchema>;

export const SuggestedReplySchema = z.object({
  /** The drafted reply text. */
  reply: z.string().min(1).max(1000),
  /** Why the draft is phrased this way. */
  rationale: z.string().min(1).max(500),
  /** Which handling the message needs. */
  actionType: ActionSchema,
  /** The draft should be shown to a human before sending. */
  needsApproval: z.boolean(),
  /** When the message looks like a buyer: score + next step. */
  leadQualification: z
    .object({
      score: z.number().int().min(0).max(100).optional(),
      nextStep: z.string().max(300).optional(),
    })
    .optional(),
});
export type SuggestedReplyInput = z.infer<typeof SuggestedReplySchema>;

export interface CommunityReplyContext {
  businessName: string;
  industry: string;
  brandVoice: string;
  productSummary: string;
  author: string;
  message: string;
  category: string;
  categoryReason?: string | null;
  /**
   * Workspace concierge inbox (Settings → Brand Voice). When set, escalated
   * drafts direct the customer there instead of a dead end.
   */
  escalationEmail?: string | null;
}

export interface CommunityReplyEngine {
  draftReply(context: CommunityReplyContext): Promise<SuggestedReplyInput>;
}