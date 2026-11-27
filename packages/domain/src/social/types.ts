import { z } from "zod";
import { SocialAccountStatusSchema, SocialPlatformSchema } from "./catalog";

// ─── Feature 19: Social Account Manager types ─────────────────────────────────
// Registry records (platform + username + type + permissions + token + status)
// and the persisted publish-destination link to ContentAsset (PublishTarget).
// No OAuth; tokens are optional stored strings a future publisher will use.

export const DEFAULT_PUBLISH_PERMISSIONS = ["POST"] as const;

export const SocialAccountRequestSchema = z
  .object({
    /** Which platform this account belongs to. */
    platform: SocialPlatformSchema,
    /** Platform-internal account id (channel/page/profile id). Optional for
     *  manual handle registration — the route falls back to the username. */
    accountId: z.string().trim().min(1).max(120).optional(),
    /** Display handle, e.g. "@businessofficial". */
    username: z.string().trim().min(1).max(120),
    /** Human label, e.g. "Business Page", "Main Channel" (suggested values). */
    displayName: z.string().trim().min(1).max(120).optional(),
    /** Account flavor annotation (free label). */
    type: z.string().trim().min(1).max(80).optional(),
    /** Who added this account (display name — no real auth yet). */
    connectedBy: z.string().trim().min(1).max(80).optional(),
    /** What publishing is allowed, e.g. ["POST", "SCHEDULE"]. */
    permissions: z.array(z.string().trim().min(1).max(60)).min(1).max(8).optional(),
    /** Stored token for a future publisher (plaintext caveat — auth is deferred). */
    token: z.string().trim().max(2000).optional(),
    status: SocialAccountStatusSchema.optional().default("ACTIVE"),
    organizationId: z.string().trim().min(1).optional(),
    /** Opt this account into the 14-day warm-up plan (daily caps + checklist). */
    warmupEnabled: z.boolean().optional().default(false),
  })
  .superRefine((account, ctx) => {
    if (account.platform === "X" && account.username.startsWith("@") && account.username.length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["username"],
        message: "X handles must be longer than the bare '@'.",
      });
    }
  });

export type SocialAccountRequest = z.infer<typeof SocialAccountRequestSchema>;

export const SocialAccountUpdateSchema = z
  .object({
    /** Display handle, e.g. "@businessofficial". */
    username: z.string().trim().min(1).max(120).optional(),
    /** Human label e.g. "Business Page" / "Main Channel". */
    displayName: z.string().trim().min(1).max(120).optional(),
    /** Account flavor annotation. */
    type: z.string().trim().min(1).max(80).optional(),
    /** Who manages this account (display name). */
    connectedBy: z.string().trim().min(1).max(80).optional(),
    /** What publishing is allowed. */
    permissions: z.array(z.string().trim().min(1).max(60)).min(1).max(8).optional(),
    /** Stored token for a future publisher. */
    token: z.string().trim().max(2000).optional(),
    status: SocialAccountStatusSchema.optional(),
    /** Toggle the 14-day warm-up plan for this account. */
    warmupEnabled: z.boolean().optional(),
  })
  .superRefine((update, ctx) => {
    if (Object.keys(update).length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [],
        message: "At least one field must be provided to update an account.",
      });
    }
  });

export type SocialAccountUpdate = z.infer<typeof SocialAccountUpdateSchema>;

/** One entry in the "Where do you want to publish?" checklist answer. */
export const PublishTargetItemSchema = z.object({
  /** The registered SocialAccount id. */
  accountId: z.string().trim().min(1),
  /** Optional go-live time (ISO). Null = publish as soon as the publisher runs. */
  scheduledFor: z.string().datetime().optional(),
});

export const PublishTargetsRequestSchema = z
  .object({
    targets: z.array(PublishTargetItemSchema).min(0).max(20),
    organizationId: z.string().trim().min(1).optional(),
  })
  .superRefine((request, ctx) => {
    const seen = new Set<string>();
    for (const [index, target] of request.targets.entries()) {
      if (seen.has(target.accountId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["targets", index, "accountId"],
          message: `Account ${target.accountId} is listed more than once — one entry per account.`,
        });
      }
      seen.add(target.accountId);
    }
  });

export type PublishTargetsRequest = z.infer<typeof PublishTargetsRequestSchema>;