import { z } from "zod";
import {
  CapabilitySchema,
  type CapabilityDef,
} from "./types";

// ─── Shared config fragments (one definition, used by every step) ───────────

const promptConfig = {
  prompt: z.string().trim().min(10).max(2000).describe("What to make (min 10 chars)"),
};

const socialTargeting = {
  platforms: z
    .array(z.enum(["TikTok", "Instagram", "YouTube", "Facebook", "LinkedIn", "X"]))
    .min(1)
    .default(["TikTok"])
    .describe("Post to"),
  accountIds: z
    .array(z.string().min(1))
    .max(10)
    .optional()
    .describe("Specific accounts (empty = all connected on those platforms)"),
};

const postCopy = {
  caption: z.string().max(2200).optional().describe("Post text (AI caption otherwise)"),
  hashtags: z.array(z.string().min(1).max(60)).max(30).optional().describe("Hashtags"),
};

const videoStyle = {
  style: z
    .enum(["Natural", "Funny", "Cinematic", "Luxury", "Educational", "Behind-scenes", "Testimonial", "Trending"])
    .default("Natural")
    .describe("Video style"),
  durationSeconds: z.number().int().min(5).max(300).default(15).describe("Clip length (s)"),
};

// ─── Registry ────────────────────────────────────────────────────────────────
// Status reflects inspected implementations (routes, workers, adapters), not
// marketing copy. "partial" and "unavailable" render disabled with statusNote.

const defs: CapabilityDef[] = [
  {
    id: "content.generate",
    name: "AI copywriting & scripts",
    category: "create",
    status: "live",
    description: "Generate post copy, scripts and hooks with the workspace LLM gateway.",
    produces: ["content-asset"],
    consumes: ["prompt"],
    requires: [
      { kind: "env", key: "AI_PROVIDER key (e.g. GROQ_API_KEY)", label: "LLM provider key" },
      { kind: "business-brain", label: "Business profile" },
    ],
    creditsFeature: "content/generate",
    handler: { kind: "http", method: "POST", path: "/api/content" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "content.schedule",
    name: "Social scheduling",
    category: "publish",
    status: "live",
    description: "Schedule an approved content asset to connected pages (calendar slots).",
    produces: ["publish-slot"],
    consumes: ["content-asset"],
    requires: [{ kind: "social-account", label: "At least one ACTIVE social account" }],
    handler: {
      kind: "http",
      method: "POST",
      path: "/api/content/[assetId]/schedule",
      pathParams: { assetId: "from:content.generate.assetId" },
    },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "image.generate",
    name: "Image generation",
    category: "create",
    status: "live",
    description: "Generate a still image (synchronous) and save it to the media library.",
    produces: ["media-asset"],
    consumes: ["prompt"],
    requires: [
      { kind: "env", key: "image provider key", label: "Image provider key" },
      { kind: "business-brain", label: "Business profile" },
    ],
    creditsFeature: "media-image",
    handler: { kind: "http", method: "POST", path: "/api/media/image" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "video.generate",
    name: "Short video generation",
    category: "create",
    status: "live",
    description: "Render a vertical 9:16 reel from a prompt (studio chain with fallbacks).",
    produces: ["media-asset"],
    consumes: ["prompt"],
    requires: [
      { kind: "env", key: "PEXELS_API_KEY", label: "Pexels key (stock footage)" },
      { kind: "env", key: "GEMINI_API_KEY", label: "Gemini key (planning + voice)" },
      { kind: "business-brain", label: "Business profile" },
    ],
    handler: { kind: "http", method: "POST", path: "/api/media/video/ai-shorts" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "video.dispatch",
    name: "Video dispatch & publishing",
    category: "publish",
    status: "live",
    description: "Dispatch a finished reel to pages as scheduled calendar slots.",
    produces: ["publish-slot"],
    consumes: ["media-asset"],
    requires: [{ kind: "social-account", label: "At least one ACTIVE social account" }],
    handler: {
      kind: "http",
      method: "POST",
      path: "/api/media/video/ai-shorts/[reelId]/dispatch",
      pathParams: { reelId: "from:video.generate.assetId" },
    },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "video.repurpose",
    name: "Video repurposing",
    category: "create",
    status: "live",
    description: "Cut clips from an existing video via the repurpose worker queue.",
    produces: ["media-asset"],
    consumes: ["source-video"],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "http", method: "POST", path: "/api/media/video/repurpose" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "video.autopilot",
    name: "Recurring video autopilot",
    category: "publish",
    status: "live",
    description: "Worker-run schedule: fresh reel every hour/day/date, auto-posted.",
    produces: ["publish-slot"],
    consumes: ["prompt"],
    requires: [
      { kind: "social-account", label: "At least one ACTIVE social account" },
      { kind: "env", key: "PEXELS_API_KEY", label: "Pexels key (stock footage)" },
    ],
    handler: { kind: "db", op: "automation-schedule.create" },
    incompatibleWith: ["video.dispatch"],
    autoInclude: ["video.generate"],
  },
  {
    id: "research.run",
    name: "Market research report",
    category: "analyze",
    status: "live",
    description: "Generate a structured market research report for the workspace.",
    produces: ["research-report"],
    consumes: ["prompt"],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "http", method: "POST", path: "/api/research" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "scan.run",
    name: "Website scan & audit",
    category: "analyze",
    status: "partial",
    statusNote: "Scan worker exists; web entry point not verified in this audit.",
    description: "Audit a website for health, copy, SEO and speed findings.",
    produces: ["scan-report"],
    consumes: [],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "unavailable", reason: "Web entry point unverified — disabled until wired." },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "analytics.report",
    name: "Analytics & performance report",
    category: "analyze",
    status: "partial",
    statusNote: "Aggregation routes exist; live provider sync unverified.",
    description: "Roll up post analytics into campaign/content reports.",
    produces: ["analytics-report"],
    consumes: [],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "unavailable", reason: "Live provider sync unverified — disabled until wired." },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "ads.recommend",
    name: "Ad campaign recommendations",
    category: "advertise",
    status: "partial",
    statusNote: "Recommendation routes exist; live Google Ads API unverified.",
    description: "Generate AI ad recommendations for review before anything spends.",
    produces: ["ads-recommendation"],
    consumes: [],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "unavailable", reason: "Live ads API unverified — disabled until wired." },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "ads.launch",
    name: "Approved ad launch",
    category: "advertise",
    status: "partial",
    statusNote: "Approve-gated launch route exists; live spend unverified and never auto-runs.",
    description: "Launch a human-approved ad. Never executes without approval.",
    produces: ["ads-launch"],
    consumes: ["ads-recommendation"],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "unavailable", reason: "Requires human approval flow — disabled until wired." },
    incompatibleWith: [],
    autoInclude: ["approvals.request"],
  },
  {
    id: "leads.manage",
    name: "Lead management",
    category: "engage",
    status: "live",
    description: "Update lead status when automation triggers fire. No social account needed.",
    produces: [],
    consumes: ["lead"],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "db", op: "lead.set-status" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "inbox.triage",
    name: "Inbox triage",
    category: "engage",
    status: "live",
    description: "Archive or mark inbox threads read on classification. No social account needed.",
    produces: [],
    consumes: ["inbox-message"],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "db", op: "inbox.triage" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "alerts.notify",
    name: "Alerts & notifications",
    category: "organize",
    status: "live",
    description: "Raise workspace alerts on any trigger. No social account needed.",
    produces: ["alert"],
    consumes: [],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "db", op: "alert.create" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "tasks.create",
    name: "Task creation",
    category: "organize",
    status: "live",
    description: "Create ledger tasks (optionally linked to the workflow run).",
    produces: ["task"],
    consumes: [],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "db", op: "task.create" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "approvals.request",
    name: "Human approval gate",
    category: "organize",
    status: "live",
    description: "Pause the workflow until a reviewer approves. Never auto-skipped.",
    produces: ["approval"],
    consumes: [],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "db", op: "approval.request" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "crm.update",
    name: "CRM updates",
    category: "engage",
    status: "live",
    description: "Update lead/deal/customer records from trigger context.",
    produces: [],
    consumes: ["lead"],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "db", op: "crm.update" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "metrics.log",
    name: "Metric logging",
    category: "analyze",
    status: "live",
    description: "Record a marketing health snapshot for dashboards.",
    produces: ["metric"],
    consumes: [],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "db", op: "metric.log" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "webhook.call",
    name: "Webhook call",
    category: "integrate",
    status: "live",
    description: "POST step context to an https URL you control.",
    produces: [],
    consumes: [],
    requires: [{ kind: "business-brain", label: "Business profile" }],
    handler: { kind: "db", op: "webhook.call" },
    incompatibleWith: [],
    autoInclude: [],
  },
  {
    id: "ai.agent-run",
    name: "AI agent run",
    category: "create",
    status: "unavailable",
    statusNote: "Broken: worker references a missing runAgent export. Removed from execution until reimplemented.",
    description: "Run a named AI agent (currently unavailable).",
    produces: [],
    consumes: ["prompt"],
    requires: [],
    handler: { kind: "unavailable", reason: "Implementation missing — tracked for reimplementation." },
    incompatibleWith: [],
    autoInclude: [],
  },
];

for (const d of defs) CapabilitySchema.parse(d);

export const CAPABILITIES: CapabilityDef[] = defs;

// ─── Per-capability config schemas (builder forms + validation + Ask AI) ─────

export const CAPABILITY_CONFIG_SCHEMAS: Record<string, z.ZodTypeAny> = {
  "content.generate": z.object({
    ...promptConfig,
    type: z.string().default("social_post").describe("Asset type"),
    tone: z.string().default("professional").describe("Tone"),
  }),
  "content.schedule": z.object({ ...socialTargeting }),
  "image.generate": z.object({ ...promptConfig }),
  "video.generate": z.object({ ...promptConfig, ...videoStyle }),
  "video.dispatch": z.object({ ...socialTargeting, ...postCopy }),
  "video.repurpose": z.object({
    sourceVideoId: z.string().min(1).describe("Source video ID"),
    clipCount: z.number().int().min(1).max(10).default(3).describe("Clips"),
  }),
  "video.autopilot": z.object({
    ...promptConfig,
    ...videoStyle,
    ...socialTargeting,
    ...postCopy,
    recurrence: z.enum(["HOURLY", "DAILY", "CUSTOM"]).default("HOURLY").describe("Repeat"),
  }),
  "research.run": z.object({ ...promptConfig }),
  "scan.run": z.object({ websiteUrl: z.string().min(4).describe("URL to audit") }),
  "analytics.report": z.object({}),
  "ads.recommend": z.object({}),
  "ads.launch": z.object({ recommendationId: z.string().min(1).describe("Approved recommendation") }),
  "leads.manage": z.object({
    status: z.string().default("ENGAGING").describe("Move lead to"),
  }),
  "inbox.triage": z.object({
    mode: z.enum(["archive", "mark-read"]).default("archive").describe("Action"),
  }),
  "alerts.notify": z.object({
    title: z.string().min(1).describe("Alert title"),
    severity: z.enum(["info", "warning", "high"]).default("info").describe("Severity"),
  }),
  "tasks.create": z.object({
    title: z.string().min(1).describe("Task title"),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM").describe("Priority"),
  }),
  "approvals.request": z.object({
    title: z.string().min(1).describe("What needs review"),
    note: z.string().optional().describe("Context for the reviewer"),
  }),
  "crm.update": z.object({ data: z.record(z.string(), z.unknown()).describe("Fields to set") }),
  "metrics.log": z.object({
    name: z.string().min(1).describe("Metric name"),
    value: z.number().describe("Value"),
  }),
  "webhook.call": z.object({
    url: z.string().url().describe("https URL"),
    method: z.enum(["POST", "PUT"]).default("POST").describe("Method"),
  }),
  "ai.agent-run": z.object({ ...promptConfig }),
};

// ─── Goal presets (builder Step 1 + Ask AI suggestions) ──────────────────────

export interface GoalPreset {
  id: string;
  title: string;
  description: string;
  capabilityIds: string[];
}

export const GOAL_PRESETS: GoalPreset[] = [
  {
    id: "grow-social",
    title: "Grow social following",
    description: "Fresh short video every day, auto-posted to your pages.",
    capabilityIds: ["video.generate", "video.dispatch"],
  },
  {
    id: "promote-offer",
    title: "Promote an offer",
    description: "AI copy scheduled to every connected page.",
    capabilityIds: ["content.generate", "content.schedule"],
  },
  {
    id: "hands-free-video",
    title: "Hands-free video channel",
    description: "Worker-run autopilot: generate + post on repeat until paused.",
    capabilityIds: ["video.autopilot"],
  },
  {
    id: "repurpose-library",
    title: "Repurpose video library",
    description: "Cut existing footage into clips for every channel.",
    capabilityIds: ["video.repurpose", "video.dispatch"],
  },
  {
    id: "nurture-leads",
    title: "Route and nurture leads",
    description: "Status moves, CRM updates and team alerts on new leads. No social account needed.",
    capabilityIds: ["leads.manage", "crm.update", "alerts.notify", "tasks.create"],
  },
  {
    id: "triage-inbox",
    title: "Triage the inbox",
    description: "Buyers get tasks, spam gets archived. No social account needed.",
    capabilityIds: ["inbox.triage", "tasks.create"],
  },
  {
    id: "research-market",
    title: "Research the market",
    description: "Scheduled research reports plus alert on completion.",
    capabilityIds: ["research.run", "alerts.notify"],
  },
];
