// Organization role values. Mirrors the Prisma OrganizationRole enum.
export const ORGANIZATION_ROLES = ["OWNER", "ADMIN", "MEMBER"] as const;
export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

// Onboarding wizard step indices.
export const ONBOARDING_STEPS = ["business-info", "goals"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
