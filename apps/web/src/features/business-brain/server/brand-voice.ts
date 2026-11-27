import { prisma } from "@ai-marketing-os/db";
import {
  buildBrandVoiceDirective,
  checkBrandIntegrityCopy,
  type DiscountViolation,
} from "@ai-marketing-os/domain";

// ─── Workspace brand voice, server-side ─────────────────────────────────────
// Reads the Settings → Brand Voice preferences (persona, units, integrity,
// supportEmail) for copy generation and approval gates. Cached briefly: this
// sits in the path of every AI copy call, and a stale persona for 60s costs
// nothing next to a query per generation. Fails OPEN (no voice, no gate) on a
// database error — brand voice must never break generation.

export interface WorkspaceBrandVoice {
  persona: string;
  units: string;
  integrity: boolean;
  supportEmail: string;
}

const EMPTY_VOICE: WorkspaceBrandVoice = { persona: "", units: "", integrity: false, supportEmail: "" };

const VOICE_TTL_MS = 60_000;
const voiceCache = new Map<string, { until: number; value: WorkspaceBrandVoice }>();

function readVoice(raw: unknown): WorkspaceBrandVoice {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return EMPTY_VOICE;
  const prefs = raw as Record<string, unknown>;
  return {
    persona: typeof prefs.persona === "string" ? prefs.persona : "",
    units: typeof prefs.units === "string" ? prefs.units : "",
    integrity: prefs.integrity === true,
    supportEmail: typeof prefs.supportEmail === "string" ? prefs.supportEmail : "",
  };
}

export async function getWorkspaceBrandVoice(organizationId: string): Promise<WorkspaceBrandVoice> {
  const cached = voiceCache.get(organizationId);
  if (cached && cached.until > Date.now()) return cached.value;
  let value = EMPTY_VOICE;
  try {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    value = readVoice(org?.settings);
  } catch (error) {
    console.error("[brand-voice] settings lookup failed:", error);
  }
  voiceCache.set(organizationId, { until: Date.now() + VOICE_TTL_MS, value });
  return value;
}

/** Test seam + used after a settings save. */
export function clearBrandVoiceCache(organizationId?: string): void {
  if (organizationId) voiceCache.delete(organizationId);
  else voiceCache.clear();
}

// ─── Copy-feature detection ──────────────────────────────────────────────────
// The gateway auto-applies brand voice to customer-facing copy features and
// leaves research/extraction/analyst features untouched. A route opts out
// explicitly with `brandVoice: false`; structured output never gets voice.

const COPY_FEATURE_PREFIXES = [
  "content",
  "content-batch",
  "content-calendar",
  "content-factory",
  "campaigns/",
  "ads/creative",
  "branding/",
  "landing-pages",
  "reels/",
  "video/",
  "community/reply",
  "inbox",
  "email",
  "social",
];

export function isCopyFeature(feature: string): boolean {
  return COPY_FEATURE_PREFIXES.some(
    (prefix) => feature === prefix || feature.startsWith(prefix),
  );
}

/** Prepends the workspace voice directive to a generation prompt (or returns it unchanged). */
export function applyBrandVoiceToPrompt(prompt: string, voice: WorkspaceBrandVoice): string {
  const directive = buildBrandVoiceDirective({ persona: voice.persona, units: voice.units });
  if (!directive) return prompt;
  return `${directive}\n\n---\n\n${prompt}`;
}

// ─── Approval gate ───────────────────────────────────────────────────────────

export interface IntegrityViolation {
  id: string;
  violations: DiscountViolation[];
}

/**
 * Scans candidate copy for discount-depth violations, honoring the workspace
 * integrity toggle. Returns the offending items (empty = clear). Fails OPEN:
 * when the toggle is off or the settings can't be read, everything passes —
 * the gate must never block approvals over an unreadable preference.
 */
export async function findIntegrityViolations(
  organizationId: string,
  items: { id: string; text: string }[],
): Promise<IntegrityViolation[]> {
  const voice = await getWorkspaceBrandVoice(organizationId);
  if (!voice.integrity) return [];
  const out: IntegrityViolation[] = [];
  for (const item of items) {
    const checked = checkBrandIntegrityCopy(item.text);
    if (!checked.ok) out.push({ id: item.id, violations: checked.violations });
  }
  return out;
}
