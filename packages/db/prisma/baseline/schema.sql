-- Fresh empty databases only. Existing migration history is preserved separately.
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'OWNER', 'ADMIN', 'MEMBER', 'SUPERADMIN');

-- CreateEnum
CREATE TYPE "OrganizationRole" AS ENUM ('OWNER', 'ADMIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "OnboardingStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "BusinessModel" AS ENUM ('B2B', 'B2C', 'B2B2C');

-- CreateEnum
CREATE TYPE "PresenceType" AS ENUM ('ONLINE', 'PHYSICAL', 'BOTH');

-- CreateEnum
CREATE TYPE "PrimaryGoal" AS ENUM ('MORE_SALES', 'MORE_LEADS', 'BRAND_AWARENESS', 'WEBSITE_TRAFFIC', 'FOLLOWERS', 'APP_DOWNLOADS', 'STORE_VISITS', 'BOOKINGS', 'WHATSAPP_CONVERSATIONS', 'EMAIL_SUBSCRIBERS', 'REPEAT_CUSTOMERS');

-- CreateEnum
CREATE TYPE "MarketingHistoryType" AS ENUM ('CAMPAIGN', 'AD', 'CONTENT', 'EMAIL');

-- CreateEnum
CREATE TYPE "ReportType" AS ENUM ('MARKET', 'COMPETITOR', 'CUSTOMER', 'TREND', 'SEO', 'WEEKLY');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "PersonaStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "PositioningStatus" AS ENUM ('DRAFT', 'APPROVED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "MediaKind" AS ENUM ('IMAGE', 'VIDEO');

-- CreateEnum
CREATE TYPE "MediaStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "PipelineStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "VariantStatus" AS ENUM ('PENDING', 'RENDERING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "SourceVideoStatus" AS ENUM ('PENDING', 'DOWNLOADING', 'INGESTING', 'TRANSCRIBING', 'PLANNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "ClipStatus" AS ENUM ('PENDING', 'CUTTING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "RepurposeStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "SocialPlatform" AS ENUM ('TIKTOK', 'INSTAGRAM', 'FACEBOOK', 'YOUTUBE', 'LINKEDIN', 'X', 'THREADS', 'SNAPCHAT');

-- CreateEnum
CREATE TYPE "SocialAccountStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "WarmupStatus" AS ENUM ('DISABLED', 'NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "PublishTargetStatus" AS ENUM ('QUEUED', 'SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'FAILED');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('PLANNED', 'ACTIVE', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AdsRecommendationStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'LAUNCHING', 'LAUNCHED', 'FAILED');

-- CreateEnum
CREATE TYPE "TrendCategory" AS ENUM ('ENGAGEMENT_SPIKE', 'CONTENT_TYPE_RISE', 'TOPIC_MOMENTUM', 'HASHTAG_WAVE');

-- CreateEnum
CREATE TYPE "TrendStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "LeadSource" AS ENUM ('MANUAL', 'CAMPAIGN', 'SOCIAL', 'WEBSITE', 'REFERRAL');

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'ENGAGING', 'QUALIFIED', 'LOST');

-- CreateEnum
CREATE TYPE "LeadScore" AS ENUM ('HOT', 'WARM', 'COLD');

-- CreateEnum
CREATE TYPE "ExperimentStatus" AS ENUM ('DRAFT', 'RUNNING', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "InboxCategory" AS ENUM ('LEAD', 'COMMENT', 'QUESTION', 'COMPLAINT', 'POSITIVE', 'PURCHASE_INTENT', 'SPAM', 'OTHER');

-- CreateEnum
CREATE TYPE "InboxStatus" AS ENUM ('NEW', 'READ', 'REPLIED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ReplyStatus" AS ENUM ('NONE', 'DRAFTED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'SENT');

-- CreateEnum
CREATE TYPE "AdPlatform" AS ENUM ('META', 'GOOGLE', 'TIKTOK');

-- CreateEnum
CREATE TYPE "HookType" AS ENUM ('CURIOSITY', 'DISCOUNT', 'EDUCATION', 'SOCIAL_PROOF', 'URGENCY', 'PAIN_POINT', 'RESULT', 'QUESTION', 'OTHER');

-- CreateEnum
CREATE TYPE "WinningElementType" AS ENUM ('HOOK', 'HEADLINE', 'IMAGE', 'VIDEO', 'CTA', 'AUDIENCE', 'OFFER', 'PLATFORM', 'TIME');

-- CreateEnum
CREATE TYPE "ConversionFunnelStage" AS ENUM ('AD_CLICK', 'WEBSITE_VISIT', 'LEAD', 'PURCHASE');

-- CreateEnum
CREATE TYPE "LearningConfidence" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "MemoryElementType" AS ENUM ('AUDIENCE', 'PLATFORM', 'FORMAT', 'HOOK', 'OFFER', 'CTA', 'CREATIVE', 'TIME', 'PRICE_POINT', 'CAMPAIGN');

-- CreateEnum
CREATE TYPE "RecommendationPriority" AS ENUM ('URGENT', 'HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "RecommendationStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'DONE', 'DISMISSED');

-- CreateEnum
CREATE TYPE "AutopilotLevel" AS ENUM ('ASSISTANT', 'COPILOT', 'AUTOPILOT');

-- CreateEnum
CREATE TYPE "RuleType" AS ENUM ('FORBID', 'REQUIRE');

-- CreateEnum
CREATE TYPE "ApprovalWorkflow" AS ENUM ('INTERNAL', 'AGENCY');

-- CreateEnum
CREATE TYPE "ApprovalStage" AS ENUM ('AI_DRAFT', 'MANAGER_REVIEW', 'CLIENT_REVIEW', 'APPROVED', 'SCHEDULED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ApprovalActor" AS ENUM ('MANAGER', 'CLIENT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'DONE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "ActivityAction" AS ENUM ('CREATED', 'UPDATED', 'STATUS_CHANGED', 'VERSIONED', 'SUBMITTED', 'APPROVED', 'REJECTED', 'SCHEDULED', 'COMMENTED', 'ASSIGNED', 'TASK_COMPLETED', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "OfferRecommendationType" AS ENUM ('HERO', 'BUNDLE', 'VOLUME', 'CATEGORY_PROMO');

-- CreateEnum
CREATE TYPE "OfferRecommendationStatus" AS ENUM ('OPEN', 'ADOPTED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "PricingRecommendation" AS ENUM ('RAISE', 'LOWER', 'KEEP');

-- CreateEnum
CREATE TYPE "EvidenceSource" AS ENUM ('BUSINESS_BRAIN', 'APPROVED_DOCUMENT', 'ANALYTICS_FACT', 'CRM_RECORD', 'AD_PLATFORM', 'ATTRIBUTION_MODEL', 'SCORING_MODEL', 'FORECAST_ENGINE', 'LLM_ANALYSIS');

-- CreateEnum
CREATE TYPE "AssumptionState" AS ENUM ('HOLDING', 'AT_RISK', 'BROKEN', 'RESOLVED', 'OBSOLETE');

-- CreateEnum
CREATE TYPE "FunnelStage" AS ENUM ('IMPRESSIONS', 'CLICKS', 'LEADS', 'MQLS', 'CUSTOMERS');

-- CreateEnum
CREATE TYPE "ShareScope" AS ENUM ('FULL_PLAN', 'SUMMARY_ONLY', 'CUSTOM');

-- CreateEnum
CREATE TYPE "PlanTier" AS ENUM ('FREE', 'PRO', 'GROWTH', 'ENTERPRISE');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('INCOMPLETE', 'TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'UNPAID', 'PAUSED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT,
    "email" TEXT,
    "emailVerified" TIMESTAMP(3),
    "image" TEXT,
    "passwordHash" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "suspendedAt" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "sessionsValidAfter" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "refresh_token" TEXT,
    "access_token" TEXT,
    "expires_at" INTEGER,
    "token_type" TEXT,
    "scope" TEXT,
    "id_token" TEXT,
    "session_state" TEXT,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "sessionToken" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerificationToken" (
    "identifier" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL
);

-- CreateTable
CREATE TABLE "PasswordResetToken" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "logoUrl" TEXT,
    "settings" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserOrganization" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "role" "OrganizationRole" NOT NULL DEFAULT 'MEMBER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserOrganization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnboardingSession" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "status" "OnboardingStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "currentStep" INTEGER NOT NULL DEFAULT 0,
    "completedSteps" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OnboardingSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusinessBrain" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessName" TEXT NOT NULL,
    "industry" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "websiteUrl" TEXT,
    "businessDescription" TEXT,
    "productsServices" JSONB,
    "pricingModel" JSONB,
    "contactInfo" JSONB,
    "interviewFacts" JSONB,
    "currency" TEXT,
    "businessSize" TEXT,
    "employeeCount" INTEGER,
    "businessModel" "BusinessModel",
    "presenceType" "PresenceType",
    "primaryGoal" "PrimaryGoal",
    "primaryGoalDescription" TEXT,
    "secondaryGoal" TEXT,
    "onboardingCompletedAt" TIMESTAMP(3),
    "interviewSkippedAt" TIMESTAMP(3),
    "aiAssist" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessBrain_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "price" DECIMAL(65,30),
    "cost" DECIMAL(65,30),
    "margin" DECIMAL(65,30),
    "features" JSONB,
    "benefits" JSONB,
    "targetCustomer" TEXT,
    "images" JSONB,
    "videos" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Service" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "price" DECIMAL(65,30),
    "benefits" JSONB,
    "targetCustomer" TEXT,
    "location" TEXT,
    "availability" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Service_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Audience" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "ageMin" INTEGER,
    "ageMax" INTEGER,
    "locations" JSONB,
    "gender" JSONB,
    "interests" JSONB,
    "incomeRange" TEXT,
    "problems" JSONB,
    "goals" JSONB,
    "objections" JSONB,
    "buyingBehavior" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Audience_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Brand" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "brandName" TEXT,
    "logoUrl" TEXT,
    "colors" JSONB,
    "fonts" JSONB,
    "tone" TEXT,
    "voice" TEXT,
    "positioning" TEXT,
    "tagline" TEXT,
    "visualStyle" TEXT,
    "forbiddenTerms" JSONB,
    "preferredTerminology" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Brand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Competitor" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "websiteUrl" TEXT,
    "products" JSONB,
    "pricing" JSONB,
    "socialAccounts" JSONB,
    "strengths" JSONB,
    "weaknesses" JSONB,
    "positioning" TEXT,
    "lastAnalyzedAt" TIMESTAMP(3),
    "intelSummary" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Competitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompetitorSnapshot" (
    "id" TEXT NOT NULL,
    "competitorId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "platform" TEXT,
    "snapshotDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "postingFrequency" JSONB,
    "contentTypes" JSONB,
    "topPosts" JSONB,
    "engagement" JSONB,
    "products" JSONB,
    "pricing" JSONB,
    "offers" JSONB,
    "messaging" JSONB,
    "themes" JSONB,
    "aiInsight" JSONB,
    "sourceUrl" TEXT,
    "confidence" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompetitorSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingHistory" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "type" "MarketingHistoryType" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "metrics" JSONB,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingAudit" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "scores" JSONB,
    "biggestOpportunity" TEXT,
    "summary" TEXT,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketReport" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "type" "ReportType" NOT NULL,
    "title" TEXT NOT NULL,
    "status" "ReportStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "sources" JSONB,
    "content" JSONB,
    "summary" TEXT,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerPersona" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tagline" TEXT,
    "status" "PersonaStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "ageRange" TEXT,
    "pains" JSONB,
    "goals" JSONB,
    "objections" JSONB,
    "platforms" JSONB,
    "buyingBehavior" TEXT,
    "evidence" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerPersona_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Positioning" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "status" "PositioningStatus" NOT NULL DEFAULT 'DRAFT',
    "error" TEXT,
    "uvp" TEXT,
    "statement" TEXT,
    "taglines" JSONB,
    "keyBenefits" JSONB,
    "reasonsToBelieve" JSONB,
    "brandPromise" TEXT,
    "differentiators" JSONB,
    "evidence" JSONB,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Positioning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandNameIdea" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "error" TEXT,
    "target" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "meaning" TEXT,
    "positioning" TEXT,
    "domainSuggestions" JSONB,
    "socialHandleSuggestions" JSONB,
    "evidence" JSONB,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrandNameIdea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandBook" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "error" TEXT,
    "logoConcepts" JSONB,
    "colorPalette" JSONB,
    "typography" JSONB,
    "visualDirection" TEXT,
    "photographyStyle" TEXT,
    "iconStyle" TEXT,
    "graphicStyle" TEXT,
    "voice" TEXT,
    "tone" TEXT,
    "dos" JSONB,
    "donts" JSONB,
    "imagery" TEXT,
    "layouts" TEXT,
    "messaging" TEXT,
    "evidence" JSONB,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrandBook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiUsage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "feature" TEXT NOT NULL,
    "step" TEXT,
    "model" TEXT NOT NULL,
    "grounded" BOOLEAN NOT NULL DEFAULT false,
    "cached" BOOLEAN NOT NULL DEFAULT false,
    "promptTokens" INTEGER NOT NULL DEFAULT 0,
    "completionTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "success" BOOLEAN NOT NULL DEFAULT true,
    "credits" INTEGER NOT NULL DEFAULT 0,
    "finishReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingStrategy" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "error" TEXT,
    "objective" JSONB,
    "audience" JSONB,
    "positioning" JSONB,
    "offer" JSONB,
    "channels" JSONB,
    "contentPillars" JSONB,
    "campaigns" JSONB,
    "budget" JSONB,
    "kpis" JSONB,
    "warnings" JSONB,
    "evidence" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "evolvedFromId" TEXT,
    "basedOnLearnings" JSONB,
    "evolutionLog" JSONB,
    "approvedAt" TIMESTAMP(3),
    "planVersion" INTEGER NOT NULL DEFAULT 1,
    "parentStrategyId" TEXT,
    "supersededById" TEXT,
    "supersededAt" TIMESTAMP(3),
    "evidenceCount" INTEGER NOT NULL DEFAULT 0,
    "confidenceScore" DOUBLE PRECISION,
    "generationStatus" TEXT,
    "regenerateReason" TEXT,
    "approvedBy" TEXT,
    "approvalNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingStrategy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentCalendar" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "strategyId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "entries" JSONB,
    "warnings" JSONB,
    "evidence" JSONB,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentCalendar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentAsset" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "strategyId" TEXT,
    "batchId" TEXT,
    "type" TEXT NOT NULL,
    "tone" TEXT NOT NULL,
    "hook" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "why" TEXT NOT NULL,
    "pillar" TEXT NOT NULL,
    "meta" JSONB,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "evidence" JSONB,
    "review" JSONB,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentBatch" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "strategyId" TEXT,
    "brief" TEXT NOT NULL,
    "tone" TEXT NOT NULL,
    "assetTypes" JSONB,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "warnings" JSONB,
    "evidence" JSONB,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusinessBrainCompleteness" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "missingItems" JSONB,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessBrainCompleteness_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductImage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "filePath" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaAsset" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "strategyId" TEXT,
    "kind" "MediaKind" NOT NULL,
    "type" TEXT NOT NULL,
    "status" "MediaStatus" NOT NULL DEFAULT 'PENDING',
    "prompt" TEXT NOT NULL,
    "sourceImageId" TEXT,
    "contentAssetId" TEXT,
    "url" TEXT,
    "filePath" TEXT,
    "error" TEXT,
    "evidence" JSONB,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoProject" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "strategyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "brief" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "videoType" TEXT NOT NULL,
    "status" "PipelineStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "warnings" JSONB,
    "evidence" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VideoProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoVariant" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "hookType" TEXT NOT NULL,
    "hook" TEXT NOT NULL,
    "scriptBody" TEXT NOT NULL,
    "status" "VariantStatus" NOT NULL DEFAULT 'PENDING',
    "contentAssetId" TEXT,
    "mediaAssetId" TEXT,
    "videoUrl" TEXT,
    "error" TEXT,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VideoVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourceVideo" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "filename" TEXT,
    "storagePath" TEXT NOT NULL,
    "durationMs" INTEGER,
    "transcript" JSONB,
    "summary" JSONB,
    "status" "SourceVideoStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SourceVideo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoClip" (
    "id" TEXT NOT NULL,
    "sourceVideoId" TEXT NOT NULL,
    "startMs" INTEGER NOT NULL,
    "endMs" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "hook" TEXT NOT NULL,
    "meta" JSONB,
    "status" "ClipStatus" NOT NULL DEFAULT 'PENDING',
    "mediaAssetId" TEXT,
    "filePath" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VideoClip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepurposeProject" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "sourceVideoId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tone" TEXT NOT NULL,
    "assetTypes" JSONB,
    "status" "RepurposeStatus" NOT NULL DEFAULT 'RUNNING',
    "warnings" JSONB,
    "evidence" JSONB,
    "batchId" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RepurposeProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialAccount" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "accountId" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "displayName" TEXT,
    "type" TEXT,
    "connectedBy" TEXT,
    "permissions" JSONB,
    "token" TEXT,
    "refreshToken" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "scope" TEXT,
    "status" "SocialAccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "warmupEnabled" BOOLEAN NOT NULL DEFAULT false,
    "warmupStatus" "WarmupStatus" NOT NULL DEFAULT 'DISABLED',
    "warmupStartedAt" TIMESTAMP(3),
    "warmupCompletedAt" TIMESTAMP(3),
    "warmupSkippedAt" TIMESTAMP(3),
    "warmupCurrentDay" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PendingSocialConnection" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdBy" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingSocialConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialWarmupTask" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "socialAccountId" TEXT NOT NULL,
    "day" INTEGER NOT NULL,
    "taskKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "countsAsPost" BOOLEAN NOT NULL DEFAULT false,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialWarmupTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublishTarget" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "contentAssetId" TEXT NOT NULL,
    "socialAccountId" TEXT NOT NULL,
    "status" "PublishTargetStatus" NOT NULL DEFAULT 'QUEUED',
    "scheduledFor" TIMESTAMP(3),
    "caption" TEXT,
    "hashtags" JSONB,
    "cta" TEXT,
    "mediaAssetId" TEXT,
    "campaignId" TEXT,
    "publishedAt" TIMESTAMP(3),
    "externalPostId" TEXT,
    "analytics" JSONB,
    "analyticsFetchedAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublishTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "status" "CampaignStatus" NOT NULL DEFAULT 'PLANNED',
    "objectives" JSONB,
    "audience" JSONB,
    "budget" JSONB,
    "channels" JSONB,
    "strategyId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdsRecommendation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "campaignType" TEXT NOT NULL,
    "dailyBudget" DOUBLE PRECISION NOT NULL,
    "biddingStrategy" TEXT NOT NULL,
    "targeting" JSONB,
    "adGroups" JSONB NOT NULL,
    "rationale" TEXT,
    "angle" TEXT,
    "status" "AdsRecommendationStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdsRecommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdsLaunch" (
    "id" TEXT NOT NULL,
    "recommendationId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "externalCampaignId" TEXT,
    "error" TEXT,
    "launchedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdsLaunch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PostAnalytics" (
    "id" TEXT NOT NULL,
    "publishTargetId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "snapshotDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "impressions" INTEGER,
    "reach" INTEGER,
    "views" INTEGER,
    "likes" INTEGER,
    "comments" INTEGER,
    "shares" INTEGER,
    "saves" INTEGER,
    "clicks" INTEGER,
    "profileVisits" INTEGER,
    "videoViews" INTEGER,
    "watchTimeSeconds" INTEGER,
    "followerGains" INTEGER,
    "attributedLeads" INTEGER,
    "attributedConversions" INTEGER,
    "engagementRate" DOUBLE PRECISION,
    "ctr" DOUBLE PRECISION,
    "videoViewRate" DOUBLE PRECISION,
    "raw" JSONB,

    CONSTRAINT "PostAnalytics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Trend" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "platform" "SocialPlatform" NOT NULL,
    "category" "TrendCategory" NOT NULL,
    "signal" TEXT NOT NULL,
    "momentumScore" DOUBLE PRECISION NOT NULL,
    "volumeDelta" DOUBLE PRECISION,
    "samplePostIds" JSONB,
    "sourcePostCount" INTEGER,
    "aiInsight" JSONB,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "status" "TrendStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Trend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "company" TEXT,
    "source" "LeadSource" NOT NULL DEFAULT 'MANUAL',
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "score" "LeadScore",
    "scoreReason" TEXT,
    "engagementSignals" JSONB,
    "notes" TEXT,
    "assignedTo" TEXT,
    "adCampaignId" TEXT,
    "adCreativeId" TEXT,
    "sourceCampaign" TEXT,
    "sourcePlatform" TEXT,
    "sourceUrl" TEXT,
    "pagesViewed" JSONB,
    "messages" JSONB,
    "productInterest" TEXT,
    "purchaseIntent" INTEGER,
    "scoreBreakdown" JSONB,
    "lastScoredAt" TIMESTAMP(3),
    "firstSeenAt" TIMESTAMP(3),
    "lastActivityAt" TIMESTAMP(3),
    "convertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeDocument" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL DEFAULT 'PASTED',
    "sourceUrl" TEXT,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "content" TEXT NOT NULL,
    "summary" TEXT,
    "tags" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerJourney" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "strategyId" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "stages" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerJourney_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Experiment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "campaignId" TEXT,
    "name" TEXT NOT NULL,
    "hypothesis" TEXT,
    "variantA" JSONB NOT NULL,
    "variantB" JSONB NOT NULL,
    "metric" TEXT NOT NULL DEFAULT 'CONVERSION_RATE',
    "dimension" TEXT,
    "status" "ExperimentStatus" NOT NULL DEFAULT 'DRAFT',
    "result" JSONB,
    "winner" TEXT,
    "confidence" DOUBLE PRECISION,
    "sampleSize" JSONB,
    "durationDays" INTEGER,
    "successMetric" TEXT,
    "plan" JSONB,
    "resultSummary" TEXT,
    "strategyId" TEXT,
    "currentConfidence" DOUBLE PRECISION,
    "liftPct" DOUBLE PRECISION,
    "projectedEndAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Experiment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignLearning" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "sort" INTEGER NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'INSIGHT',
    "category" TEXT NOT NULL,
    "numberBadge" TEXT,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "keywords" TEXT[],
    "confidenceLabel" TEXT,
    "metricLabel" TEXT,
    "channelsLabel" TEXT,
    "metaLabel" TEXT,
    "sourceLabel" TEXT,
    "guardrail" TEXT,
    "evidence" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampaignLearning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InboxMessage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "socialAccountId" TEXT,
    "platform" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "category" "InboxCategory" NOT NULL DEFAULT 'OTHER',
    "categoryReason" TEXT,
    "status" "InboxStatus" NOT NULL DEFAULT 'NEW',
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InboxMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "trigger" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "action" TEXT NOT NULL,
    "config" JSONB,
    "runCount" INTEGER NOT NULL DEFAULT 0,
    "lastRunAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutomationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRun" (
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OK',
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Workflow" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "goal" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "trigger" JSONB NOT NULL,
    "steps" JSONB NOT NULL,
    "launchApprovalRequired" BOOLEAN NOT NULL DEFAULT false,
    "maxCreditsPerRun" INTEGER,
    "runCount" INTEGER NOT NULL DEFAULT 0,
    "lastRunAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Workflow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowRun" (
    "id" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "workflowVersion" INTEGER NOT NULL DEFAULT 1,
    "trigger" JSONB,
    "slotIso" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowStepRun" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "capabilityId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "input" JSONB,
    "output" JSONB,
    "durationMs" INTEGER,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowStepRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowVersion" (
    "id" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationSchedule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT 'Video autopilot',
    "prompt" TEXT NOT NULL,
    "style" TEXT NOT NULL DEFAULT 'Natural',
    "platforms" TEXT[] DEFAULT ARRAY['TikTok']::TEXT[],
    "accountIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "caption" TEXT,
    "hashtags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "kind" TEXT NOT NULL DEFAULT 'VIDEO_REEL',
    "assetType" TEXT,
    "subjectKind" TEXT,
    "subjectId" TEXT,
    "recurrence" TEXT NOT NULL DEFAULT 'HOURLY',
    "customDates" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[],
    "durationSeconds" INTEGER NOT NULL DEFAULT 15,
    "startAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nextRunAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "runCount" INTEGER NOT NULL DEFAULT 0,
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastError" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutomationSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Alert" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "severity" TEXT NOT NULL DEFAULT 'info',
    "href" TEXT,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuggestedReply" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "inboxMessageId" TEXT NOT NULL,
    "reply" TEXT NOT NULL,
    "rationale" TEXT,
    "needsApproval" BOOLEAN NOT NULL DEFAULT true,
    "actionType" TEXT NOT NULL DEFAULT 'REPLY',
    "leadQualification" TEXT,
    "status" "ReplyStatus" NOT NULL DEFAULT 'DRAFTED',
    "humanNote" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SuggestedReply_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdAccount" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "platform" "AdPlatform" NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "managerAccountId" TEXT,
    "token" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "metadata" JSONB,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdCreative" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "campaignId" TEXT,
    "adAccountId" TEXT,
    "adCampaignId" TEXT,
    "variant" TEXT NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'IMAGE',
    "primaryText" TEXT NOT NULL,
    "headline" TEXT NOT NULL,
    "description" TEXT,
    "cta" TEXT,
    "mediaPrompt" TEXT,
    "mediaAssetId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "performance" JSONB,
    "fatigued" BOOLEAN NOT NULL DEFAULT false,
    "fatiguedAt" TIMESTAMP(3),
    "fatigueNote" TEXT,
    "refreshSuggestions" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdCreative_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudienceSegment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "adAccountId" TEXT,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "description" TEXT,
    "definition" JSONB NOT NULL,
    "externalAudienceId" TEXT,
    "approxSize" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudienceSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdBudgetRecommendation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "adAccountId" TEXT,
    "campaignId" TEXT,
    "subject" TEXT NOT NULL,
    "cpa" DOUBLE PRECISION,
    "roas" DOUBLE PRECISION,
    "spend" DOUBLE PRECISION,
    "recommendation" TEXT NOT NULL,
    "reasoning" TEXT NOT NULL,
    "confidence" TEXT NOT NULL DEFAULT 'MEDIUM',
    "estimatedImpact" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdBudgetRecommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdCampaign" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "adAccountId" TEXT,
    "audienceSegmentId" TEXT,
    "name" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "objective" TEXT,
    "dailyBudget" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "externalCampaignId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdCampaignDaily" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "adCampaignId" TEXT NOT NULL,
    "adCreativeId" TEXT,
    "forDate" TIMESTAMP(3) NOT NULL,
    "impressions" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reach" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "clicks" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "spend" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "leads" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "conversions" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "revenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "frequency" DOUBLE PRECISION,
    "raw" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdCampaignDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdHook" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "adCreativeId" TEXT,
    "adAccountId" TEXT,
    "text" TEXT NOT NULL,
    "hookType" "HookType" NOT NULL DEFAULT 'OTHER',
    "platform" TEXT NOT NULL,
    "objective" TEXT,
    "audienceLabel" TEXT,
    "mediaAssetId" TEXT,
    "impressions" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "clicks" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "conversions" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "watchTimeSeconds" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "ctr" DOUBLE PRECISION,
    "cpa" DOUBLE PRECISION,
    "revenue" DOUBLE PRECISION,
    "performance" JSONB,
    "status" TEXT NOT NULL DEFAULT 'TRACKING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdHook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WinningCreative" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "sourceCreativeId" TEXT,
    "adAccountId" TEXT,
    "elementType" "WinningElementType" NOT NULL,
    "value" TEXT NOT NULL,
    "evidence" JSONB,
    "metrics" JSONB,
    "timesWon" INTEGER NOT NULL DEFAULT 1,
    "lastWonAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WinningCreative_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdAnalystReport" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "reportDate" TIMESTAMP(3) NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'DAILY',
    "summary" TEXT,
    "content" JSONB,
    "metrics" JSONB,
    "insights" JSONB,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "generatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdAnalystReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversionEvent" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "adCampaignId" TEXT,
    "adCreativeId" TEXT,
    "adAccountId" TEXT,
    "sourceKey" TEXT NOT NULL,
    "conversionId" TEXT NOT NULL,
    "eventType" "ConversionFunnelStage" NOT NULL,
    "value" DOUBLE PRECISION,
    "source" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConversionEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "leadId" TEXT,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "company" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "totalRevenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "firstPurchaseAt" TIMESTAMP(3),
    "lastPurchaseAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Deal" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "leadId" TEXT,
    "customerId" TEXT,
    "title" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "stage" TEXT NOT NULL DEFAULT 'NEW',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "probability" DOUBLE PRECISION,
    "expectedCloseDate" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "sourceCampaign" TEXT,
    "sourcePlatform" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Deal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Revenue" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "customerId" TEXT,
    "leadId" TEXT,
    "amount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT,
    "sourceCampaign" TEXT,
    "sourcePlatform" TEXT,
    "product" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sourceKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Revenue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingLearning" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "audience" TEXT,
    "platform" TEXT,
    "contentTopic" TEXT,
    "finding" TEXT NOT NULL,
    "confidence" "LearningConfidence" NOT NULL,
    "evidence" JSONB,
    "source" TEXT NOT NULL DEFAULT 'AD_ANALYTICS',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingLearning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingMemory" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "elementType" "MemoryElementType" NOT NULL,
    "value" TEXT NOT NULL,
    "evidence" JSONB,
    "confirmations" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingMemory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Recommendation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "priority" "RecommendationPriority" NOT NULL DEFAULT 'MEDIUM',
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "action" TEXT NOT NULL DEFAULT 'REVIEW',
    "actionLabel" TEXT,
    "href" TEXT,
    "source" TEXT NOT NULL DEFAULT 'ANALYSIS',
    "payload" JSONB,
    "status" "RecommendationStatus" NOT NULL DEFAULT 'OPEN',
    "tier" TEXT NOT NULL DEFAULT 'draft',
    "epistemic" TEXT NOT NULL DEFAULT 'inferred',
    "confidence" DOUBLE PRECISION,
    "confidenceBreakdown" JSONB,
    "strategyId" TEXT,
    "evidenceIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdByAgent" TEXT,
    "outcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Recommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutopilotConfig" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "level" "AutopilotLevel" NOT NULL DEFAULT 'ASSISTANT',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "limits" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutopilotConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "type" "RuleType" NOT NULL,
    "category" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "description" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "requestedById" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "snapshot" JSONB,
    "workflow" "ApprovalWorkflow" NOT NULL DEFAULT 'AGENCY',
    "stage" "ApprovalStage" NOT NULL DEFAULT 'AI_DRAFT',
    "assignedReviewerId" TEXT,
    "managerApproved" BOOLEAN,
    "clientApproved" BOOLEAN,
    "clientName" TEXT,
    "clientEmail" TEXT,
    "scheduledFor" TIMESTAMP(3),
    "note" TEXT,
    "submittedAt" TIMESTAMP(3),
    "managerReviewedAt" TIMESTAMP(3),
    "clientReviewedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "scheduledAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApprovalRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CollaborationTask" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "createdById" TEXT,
    "assigneeId" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "TaskStatus" NOT NULL DEFAULT 'OPEN',
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "dueAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CollaborationTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Comment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "authorId" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "parentId" TEXT,
    "mentions" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityLog" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "userId" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "action" "ActivityAction" NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EntityVersion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "createdById" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EntityVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfferRecommendation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "productIds" JSONB NOT NULL,
    "offerType" "OfferRecommendationType" NOT NULL,
    "headline" TEXT NOT NULL,
    "discountPct" DOUBLE PRECISION,
    "priceFloor" DOUBLE PRECISION,
    "marginAfter" DOUBLE PRECISION NOT NULL,
    "viable" BOOLEAN NOT NULL,
    "rationale" TEXT NOT NULL,
    "status" "OfferRecommendationStatus" NOT NULL DEFAULT 'OPEN',
    "generatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfferRecommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PricingSimulation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "currentPrice" DOUBLE PRECISION NOT NULL,
    "newPrice" DOUBLE PRECISION NOT NULL,
    "priceDeltaPct" DOUBLE PRECISION NOT NULL,
    "volumeDeltaPct" DOUBLE PRECISION NOT NULL,
    "projectedUnits" DOUBLE PRECISION NOT NULL,
    "projectedRevenue" DOUBLE PRECISION NOT NULL,
    "currentContribution" DOUBLE PRECISION NOT NULL,
    "projectedContribution" DOUBLE PRECISION NOT NULL,
    "contributionDelta" DOUBLE PRECISION NOT NULL,
    "revenueMaxPrice" DOUBLE PRECISION NOT NULL,
    "priceFloor" DOUBLE PRECISION NOT NULL,
    "elasticity" DOUBLE PRECISION NOT NULL DEFAULT -2,
    "recommendation" "PricingRecommendation" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PricingSimulation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingHealthSnapshot" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "composite" INTEGER NOT NULL,
    "rating" TEXT NOT NULL,
    "weakest" TEXT,
    "dimensions" JSONB NOT NULL,
    "revenueLast30" DOUBLE PRECISION NOT NULL,
    "revenuePrev30" DOUBLE PRECISION NOT NULL,
    "roas" DOUBLE PRECISION NOT NULL,
    "leadCount" INTEGER NOT NULL,
    "leadPrev" INTEGER NOT NULL,
    "conversions" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingHealthSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Evidence" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT,
    "source" "EvidenceSource" NOT NULL,
    "sourceId" TEXT,
    "sourceType" TEXT,
    "excerpt" TEXT,
    "rawValue" JSONB,
    "scope" TEXT,
    "scopeId" TEXT,
    "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanAssumption" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "strategyId" TEXT,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'METRIC_STABILITY',
    "currentValue" DOUBLE PRECISION,
    "unit" TEXT,
    "baselineValue" DOUBLE PRECISION,
    "baselineWindow" TEXT DEFAULT '30d',
    "minValue" DOUBLE PRECISION,
    "maxValue" DOUBLE PRECISION,
    "tolerancePct" DOUBLE PRECISION,
    "evidenceIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sourceType" TEXT,
    "epistemic" TEXT NOT NULL DEFAULT 'predicted',
    "severity" TEXT NOT NULL DEFAULT 'IMPORTANT',
    "impactIfBroken" TEXT,
    "state" "AssumptionState" NOT NULL DEFAULT 'HOLDING',
    "lastCheckedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brokenAt" TIMESTAMP(3),
    "brokenValue" DOUBLE PRECISION,
    "resolvedAt" TIMESTAMP(3),
    "createdByAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlanAssumption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FunnelFact" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "stage" "FunnelStage" NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,
    "sourceDomain" TEXT,
    "confidence" TEXT DEFAULT 'high',
    "attributionModel" TEXT,
    "campaignBreakdown" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FunnelFact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerCohort" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "cohortMonth" DATE NOT NULL,
    "customerCount" INTEGER NOT NULL DEFAULT 0,
    "revenueMonth1" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "revenueMonth3" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "revenueMonth6" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "revenueMonth12" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "ltv12mo" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerCohort_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentCalibration" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "agentName" TEXT NOT NULL,
    "taskType" TEXT NOT NULL,
    "windowSize" INTEGER NOT NULL DEFAULT 100,
    "correctCount" INTEGER NOT NULL DEFAULT 0,
    "totalCount" INTEGER NOT NULL DEFAULT 0,
    "calibrationFactor" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "lastUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentCalibration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShareToken" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "strategyId" TEXT NOT NULL,
    "createdBy" TEXT,
    "scope" "ShareScope" NOT NULL DEFAULT 'FULL_PLAN',
    "includedSections" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "maxViews" INTEGER,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "requirePassword" BOOLEAN NOT NULL DEFAULT false,
    "passwordHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShareToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShareView" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "shareTokenId" TEXT NOT NULL,
    "ipHash" TEXT,
    "userAgent" TEXT,
    "referrer" TEXT,
    "viewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShareView_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LandingPage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "template" TEXT NOT NULL DEFAULT 'product',
    "trafficSource" TEXT,
    "goal" TEXT,
    "personaId" TEXT,
    "campaignId" TEXT,
    "hero" JSONB,
    "sections" JSONB,
    "seo" JSONB,
    "variantOfId" TEXT,
    "abTestId" TEXT,
    "previewToken" TEXT,
    "customDomain" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LandingPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Plan" (
    "id" TEXT NOT NULL,
    "tier" "PlanTier" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "priceCents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'usd',
    "interval" TEXT NOT NULL DEFAULT 'month',
    "creemProductId" TEXT,
    "limits" JSONB,
    "features" JSONB,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "creemCustomerId" TEXT,
    "creemSubscriptionId" TEXT,
    "creemProductId" TEXT,
    "currentPeriodEnd" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "trialEndsAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreemEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreemEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiCreditWallet" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "monthlyAllocation" INTEGER NOT NULL DEFAULT 0,
    "rolloverCredits" INTEGER NOT NULL DEFAULT 0,
    "periodStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiCreditWallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiCreditLedger" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "feature" TEXT,
    "step" TEXT,
    "referenceId" TEXT,
    "providerRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiCreditLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AskConversation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AskConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AskMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AskMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Account_provider_providerAccountId_key" ON "Account"("provider", "providerAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "Session_sessionToken_key" ON "Session"("sessionToken");

-- CreateIndex
CREATE UNIQUE INDEX "VerificationToken_token_key" ON "VerificationToken"("token");

-- CreateIndex
CREATE UNIQUE INDEX "VerificationToken_identifier_token_key" ON "VerificationToken"("identifier", "token");

-- CreateIndex
CREATE INDEX "PasswordResetToken_email_idx" ON "PasswordResetToken"("email");

-- CreateIndex
CREATE INDEX "PasswordResetToken_expiresAt_idx" ON "PasswordResetToken"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "UserOrganization_userId_organizationId_key" ON "UserOrganization"("userId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "OnboardingSession_organizationId_key" ON "OnboardingSession"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessBrain_organizationId_key" ON "BusinessBrain"("organizationId");

-- CreateIndex
CREATE INDEX "Product_organizationId_idx" ON "Product"("organizationId");

-- CreateIndex
CREATE INDEX "Product_businessBrainId_idx" ON "Product"("businessBrainId");

-- CreateIndex
CREATE INDEX "Service_organizationId_idx" ON "Service"("organizationId");

-- CreateIndex
CREATE INDEX "Service_businessBrainId_idx" ON "Service"("businessBrainId");

-- CreateIndex
CREATE INDEX "Audience_organizationId_idx" ON "Audience"("organizationId");

-- CreateIndex
CREATE INDEX "Audience_businessBrainId_idx" ON "Audience"("businessBrainId");

-- CreateIndex
CREATE INDEX "Brand_organizationId_idx" ON "Brand"("organizationId");

-- CreateIndex
CREATE INDEX "Brand_businessBrainId_idx" ON "Brand"("businessBrainId");

-- CreateIndex
CREATE INDEX "Competitor_organizationId_idx" ON "Competitor"("organizationId");

-- CreateIndex
CREATE INDEX "Competitor_businessBrainId_idx" ON "Competitor"("businessBrainId");

-- CreateIndex
CREATE INDEX "CompetitorSnapshot_organizationId_snapshotDate_idx" ON "CompetitorSnapshot"("organizationId", "snapshotDate");

-- CreateIndex
CREATE INDEX "CompetitorSnapshot_competitorId_platform_idx" ON "CompetitorSnapshot"("competitorId", "platform");

-- CreateIndex
CREATE UNIQUE INDEX "CompetitorSnapshot_competitorId_snapshotDate_key" ON "CompetitorSnapshot"("competitorId", "snapshotDate");

-- CreateIndex
CREATE INDEX "MarketingHistory_organizationId_idx" ON "MarketingHistory"("organizationId");

-- CreateIndex
CREATE INDEX "MarketingHistory_businessBrainId_idx" ON "MarketingHistory"("businessBrainId");

-- CreateIndex
CREATE INDEX "MarketingAudit_organizationId_idx" ON "MarketingAudit"("organizationId");

-- CreateIndex
CREATE INDEX "MarketingAudit_businessBrainId_idx" ON "MarketingAudit"("businessBrainId");

-- CreateIndex
CREATE INDEX "MarketReport_organizationId_idx" ON "MarketReport"("organizationId");

-- CreateIndex
CREATE INDEX "MarketReport_businessBrainId_idx" ON "MarketReport"("businessBrainId");

-- CreateIndex
CREATE INDEX "CustomerPersona_organizationId_idx" ON "CustomerPersona"("organizationId");

-- CreateIndex
CREATE INDEX "CustomerPersona_businessBrainId_idx" ON "CustomerPersona"("businessBrainId");

-- CreateIndex
CREATE INDEX "Positioning_organizationId_idx" ON "Positioning"("organizationId");

-- CreateIndex
CREATE INDEX "Positioning_businessBrainId_idx" ON "Positioning"("businessBrainId");

-- CreateIndex
CREATE INDEX "BrandNameIdea_organizationId_idx" ON "BrandNameIdea"("organizationId");

-- CreateIndex
CREATE INDEX "BrandNameIdea_businessBrainId_idx" ON "BrandNameIdea"("businessBrainId");

-- CreateIndex
CREATE INDEX "BrandBook_organizationId_idx" ON "BrandBook"("organizationId");

-- CreateIndex
CREATE INDEX "BrandBook_businessBrainId_idx" ON "BrandBook"("businessBrainId");

-- CreateIndex
CREATE INDEX "AiUsage_organizationId_idx" ON "AiUsage"("organizationId");

-- CreateIndex
CREATE INDEX "AiUsage_feature_idx" ON "AiUsage"("feature");

-- CreateIndex
CREATE INDEX "AiUsage_createdAt_idx" ON "AiUsage"("createdAt");

-- CreateIndex
CREATE INDEX "AiUsage_finishReason_idx" ON "AiUsage"("finishReason");

-- CreateIndex
CREATE INDEX "MarketingStrategy_organizationId_idx" ON "MarketingStrategy"("organizationId");

-- CreateIndex
CREATE INDEX "MarketingStrategy_businessBrainId_idx" ON "MarketingStrategy"("businessBrainId");

-- CreateIndex
CREATE INDEX "ContentCalendar_organizationId_idx" ON "ContentCalendar"("organizationId");

-- CreateIndex
CREATE INDEX "ContentCalendar_businessBrainId_idx" ON "ContentCalendar"("businessBrainId");

-- CreateIndex
CREATE INDEX "ContentCalendar_strategyId_idx" ON "ContentCalendar"("strategyId");

-- CreateIndex
CREATE INDEX "ContentCalendar_organizationId_month_idx" ON "ContentCalendar"("organizationId", "month");

-- CreateIndex
CREATE INDEX "ContentAsset_organizationId_idx" ON "ContentAsset"("organizationId");

-- CreateIndex
CREATE INDEX "ContentAsset_organizationId_type_idx" ON "ContentAsset"("organizationId", "type");

-- CreateIndex
CREATE INDEX "ContentAsset_batchId_idx" ON "ContentAsset"("batchId");

-- CreateIndex
CREATE INDEX "ContentAsset_strategyId_idx" ON "ContentAsset"("strategyId");

-- CreateIndex
CREATE INDEX "ContentBatch_organizationId_idx" ON "ContentBatch"("organizationId");

-- CreateIndex
CREATE INDEX "ContentBatch_strategyId_idx" ON "ContentBatch"("strategyId");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessBrainCompleteness_organizationId_key" ON "BusinessBrainCompleteness"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessBrainCompleteness_businessBrainId_key" ON "BusinessBrainCompleteness"("businessBrainId");

-- CreateIndex
CREATE INDEX "BusinessBrainCompleteness_organizationId_idx" ON "BusinessBrainCompleteness"("organizationId");

-- CreateIndex
CREATE INDEX "ProductImage_organizationId_idx" ON "ProductImage"("organizationId");

-- CreateIndex
CREATE INDEX "MediaAsset_organizationId_idx" ON "MediaAsset"("organizationId");

-- CreateIndex
CREATE INDEX "MediaAsset_organizationId_kind_idx" ON "MediaAsset"("organizationId", "kind");

-- CreateIndex
CREATE INDEX "MediaAsset_sourceImageId_idx" ON "MediaAsset"("sourceImageId");

-- CreateIndex
CREATE INDEX "MediaAsset_contentAssetId_idx" ON "MediaAsset"("contentAssetId");

-- CreateIndex
CREATE INDEX "VideoProject_organizationId_status_idx" ON "VideoProject"("organizationId", "status");

-- CreateIndex
CREATE INDEX "VideoProject_strategyId_idx" ON "VideoProject"("strategyId");

-- CreateIndex
CREATE INDEX "VideoVariant_projectId_idx" ON "VideoVariant"("projectId");

-- CreateIndex
CREATE INDEX "VideoVariant_contentAssetId_idx" ON "VideoVariant"("contentAssetId");

-- CreateIndex
CREATE INDEX "VideoVariant_mediaAssetId_idx" ON "VideoVariant"("mediaAssetId");

-- CreateIndex
CREATE INDEX "SourceVideo_organizationId_status_idx" ON "SourceVideo"("organizationId", "status");

-- CreateIndex
CREATE INDEX "VideoClip_sourceVideoId_idx" ON "VideoClip"("sourceVideoId");

-- CreateIndex
CREATE INDEX "VideoClip_mediaAssetId_idx" ON "VideoClip"("mediaAssetId");

-- CreateIndex
CREATE INDEX "RepurposeProject_organizationId_status_idx" ON "RepurposeProject"("organizationId", "status");

-- CreateIndex
CREATE INDEX "RepurposeProject_sourceVideoId_idx" ON "RepurposeProject"("sourceVideoId");

-- CreateIndex
CREATE INDEX "RepurposeProject_batchId_idx" ON "RepurposeProject"("batchId");

-- CreateIndex
CREATE INDEX "SocialAccount_organizationId_platform_idx" ON "SocialAccount"("organizationId", "platform");

-- CreateIndex
CREATE INDEX "SocialAccount_organizationId_warmupStatus_idx" ON "SocialAccount"("organizationId", "warmupStatus");

-- CreateIndex
CREATE UNIQUE INDEX "SocialAccount_organizationId_platform_username_key" ON "SocialAccount"("organizationId", "platform", "username");

-- CreateIndex
CREATE INDEX "PendingSocialConnection_organizationId_idx" ON "PendingSocialConnection"("organizationId");

-- CreateIndex
CREATE INDEX "PendingSocialConnection_expiresAt_idx" ON "PendingSocialConnection"("expiresAt");

-- CreateIndex
CREATE INDEX "SocialWarmupTask_organizationId_socialAccountId_idx" ON "SocialWarmupTask"("organizationId", "socialAccountId");

-- CreateIndex
CREATE INDEX "SocialWarmupTask_socialAccountId_day_idx" ON "SocialWarmupTask"("socialAccountId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "SocialWarmupTask_socialAccountId_day_taskKey_key" ON "SocialWarmupTask"("socialAccountId", "day", "taskKey");

-- CreateIndex
CREATE INDEX "PublishTarget_socialAccountId_idx" ON "PublishTarget"("socialAccountId");

-- CreateIndex
CREATE INDEX "PublishTarget_mediaAssetId_idx" ON "PublishTarget"("mediaAssetId");

-- CreateIndex
CREATE INDEX "PublishTarget_campaignId_idx" ON "PublishTarget"("campaignId");

-- CreateIndex
CREATE INDEX "PublishTarget_status_idx" ON "PublishTarget"("status");

-- CreateIndex
CREATE INDEX "PublishTarget_scheduledFor_idx" ON "PublishTarget"("scheduledFor");

-- CreateIndex
CREATE UNIQUE INDEX "PublishTarget_contentAssetId_socialAccountId_key" ON "PublishTarget"("contentAssetId", "socialAccountId");

-- CreateIndex
CREATE INDEX "Campaign_organizationId_status_idx" ON "Campaign"("organizationId", "status");

-- CreateIndex
CREATE INDEX "AdsRecommendation_organizationId_status_idx" ON "AdsRecommendation"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AdsLaunch_recommendationId_key" ON "AdsLaunch"("recommendationId");

-- CreateIndex
CREATE INDEX "AdsLaunch_organizationId_status_idx" ON "AdsLaunch"("organizationId", "status");

-- CreateIndex
CREATE INDEX "PostAnalytics_organizationId_snapshotDate_idx" ON "PostAnalytics"("organizationId", "snapshotDate");

-- CreateIndex
CREATE INDEX "PostAnalytics_publishTargetId_idx" ON "PostAnalytics"("publishTargetId");

-- CreateIndex
CREATE INDEX "PostAnalytics_organizationId_businessBrainId_idx" ON "PostAnalytics"("organizationId", "businessBrainId");

-- CreateIndex
CREATE INDEX "PostAnalytics_snapshotDate_idx" ON "PostAnalytics"("snapshotDate");

-- CreateIndex
CREATE UNIQUE INDEX "PostAnalytics_publishTargetId_snapshotDate_key" ON "PostAnalytics"("publishTargetId", "snapshotDate");

-- CreateIndex
CREATE INDEX "Trend_organizationId_status_platform_idx" ON "Trend"("organizationId", "status", "platform");

-- CreateIndex
CREATE INDEX "Trend_organizationId_category_idx" ON "Trend"("organizationId", "category");

-- CreateIndex
CREATE INDEX "Trend_expiresAt_status_idx" ON "Trend"("expiresAt", "status");

-- CreateIndex
CREATE INDEX "Trend_detectedAt_idx" ON "Trend"("detectedAt");

-- CreateIndex
CREATE INDEX "Lead_organizationId_status_idx" ON "Lead"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Lead_organizationId_score_idx" ON "Lead"("organizationId", "score");

-- CreateIndex
CREATE INDEX "Lead_organizationId_source_idx" ON "Lead"("organizationId", "source");

-- CreateIndex
CREATE INDEX "Lead_organizationId_adCampaignId_idx" ON "Lead"("organizationId", "adCampaignId");

-- CreateIndex
CREATE INDEX "KnowledgeDocument_organizationId_createdAt_idx" ON "KnowledgeDocument"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "CustomerJourney_organizationId_createdAt_idx" ON "CustomerJourney"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "Experiment_organizationId_status_idx" ON "Experiment"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Experiment_organizationId_strategyId_idx" ON "Experiment"("organizationId", "strategyId");

-- CreateIndex
CREATE INDEX "Experiment_campaignId_idx" ON "Experiment"("campaignId");

-- CreateIndex
CREATE INDEX "CampaignLearning_organizationId_category_idx" ON "CampaignLearning"("organizationId", "category");

-- CreateIndex
CREATE INDEX "CampaignLearning_organizationId_sort_idx" ON "CampaignLearning"("organizationId", "sort");

-- CreateIndex
CREATE INDEX "InboxMessage_organizationId_status_idx" ON "InboxMessage"("organizationId", "status");

-- CreateIndex
CREATE INDEX "InboxMessage_organizationId_category_idx" ON "InboxMessage"("organizationId", "category");

-- CreateIndex
CREATE INDEX "AutomationRule_organizationId_enabled_idx" ON "AutomationRule"("organizationId", "enabled");

-- CreateIndex
CREATE INDEX "AutomationRule_organizationId_trigger_idx" ON "AutomationRule"("organizationId", "trigger");

-- CreateIndex
CREATE INDEX "AutomationRun_ruleId_createdAt_idx" ON "AutomationRun"("ruleId", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationRun_organizationId_createdAt_idx" ON "AutomationRun"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "Workflow_organizationId_status_idx" ON "Workflow"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Workflow_organizationId_nextRunAt_idx" ON "Workflow"("organizationId", "nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowRun_idempotencyKey_key" ON "WorkflowRun"("idempotencyKey");

-- CreateIndex
CREATE INDEX "WorkflowRun_workflowId_createdAt_idx" ON "WorkflowRun"("workflowId", "createdAt");

-- CreateIndex
CREATE INDEX "WorkflowRun_organizationId_createdAt_idx" ON "WorkflowRun"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "WorkflowStepRun_runId_idx" ON "WorkflowStepRun"("runId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowStepRun_runId_stepId_key" ON "WorkflowStepRun"("runId", "stepId");

-- CreateIndex
CREATE INDEX "WorkflowVersion_workflowId_version_idx" ON "WorkflowVersion"("workflowId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowVersion_workflowId_version_key" ON "WorkflowVersion"("workflowId", "version");

-- CreateIndex
CREATE INDEX "AutomationSchedule_organizationId_enabled_nextRunAt_idx" ON "AutomationSchedule"("organizationId", "enabled", "nextRunAt");

-- CreateIndex
CREATE INDEX "Alert_organizationId_read_idx" ON "Alert"("organizationId", "read");

-- CreateIndex
CREATE INDEX "Alert_organizationId_createdAt_idx" ON "Alert"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SuggestedReply_inboxMessageId_key" ON "SuggestedReply"("inboxMessageId");

-- CreateIndex
CREATE INDEX "SuggestedReply_organizationId_status_idx" ON "SuggestedReply"("organizationId", "status");

-- CreateIndex
CREATE INDEX "AdAccount_organizationId_status_idx" ON "AdAccount"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AdAccount_organizationId_platform_externalAccountId_key" ON "AdAccount"("organizationId", "platform", "externalAccountId");

-- CreateIndex
CREATE INDEX "AdCreative_organizationId_campaignId_idx" ON "AdCreative"("organizationId", "campaignId");

-- CreateIndex
CREATE INDEX "AdCreative_organizationId_status_idx" ON "AdCreative"("organizationId", "status");

-- CreateIndex
CREATE INDEX "AdCreative_organizationId_adCampaignId_idx" ON "AdCreative"("organizationId", "adCampaignId");

-- CreateIndex
CREATE INDEX "AudienceSegment_organizationId_type_idx" ON "AudienceSegment"("organizationId", "type");

-- CreateIndex
CREATE INDEX "AudienceSegment_organizationId_status_idx" ON "AudienceSegment"("organizationId", "status");

-- CreateIndex
CREATE INDEX "AdBudgetRecommendation_organizationId_status_idx" ON "AdBudgetRecommendation"("organizationId", "status");

-- CreateIndex
CREATE INDEX "AdBudgetRecommendation_organizationId_createdAt_idx" ON "AdBudgetRecommendation"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "AdCampaign_organizationId_status_idx" ON "AdCampaign"("organizationId", "status");

-- CreateIndex
CREATE INDEX "AdCampaign_organizationId_platform_idx" ON "AdCampaign"("organizationId", "platform");

-- CreateIndex
CREATE INDEX "AdCampaignDaily_organizationId_forDate_idx" ON "AdCampaignDaily"("organizationId", "forDate");

-- CreateIndex
CREATE INDEX "AdCampaignDaily_organizationId_adCreativeId_idx" ON "AdCampaignDaily"("organizationId", "adCreativeId");

-- CreateIndex
CREATE UNIQUE INDEX "AdCampaignDaily_adCampaignId_adCreativeId_forDate_key" ON "AdCampaignDaily"("adCampaignId", "adCreativeId", "forDate");

-- CreateIndex
CREATE INDEX "AdHook_organizationId_hookType_idx" ON "AdHook"("organizationId", "hookType");

-- CreateIndex
CREATE INDEX "AdHook_organizationId_status_idx" ON "AdHook"("organizationId", "status");

-- CreateIndex
CREATE INDEX "WinningCreative_organizationId_elementType_idx" ON "WinningCreative"("organizationId", "elementType");

-- CreateIndex
CREATE INDEX "WinningCreative_organizationId_status_idx" ON "WinningCreative"("organizationId", "status");

-- CreateIndex
CREATE INDEX "AdAnalystReport_organizationId_createdAt_idx" ON "AdAnalystReport"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AdAnalystReport_organizationId_reportDate_key" ON "AdAnalystReport"("organizationId", "reportDate");

-- CreateIndex
CREATE INDEX "ConversionEvent_organizationId_eventType_idx" ON "ConversionEvent"("organizationId", "eventType");

-- CreateIndex
CREATE INDEX "ConversionEvent_organizationId_conversionId_idx" ON "ConversionEvent"("organizationId", "conversionId");

-- CreateIndex
CREATE INDEX "ConversionEvent_organizationId_occurredAt_idx" ON "ConversionEvent"("organizationId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "ConversionEvent_organizationId_sourceKey_key" ON "ConversionEvent"("organizationId", "sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_leadId_key" ON "Customer"("leadId");

-- CreateIndex
CREATE INDEX "Customer_organizationId_status_idx" ON "Customer"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Customer_organizationId_createdAt_idx" ON "Customer"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "Deal_organizationId_status_idx" ON "Deal"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Deal_organizationId_stage_idx" ON "Deal"("organizationId", "stage");

-- CreateIndex
CREATE INDEX "Deal_leadId_idx" ON "Deal"("leadId");

-- CreateIndex
CREATE INDEX "Deal_customerId_idx" ON "Deal"("customerId");

-- CreateIndex
CREATE INDEX "Revenue_organizationId_occurredAt_idx" ON "Revenue"("organizationId", "occurredAt");

-- CreateIndex
CREATE INDEX "Revenue_customerId_idx" ON "Revenue"("customerId");

-- CreateIndex
CREATE INDEX "Revenue_organizationId_sourcePlatform_idx" ON "Revenue"("organizationId", "sourcePlatform");

-- CreateIndex
CREATE INDEX "Revenue_organizationId_product_idx" ON "Revenue"("organizationId", "product");

-- CreateIndex
CREATE UNIQUE INDEX "Revenue_organizationId_sourceKey_key" ON "Revenue"("organizationId", "sourceKey");

-- CreateIndex
CREATE INDEX "MarketingLearning_organizationId_status_idx" ON "MarketingLearning"("organizationId", "status");

-- CreateIndex
CREATE INDEX "MarketingLearning_organizationId_source_idx" ON "MarketingLearning"("organizationId", "source");

-- CreateIndex
CREATE INDEX "MarketingLearning_organizationId_platform_idx" ON "MarketingLearning"("organizationId", "platform");

-- CreateIndex
CREATE INDEX "MarketingMemory_organizationId_elementType_idx" ON "MarketingMemory"("organizationId", "elementType");

-- CreateIndex
CREATE INDEX "MarketingMemory_organizationId_status_idx" ON "MarketingMemory"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingMemory_organizationId_businessBrainId_elementType__key" ON "MarketingMemory"("organizationId", "businessBrainId", "elementType", "value");

-- CreateIndex
CREATE INDEX "Recommendation_organizationId_strategyId_idx" ON "Recommendation"("organizationId", "strategyId");

-- CreateIndex
CREATE INDEX "Recommendation_organizationId_status_idx" ON "Recommendation"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Recommendation_organizationId_priority_idx" ON "Recommendation"("organizationId", "priority");

-- CreateIndex
CREATE INDEX "Recommendation_organizationId_source_idx" ON "Recommendation"("organizationId", "source");

-- CreateIndex
CREATE INDEX "AutopilotConfig_organizationId_level_idx" ON "AutopilotConfig"("organizationId", "level");

-- CreateIndex
CREATE UNIQUE INDEX "AutopilotConfig_organizationId_businessBrainId_key" ON "AutopilotConfig"("organizationId", "businessBrainId");

-- CreateIndex
CREATE INDEX "MarketingRule_organizationId_enabled_idx" ON "MarketingRule"("organizationId", "enabled");

-- CreateIndex
CREATE INDEX "MarketingRule_organizationId_category_idx" ON "MarketingRule"("organizationId", "category");

-- CreateIndex
CREATE INDEX "ApprovalRequest_organizationId_stage_idx" ON "ApprovalRequest"("organizationId", "stage");

-- CreateIndex
CREATE INDEX "ApprovalRequest_entityType_entityId_idx" ON "ApprovalRequest"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "ApprovalRequest_assignedReviewerId_idx" ON "ApprovalRequest"("assignedReviewerId");

-- CreateIndex
CREATE INDEX "CollaborationTask_organizationId_status_idx" ON "CollaborationTask"("organizationId", "status");

-- CreateIndex
CREATE INDEX "CollaborationTask_organizationId_assigneeId_idx" ON "CollaborationTask"("organizationId", "assigneeId");

-- CreateIndex
CREATE INDEX "CollaborationTask_organizationId_entityType_entityId_idx" ON "CollaborationTask"("organizationId", "entityType", "entityId");

-- CreateIndex
CREATE INDEX "Comment_entityType_entityId_createdAt_idx" ON "Comment"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "Comment_organizationId_createdAt_idx" ON "Comment"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "ActivityLog_organizationId_entityType_entityId_createdAt_idx" ON "ActivityLog"("organizationId", "entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "ActivityLog_organizationId_createdAt_idx" ON "ActivityLog"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "EntityVersion_organizationId_entityType_entityId_idx" ON "EntityVersion"("organizationId", "entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "EntityVersion_entityType_entityId_version_key" ON "EntityVersion"("entityType", "entityId", "version");

-- CreateIndex
CREATE INDEX "OfferRecommendation_organizationId_status_idx" ON "OfferRecommendation"("organizationId", "status");

-- CreateIndex
CREATE INDEX "PricingSimulation_organizationId_createdAt_idx" ON "PricingSimulation"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "MarketingHealthSnapshot_organizationId_createdAt_idx" ON "MarketingHealthSnapshot"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "Evidence_organizationId_source_idx" ON "Evidence"("organizationId", "source");

-- CreateIndex
CREATE INDEX "Evidence_organizationId_scope_scopeId_idx" ON "Evidence"("organizationId", "scope", "scopeId");

-- CreateIndex
CREATE INDEX "Evidence_organizationId_observedAt_idx" ON "Evidence"("organizationId", "observedAt");

-- CreateIndex
CREATE INDEX "PlanAssumption_organizationId_state_idx" ON "PlanAssumption"("organizationId", "state");

-- CreateIndex
CREATE INDEX "PlanAssumption_organizationId_strategyId_idx" ON "PlanAssumption"("organizationId", "strategyId");

-- CreateIndex
CREATE UNIQUE INDEX "PlanAssumption_organizationId_strategyId_key_key" ON "PlanAssumption"("organizationId", "strategyId", "key");

-- CreateIndex
CREATE INDEX "FunnelFact_organizationId_date_idx" ON "FunnelFact"("organizationId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "FunnelFact_organizationId_date_stage_key" ON "FunnelFact"("organizationId", "date", "stage");

-- CreateIndex
CREATE INDEX "CustomerCohort_organizationId_cohortMonth_idx" ON "CustomerCohort"("organizationId", "cohortMonth");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerCohort_organizationId_cohortMonth_key" ON "CustomerCohort"("organizationId", "cohortMonth");

-- CreateIndex
CREATE UNIQUE INDEX "AgentCalibration_organizationId_agentName_taskType_key" ON "AgentCalibration"("organizationId", "agentName", "taskType");

-- CreateIndex
CREATE UNIQUE INDEX "ShareToken_tokenHash_key" ON "ShareToken"("tokenHash");

-- CreateIndex
CREATE INDEX "ShareToken_organizationId_strategyId_idx" ON "ShareToken"("organizationId", "strategyId");

-- CreateIndex
CREATE INDEX "ShareView_shareTokenId_viewedAt_idx" ON "ShareView"("shareTokenId", "viewedAt");

-- CreateIndex
CREATE UNIQUE INDEX "LandingPage_previewToken_key" ON "LandingPage"("previewToken");

-- CreateIndex
CREATE UNIQUE INDEX "LandingPage_customDomain_key" ON "LandingPage"("customDomain");

-- CreateIndex
CREATE INDEX "LandingPage_organizationId_status_idx" ON "LandingPage"("organizationId", "status");

-- CreateIndex
CREATE INDEX "LandingPage_businessBrainId_idx" ON "LandingPage"("businessBrainId");

-- CreateIndex
CREATE UNIQUE INDEX "LandingPage_organizationId_slug_key" ON "LandingPage"("organizationId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "Plan_tier_key" ON "Plan"("tier");

-- CreateIndex
CREATE UNIQUE INDEX "Plan_creemProductId_key" ON "Plan"("creemProductId");

-- CreateIndex
CREATE INDEX "Plan_isActive_sortOrder_idx" ON "Plan"("isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_organizationId_key" ON "Subscription"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_creemCustomerId_key" ON "Subscription"("creemCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_creemSubscriptionId_key" ON "Subscription"("creemSubscriptionId");

-- CreateIndex
CREATE INDEX "Subscription_planId_idx" ON "Subscription"("planId");

-- CreateIndex
CREATE INDEX "Subscription_status_idx" ON "Subscription"("status");

-- CreateIndex
CREATE UNIQUE INDEX "AiCreditWallet_organizationId_key" ON "AiCreditWallet"("organizationId");

-- CreateIndex
CREATE INDEX "AiCreditWallet_organizationId_idx" ON "AiCreditWallet"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "AiCreditLedger_providerRef_key" ON "AiCreditLedger"("providerRef");

-- CreateIndex
CREATE INDEX "AiCreditLedger_organizationId_createdAt_idx" ON "AiCreditLedger"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "AiCreditLedger_referenceId_idx" ON "AiCreditLedger"("referenceId");

-- CreateIndex
CREATE INDEX "AskConversation_organizationId_updatedAt_idx" ON "AskConversation"("organizationId", "updatedAt");

-- CreateIndex
CREATE INDEX "AskMessage_conversationId_createdAt_idx" ON "AskMessage"("conversationId", "createdAt");

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserOrganization" ADD CONSTRAINT "UserOrganization_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserOrganization" ADD CONSTRAINT "UserOrganization_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingSession" ADD CONSTRAINT "OnboardingSession_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessBrain" ADD CONSTRAINT "BusinessBrain_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Service" ADD CONSTRAINT "Service_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Service" ADD CONSTRAINT "Service_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Audience" ADD CONSTRAINT "Audience_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Audience" ADD CONSTRAINT "Audience_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Brand" ADD CONSTRAINT "Brand_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Brand" ADD CONSTRAINT "Brand_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Competitor" ADD CONSTRAINT "Competitor_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Competitor" ADD CONSTRAINT "Competitor_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompetitorSnapshot" ADD CONSTRAINT "CompetitorSnapshot_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "Competitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompetitorSnapshot" ADD CONSTRAINT "CompetitorSnapshot_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompetitorSnapshot" ADD CONSTRAINT "CompetitorSnapshot_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingHistory" ADD CONSTRAINT "MarketingHistory_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingHistory" ADD CONSTRAINT "MarketingHistory_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingAudit" ADD CONSTRAINT "MarketingAudit_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingAudit" ADD CONSTRAINT "MarketingAudit_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketReport" ADD CONSTRAINT "MarketReport_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketReport" ADD CONSTRAINT "MarketReport_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPersona" ADD CONSTRAINT "CustomerPersona_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPersona" ADD CONSTRAINT "CustomerPersona_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Positioning" ADD CONSTRAINT "Positioning_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Positioning" ADD CONSTRAINT "Positioning_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandNameIdea" ADD CONSTRAINT "BrandNameIdea_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandNameIdea" ADD CONSTRAINT "BrandNameIdea_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandBook" ADD CONSTRAINT "BrandBook_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandBook" ADD CONSTRAINT "BrandBook_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingStrategy" ADD CONSTRAINT "MarketingStrategy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingStrategy" ADD CONSTRAINT "MarketingStrategy_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingStrategy" ADD CONSTRAINT "MarketingStrategy_evolvedFromId_fkey" FOREIGN KEY ("evolvedFromId") REFERENCES "MarketingStrategy"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingStrategy" ADD CONSTRAINT "MarketingStrategy_parentStrategyId_fkey" FOREIGN KEY ("parentStrategyId") REFERENCES "MarketingStrategy"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingStrategy" ADD CONSTRAINT "MarketingStrategy_supersededById_fkey" FOREIGN KEY ("supersededById") REFERENCES "MarketingStrategy"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentCalendar" ADD CONSTRAINT "ContentCalendar_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentCalendar" ADD CONSTRAINT "ContentCalendar_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentCalendar" ADD CONSTRAINT "ContentCalendar_strategyId_fkey" FOREIGN KEY ("strategyId") REFERENCES "MarketingStrategy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentAsset" ADD CONSTRAINT "ContentAsset_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentAsset" ADD CONSTRAINT "ContentAsset_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentAsset" ADD CONSTRAINT "ContentAsset_strategyId_fkey" FOREIGN KEY ("strategyId") REFERENCES "MarketingStrategy"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentAsset" ADD CONSTRAINT "ContentAsset_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ContentBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentBatch" ADD CONSTRAINT "ContentBatch_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentBatch" ADD CONSTRAINT "ContentBatch_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentBatch" ADD CONSTRAINT "ContentBatch_strategyId_fkey" FOREIGN KEY ("strategyId") REFERENCES "MarketingStrategy"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessBrainCompleteness" ADD CONSTRAINT "BusinessBrainCompleteness_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessBrainCompleteness" ADD CONSTRAINT "BusinessBrainCompleteness_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductImage" ADD CONSTRAINT "ProductImage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductImage" ADD CONSTRAINT "ProductImage_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_strategyId_fkey" FOREIGN KEY ("strategyId") REFERENCES "MarketingStrategy"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_sourceImageId_fkey" FOREIGN KEY ("sourceImageId") REFERENCES "ProductImage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_contentAssetId_fkey" FOREIGN KEY ("contentAssetId") REFERENCES "ContentAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoProject" ADD CONSTRAINT "VideoProject_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoProject" ADD CONSTRAINT "VideoProject_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoProject" ADD CONSTRAINT "VideoProject_strategyId_fkey" FOREIGN KEY ("strategyId") REFERENCES "MarketingStrategy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoVariant" ADD CONSTRAINT "VideoVariant_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "VideoProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoVariant" ADD CONSTRAINT "VideoVariant_contentAssetId_fkey" FOREIGN KEY ("contentAssetId") REFERENCES "ContentAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoVariant" ADD CONSTRAINT "VideoVariant_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourceVideo" ADD CONSTRAINT "SourceVideo_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SourceVideo" ADD CONSTRAINT "SourceVideo_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoClip" ADD CONSTRAINT "VideoClip_sourceVideoId_fkey" FOREIGN KEY ("sourceVideoId") REFERENCES "SourceVideo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoClip" ADD CONSTRAINT "VideoClip_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepurposeProject" ADD CONSTRAINT "RepurposeProject_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepurposeProject" ADD CONSTRAINT "RepurposeProject_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepurposeProject" ADD CONSTRAINT "RepurposeProject_sourceVideoId_fkey" FOREIGN KEY ("sourceVideoId") REFERENCES "SourceVideo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAccount" ADD CONSTRAINT "SocialAccount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAccount" ADD CONSTRAINT "SocialAccount_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PendingSocialConnection" ADD CONSTRAINT "PendingSocialConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PendingSocialConnection" ADD CONSTRAINT "PendingSocialConnection_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialWarmupTask" ADD CONSTRAINT "SocialWarmupTask_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialWarmupTask" ADD CONSTRAINT "SocialWarmupTask_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialWarmupTask" ADD CONSTRAINT "SocialWarmupTask_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "SocialAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishTarget" ADD CONSTRAINT "PublishTarget_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishTarget" ADD CONSTRAINT "PublishTarget_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishTarget" ADD CONSTRAINT "PublishTarget_contentAssetId_fkey" FOREIGN KEY ("contentAssetId") REFERENCES "ContentAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishTarget" ADD CONSTRAINT "PublishTarget_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "SocialAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishTarget" ADD CONSTRAINT "PublishTarget_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublishTarget" ADD CONSTRAINT "PublishTarget_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdsRecommendation" ADD CONSTRAINT "AdsRecommendation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdsRecommendation" ADD CONSTRAINT "AdsRecommendation_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdsLaunch" ADD CONSTRAINT "AdsLaunch_recommendationId_fkey" FOREIGN KEY ("recommendationId") REFERENCES "AdsRecommendation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdsLaunch" ADD CONSTRAINT "AdsLaunch_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdsLaunch" ADD CONSTRAINT "AdsLaunch_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostAnalytics" ADD CONSTRAINT "PostAnalytics_publishTargetId_fkey" FOREIGN KEY ("publishTargetId") REFERENCES "PublishTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostAnalytics" ADD CONSTRAINT "PostAnalytics_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PostAnalytics" ADD CONSTRAINT "PostAnalytics_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trend" ADD CONSTRAINT "Trend_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trend" ADD CONSTRAINT "Trend_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_adCampaignId_fkey" FOREIGN KEY ("adCampaignId") REFERENCES "AdCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_adCreativeId_fkey" FOREIGN KEY ("adCreativeId") REFERENCES "AdCreative"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeDocument" ADD CONSTRAINT "KnowledgeDocument_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeDocument" ADD CONSTRAINT "KnowledgeDocument_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerJourney" ADD CONSTRAINT "CustomerJourney_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerJourney" ADD CONSTRAINT "CustomerJourney_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Experiment" ADD CONSTRAINT "Experiment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Experiment" ADD CONSTRAINT "Experiment_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignLearning" ADD CONSTRAINT "CampaignLearning_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignLearning" ADD CONSTRAINT "CampaignLearning_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboxMessage" ADD CONSTRAINT "InboxMessage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboxMessage" ADD CONSTRAINT "InboxMessage_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "AutomationRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Workflow" ADD CONSTRAINT "Workflow_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Workflow" ADD CONSTRAINT "Workflow_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowStepRun" ADD CONSTRAINT "WorkflowStepRun_runId_fkey" FOREIGN KEY ("runId") REFERENCES "WorkflowRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowVersion" ADD CONSTRAINT "WorkflowVersion_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationSchedule" ADD CONSTRAINT "AutomationSchedule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationSchedule" ADD CONSTRAINT "AutomationSchedule_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuggestedReply" ADD CONSTRAINT "SuggestedReply_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuggestedReply" ADD CONSTRAINT "SuggestedReply_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuggestedReply" ADD CONSTRAINT "SuggestedReply_inboxMessageId_fkey" FOREIGN KEY ("inboxMessageId") REFERENCES "InboxMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdAccount" ADD CONSTRAINT "AdAccount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdAccount" ADD CONSTRAINT "AdAccount_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCreative" ADD CONSTRAINT "AdCreative_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCreative" ADD CONSTRAINT "AdCreative_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCreative" ADD CONSTRAINT "AdCreative_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCreative" ADD CONSTRAINT "AdCreative_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "AdAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCreative" ADD CONSTRAINT "AdCreative_adCampaignId_fkey" FOREIGN KEY ("adCampaignId") REFERENCES "AdCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceSegment" ADD CONSTRAINT "AudienceSegment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceSegment" ADD CONSTRAINT "AudienceSegment_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AudienceSegment" ADD CONSTRAINT "AudienceSegment_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "AdAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdBudgetRecommendation" ADD CONSTRAINT "AdBudgetRecommendation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdBudgetRecommendation" ADD CONSTRAINT "AdBudgetRecommendation_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdBudgetRecommendation" ADD CONSTRAINT "AdBudgetRecommendation_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "AdAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdBudgetRecommendation" ADD CONSTRAINT "AdBudgetRecommendation_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCampaign" ADD CONSTRAINT "AdCampaign_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCampaign" ADD CONSTRAINT "AdCampaign_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCampaign" ADD CONSTRAINT "AdCampaign_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "AdAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCampaign" ADD CONSTRAINT "AdCampaign_audienceSegmentId_fkey" FOREIGN KEY ("audienceSegmentId") REFERENCES "AudienceSegment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCampaignDaily" ADD CONSTRAINT "AdCampaignDaily_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCampaignDaily" ADD CONSTRAINT "AdCampaignDaily_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCampaignDaily" ADD CONSTRAINT "AdCampaignDaily_adCampaignId_fkey" FOREIGN KEY ("adCampaignId") REFERENCES "AdCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCampaignDaily" ADD CONSTRAINT "AdCampaignDaily_adCreativeId_fkey" FOREIGN KEY ("adCreativeId") REFERENCES "AdCreative"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdHook" ADD CONSTRAINT "AdHook_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdHook" ADD CONSTRAINT "AdHook_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdHook" ADD CONSTRAINT "AdHook_adCreativeId_fkey" FOREIGN KEY ("adCreativeId") REFERENCES "AdCreative"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdHook" ADD CONSTRAINT "AdHook_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "AdAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WinningCreative" ADD CONSTRAINT "WinningCreative_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WinningCreative" ADD CONSTRAINT "WinningCreative_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WinningCreative" ADD CONSTRAINT "WinningCreative_sourceCreativeId_fkey" FOREIGN KEY ("sourceCreativeId") REFERENCES "AdCreative"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WinningCreative" ADD CONSTRAINT "WinningCreative_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "AdAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdAnalystReport" ADD CONSTRAINT "AdAnalystReport_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdAnalystReport" ADD CONSTRAINT "AdAnalystReport_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversionEvent" ADD CONSTRAINT "ConversionEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversionEvent" ADD CONSTRAINT "ConversionEvent_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversionEvent" ADD CONSTRAINT "ConversionEvent_adCampaignId_fkey" FOREIGN KEY ("adCampaignId") REFERENCES "AdCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversionEvent" ADD CONSTRAINT "ConversionEvent_adCreativeId_fkey" FOREIGN KEY ("adCreativeId") REFERENCES "AdCreative"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversionEvent" ADD CONSTRAINT "ConversionEvent_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "AdAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Revenue" ADD CONSTRAINT "Revenue_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Revenue" ADD CONSTRAINT "Revenue_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Revenue" ADD CONSTRAINT "Revenue_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Revenue" ADD CONSTRAINT "Revenue_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingLearning" ADD CONSTRAINT "MarketingLearning_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingLearning" ADD CONSTRAINT "MarketingLearning_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingMemory" ADD CONSTRAINT "MarketingMemory_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingMemory" ADD CONSTRAINT "MarketingMemory_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutopilotConfig" ADD CONSTRAINT "AutopilotConfig_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutopilotConfig" ADD CONSTRAINT "AutopilotConfig_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingRule" ADD CONSTRAINT "MarketingRule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingRule" ADD CONSTRAINT "MarketingRule_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_assignedReviewerId_fkey" FOREIGN KEY ("assignedReviewerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CollaborationTask" ADD CONSTRAINT "CollaborationTask_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CollaborationTask" ADD CONSTRAINT "CollaborationTask_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CollaborationTask" ADD CONSTRAINT "CollaborationTask_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CollaborationTask" ADD CONSTRAINT "CollaborationTask_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntityVersion" ADD CONSTRAINT "EntityVersion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntityVersion" ADD CONSTRAINT "EntityVersion_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntityVersion" ADD CONSTRAINT "EntityVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfferRecommendation" ADD CONSTRAINT "OfferRecommendation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfferRecommendation" ADD CONSTRAINT "OfferRecommendation_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PricingSimulation" ADD CONSTRAINT "PricingSimulation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PricingSimulation" ADD CONSTRAINT "PricingSimulation_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingHealthSnapshot" ADD CONSTRAINT "MarketingHealthSnapshot_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingHealthSnapshot" ADD CONSTRAINT "MarketingHealthSnapshot_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanAssumption" ADD CONSTRAINT "PlanAssumption_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanAssumption" ADD CONSTRAINT "PlanAssumption_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FunnelFact" ADD CONSTRAINT "FunnelFact_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerCohort" ADD CONSTRAINT "CustomerCohort_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentCalibration" ADD CONSTRAINT "AgentCalibration_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareToken" ADD CONSTRAINT "ShareToken_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareView" ADD CONSTRAINT "ShareView_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareView" ADD CONSTRAINT "ShareView_shareTokenId_fkey" FOREIGN KEY ("shareTokenId") REFERENCES "ShareToken"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LandingPage" ADD CONSTRAINT "LandingPage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LandingPage" ADD CONSTRAINT "LandingPage_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiCreditWallet" ADD CONSTRAINT "AiCreditWallet_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiCreditLedger" ADD CONSTRAINT "AiCreditLedger_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AskConversation" ADD CONSTRAINT "AskConversation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AskMessage" ADD CONSTRAINT "AskMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AskConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

