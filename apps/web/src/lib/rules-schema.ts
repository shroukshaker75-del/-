import { z } from "zod";

export const RuleCategorySchema = z.enum([
  "DISCOUNT",
  "COMPETITOR",
  "POLITICAL",
  "MEDICAL",
  "WORD",
  "CTA",
  "LOGO",
  "CLAIM",
  "OTHER",
]);

export const RuleCreateSchema = z.object({
  type: z.enum(["FORBID", "REQUIRE"]),
  category: RuleCategorySchema.optional(),
  value: z.string().min(1).max(500),
  description: z.string().max(500).optional().or(z.literal("")),
  enabled: z.boolean().optional(),
});