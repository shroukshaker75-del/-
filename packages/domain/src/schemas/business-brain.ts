import { z } from "zod";

// ─── Business Info (Step 1) ───────────────────────────────────────────────────

export const businessSizeOptions = [
  "SOLO",
  "SMALL",
  "MEDIUM",
  "LARGE",
  "ENTERPRISE",
] as const;

export const pricingModelOptions = [
  "FREE",
  "FREEMIUM",
  "SUBSCRIPTION",
  "ONE_TIME",
  "CUSTOM",
] as const;

export const currencyOptions = [
  "USD",
  "EUR",
  "GBP",
  "AED",
  "SAR",
  "EGP",
  "INR",
  "PKR",
  "CAD",
  "AUD",
  "JPY",
  "CNY",
] as const;

export const BusinessInfoSchema = z.object({
  businessName: z.string().min(1, "Business name is required").max(200),
  industry: z.string().min(1, "Industry is required").max(120),
  country: z.string().min(1, "Country is required").max(120),
  city: z.string().min(1, "City is required").max(120),
  websiteUrl: z.string().url("Website URL must be a valid URL").optional().or(z.literal("")),
  businessDescription: z.string().max(2000).optional().or(z.literal("")),
  productsServices: z.array(z.string().min(1).max(300)).min(1, "At least one product/service is required").max(50),
  pricingModel: z.enum(pricingModelOptions),
  currency: z.enum(currencyOptions),
  businessSize: z.enum(businessSizeOptions),
  employeeCount: z.number().int().min(0).max(1000000),
  businessModel: z.enum(["B2B", "B2C", "B2B2C"]),
  presenceType: z.enum(["ONLINE", "PHYSICAL", "BOTH"]),
});

export type BusinessInfo = z.infer<typeof BusinessInfoSchema>;

// ─── Business Goals (Step 2) ──────────────────────────────────────────────────

export const primaryGoalOptions = [
  "MORE_SALES",
  "MORE_LEADS",
  "BRAND_AWARENESS",
  "WEBSITE_TRAFFIC",
  "FOLLOWERS",
  "APP_DOWNLOADS",
  "STORE_VISITS",
  "BOOKINGS",
  "WHATSAPP_CONVERSATIONS",
  "EMAIL_SUBSCRIBERS",
  "REPEAT_CUSTOMERS",
] as const;

export type PrimaryGoal = (typeof primaryGoalOptions)[number];

export const BusinessGoalsSchema = z.object({
  goals: z.array(z.enum(primaryGoalOptions)).min(1, "Select at least one goal"),
  primaryGoal: z.enum(primaryGoalOptions, {
    errorMap: () => ({ message: "Primary goal is required" }),
  }),
  primaryGoalDescription: z
    .string()
    .min(1, "Describe your primary goal (e.g., 100 qualified leads/month)")
    .max(500),
  secondaryGoal: z.string().max(200).optional().or(z.literal("")),
});

export type BusinessGoals = z.infer<typeof BusinessGoalsSchema>;

// ─── Onboarding Session State ────────────────────────────────────────────────

export const OnboardingStatusEnum = z.enum(["IN_PROGRESS", "COMPLETED", "ABANDONED"]);

export const OnboardingSessionSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  status: OnboardingStatusEnum,
  currentStep: z.number().int().min(0),
  completedSteps: z.number().int().min(0),
  createdAt: z.date(),
  updatedAt: z.date(),
  businessInfo: BusinessInfoSchema.optional(),
  businessGoals: BusinessGoalsSchema.optional(),
});

export type OnboardingSession = z.infer<typeof OnboardingSessionSchema>;

// ─── Onboarding Submit Payload (POST /api/onboarding) ─────────────────────────

export const OnboardingSubmitSchema = z.object({
  businessInfo: BusinessInfoSchema,
  businessGoals: BusinessGoalsSchema,
});

export type OnboardingSubmit = z.infer<typeof OnboardingSubmitSchema>;

// ─── Contact Info (JSON on BusinessBrain) ─────────────────────────────────────

export const ContactInfoSchema = z.object({
  email: z.string().email("Email must be a valid email").optional().or(z.literal("")),
  phone: z.string().max(50).optional().or(z.literal("")),
  whatsapp: z.string().max(50).optional().or(z.literal("")),
  address: z.string().max(500).optional().or(z.literal("")),
  website: z.string().max(2000).optional().or(z.literal("")),
  social: z.record(z.string(), z.string()).optional(),
});

export type ContactInfo = z.infer<typeof ContactInfoSchema>;

// ─── Business Profile (canonical post-onboarding editor) ──────────────────────

/**
 * PATCH payload for the Business Brain's own core fields.
 *
 * Onboarding is one-time, so after it completes these are the *only* way to fix
 * a wrong business name, industry or goal — and until this existed the 409 that
 * refuses a second onboarding pointed at a hub page with no editor on it. Every
 * field is optional so the form can send just what changed, and so a partial
 * save can never be rejected for a field the user did not touch.
 */
export const BusinessProfilePatchSchema = z.object({
  businessName: z.string().min(1, "Business name is required").max(200).optional(),
  industry: z.string().min(1, "Industry is required").max(120).optional(),
  country: z.string().min(1, "Country is required").max(120).optional(),
  city: z.string().min(1, "City is required").max(120).optional(),
  websiteUrl: z.string().url("Website URL must be a valid URL").optional().or(z.literal("")),
  businessDescription: z.string().max(2000).optional().or(z.literal("")),
  contactInfo: ContactInfoSchema.optional(),
  pricingModel: z.enum(pricingModelOptions).optional(),
  currency: z.enum(currencyOptions).optional(),
  businessSize: z.enum(businessSizeOptions).optional(),
  employeeCount: z.number().int().min(0).max(1000000).optional(),
  businessModel: z.enum(["B2B", "B2C", "B2B2C"]).optional(),
  presenceType: z.enum(["ONLINE", "PHYSICAL", "BOTH"]).optional(),
  primaryGoal: z.enum(primaryGoalOptions).optional(),
  primaryGoalDescription: z.string().max(500).optional().or(z.literal("")),
  secondaryGoal: z.string().max(200).optional().or(z.literal("")),
});

export type BusinessProfilePatch = z.infer<typeof BusinessProfilePatchSchema>;

// ─── Business Brain (extended schema) ─────────────────────────────────────────

export const BusinessBrainSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  businessName: z.string().min(1),
  industry: z.string(),
  country: z.string(),
  city: z.string(),
  websiteUrl: z.string().nullable().optional(),
  businessDescription: z.string().nullable().optional(),
  productsServices: z.array(z.string()).nullable().optional(),
  pricingModel: z.string().nullable().optional(),
  contactInfo: ContactInfoSchema.optional().nullable(),
  interviewFacts: z.unknown().nullable().optional(),
  currency: z.string().nullable().optional(),
  businessSize: z.string().nullable().optional(),
  employeeCount: z.number().int().nullable().optional(),
  businessModel: z.enum(["B2B", "B2C", "B2B2C"]).nullable().optional(),
  presenceType: z.enum(["ONLINE", "PHYSICAL", "BOTH"]).nullable().optional(),
  primaryGoal: z.enum(primaryGoalOptions).nullable().optional(),
  primaryGoalDescription: z.string().nullable().optional(),
  secondaryGoal: z.string().nullable().optional(),
  onboardingCompletedAt: z.date().nullable().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
  // Relation ids
  productIds: z.array(z.string()).optional(),
  serviceIds: z.array(z.string()).optional(),
  audienceIds: z.array(z.string()).optional(),
  brandIds: z.array(z.string()).optional(),
  competitorIds: z.array(z.string()).optional(),
  marketingHistoryIds: z.array(z.string()).optional(),
  auditIds: z.array(z.string()).optional(),
  reportIds: z.array(z.string()).optional(),
  completenessId: z.string().nullable().optional(),
});

export type BusinessBrain = z.infer<typeof BusinessBrainSchema>;

// ─── Report Type enum ─────────────────────────────────────────────────────────

export const ReportTypeEnum = z.enum(["MARKET", "COMPETITOR", "CUSTOMER", "TREND", "SEO"]);
export type ReportType = z.infer<typeof ReportTypeEnum>;

// ─── Marketing Audit Score schema ─────────────────────────────────────────────

export const MarketingAuditScoreSchema = z.object({
  brand: z.number().int().min(0).max(100).optional(),
  content: z.number().int().min(0).max(100).optional(),
  website: z.number().int().min(0).max(100).optional(),
  seo: z.number().int().min(0).max(100).optional(),
  conversion: z.number().int().min(0).max(100).optional(),
  social: z.number().int().min(0).max(100).optional(),
  overall: z.number().int().min(0).max(100).optional(),
});

export type MarketingAuditScore = z.infer<typeof MarketingAuditScoreSchema>;

// ─── Business Brain Completeness ──────────────────────────────────────────────

export const BusinessBrainCompletenessSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  businessBrainId: z.string().min(1),
  score: z.number().int().min(0).max(100),
  missingItems: z.array(z.string()).optional().nullable(),
  checkedAt: z.date(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type BusinessBrainCompleteness = z.infer<typeof BusinessBrainCompletenessSchema>;
