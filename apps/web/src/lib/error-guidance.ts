/**
 * Shared API error contract: every route returns the same shape, and every
 * error carries guidance the UI can render without inventing its own copy.
 *
 * The rule this encodes: an error message must answer "what do I do now?".
 * A bare "Not found" is a dead end; "Workspace not found — pick another from
 * the sidebar" is a next step.
 *
 * Client-safe on purpose: route handlers and client components both import it.
 */

export type ErrorSeverity = "error" | "warning";

export interface ErrorAction {
  href: string;
  label: string;
}

export interface ErrorDescription {
  /** Stable machine code — never localized, safe to switch on. */
  code: string;
  /** Human headline for the error card. */
  title: string;
  /** What went wrong, in one sentence. */
  message: string;
  /** What the user should do next. Omitted when the generic text is enough. */
  guidance?: string;
  /** Deep link that resolves the problem. */
  action?: ErrorAction;
  severity: ErrorSeverity;
  /** True when the same request is likely to succeed on retry. */
  retryable?: boolean;
}

export interface ErrorOverrides {
  message?: string;
  guidance?: string;
  action?: ErrorAction;
  severity?: ErrorSeverity;
  retryable?: boolean;
  status?: number;
}

/**
 * Canonical guidance per error code. Keyed by the `error` field routes return.
 * Keeping the copy here means a new route gets sensible guidance for free
 * instead of shipping another bare 403.
 */
const REGISTRY: Record<
  string,
  Omit<ErrorDescription, "code" | "message"> & { message?: string }
> = {
  // ─── Tenant / access ──────────────────────────────────────────────────────
  ORG_NOT_FOUND: {
    title: "Workspace not found",
    severity: "error",
    guidance:
      "The workspace this browser was using no longer exists. Open the workspace switcher in the sidebar and pick another one.",
  },
  ORG_REQUIRED: {
    title: "No workspace selected",
    severity: "error",
    guidance: "Pick a workspace from the switcher in the sidebar, then try again.",
  },
  ORG_FORBIDDEN: {
    title: "You don't have access to this workspace",
    severity: "error",
    guidance: "Switch to a workspace you belong to, or ask an owner to invite you.",
  },
  ROLE_FORBIDDEN: {
    title: "Your workspace role can't do this",
    severity: "error",
    guidance:
      "This action needs a higher workspace role (owner or admin). Ask a workspace owner to raise your role or perform the action.",
  },
  NO_ORGANIZATION: {
    title: "Your account has no workspace",
    severity: "error",
    guidance: "Finish onboarding to create your workspace, or ask an owner to invite you.",
    action: { href: "/onboarding", label: "Start onboarding" },
  },
  AUTH_REQUIRED: {
    title: "Sign in required",
    severity: "error",
    guidance:
      "This action needs an authenticated session. Sign in, or set AUTH_REQUIRED=false in .env to build without sign-in.",
  },
  AUTH_UNAVAILABLE: {
    title: "Could not verify your session",
    severity: "error",
    guidance:
      "The session store is unreachable, so the request was refused rather than run unchecked. Check the database connection and retry.",
    retryable: true,
  },

  // ─── Business Brain ───────────────────────────────────────────────────────
  BRAIN_MISSING: {
    title: "No Business Brain yet",
    severity: "warning",
    message: "Finish onboarding so the system knows your business before it generates anything.",
    guidance:
      "Personas, content and strategy are all derived from your Business Brain. Complete onboarding first — nothing will be invented in the meantime.",
    action: { href: "/onboarding", label: "Complete onboarding" },
  },
  BRAIN_EMPTY: {
    title: "Not enough information to generate this",
    severity: "warning",
    guidance:
      "Generation was refused because there is no real customer data behind it. Add the missing detail to your Business Brain, then try again.",
    // The brain exists but is thin, so this is an edit-the-brain case, not a
    // first-run one: onboarding is one-time by design, and the profile editor
    // is the canonical place to correct what the brain already knows.
    action: { href: "/business-brain/profile", label: "Add business details" },
  },

  // ─── Brain autofill ────────────────────────────────────────────────────────
  AUTOFILL_FAILED: {
    title: "The AI couldn't fill this in",
    severity: "error",
    guidance:
      "Nothing was filled and nothing was saved. Autofill works from your Business Brain plus the answers you typed above, so retry in a moment — and if it keeps failing, add the business detail the AI has nothing to read yet.",
    action: { href: "/business-brain/profile", label: "Add business details" },
    retryable: true,
  },
  AUTOFILL_EMPTY: {
    title: "The AI had nothing to suggest",
    severity: "warning",
    guidance:
      "The model returned no usable values for this form. It needs something to work from: answer the question above in your own words, or fill in your Business Brain, then try again.",
    action: { href: "/business-brain/profile", label: "Add business details" },
    retryable: true,
  },
  AUTOFILL_UNUSABLE: {
    title: "The AI's answer didn't fit the form",
    severity: "error",
    guidance:
      "The values came back in a shape these inputs can't hold, so none of them were applied and nothing was saved. Retry — if it repeats, the AI provider is likely cutting its reply short.",
    retryable: true,
  },
  AUTOFILL_MODEL_ERROR: {
    title: "The AI model stumbled on this form",
    severity: "error",
    guidance:
      "The model itself returned a broken reply — this is not your input and not your Business Brain. Nothing was filled and nothing was saved. Retry in a moment; if it keeps happening, the active AI provider is having a bad spell and the fallback chain will route around it.",
    retryable: true,
  },

  // ─── AI provider ──────────────────────────────────────────────────────────
  LLM_NOT_CONFIGURED: {
    title: "AI is not configured",
    severity: "error",
    guidance:
      "Set an API key for your AI provider in apps/web/.env.local (for example GEMINI_API_KEY, or OPENCODE_API_KEY / TOKENROUTER_API_KEY) and restart the dev server.",
  },
  PROVIDER_BUSY: {
    title: "The AI service is busy",
    severity: "warning",
    guidance: "This is a temporary upstream condition, not a problem with your input. Wait a few seconds and retry.",
    retryable: true,
  },
  // Deliberately NOT retryable: retrying immediately burns the very budget the
  // cap is protecting, and the cap resets on its own schedule. Saying
  // `retryable: true` here would have clients and users hammering a gate that
  // is working exactly as designed.
  SPEND_CAP_EXCEEDED: {
    title: "AI usage limit reached",
    severity: "warning",
    guidance: "Your workspace has used its configured AI token allowance, so generation is paused until the limit resets. Raise or remove the cap in the AI_LIMIT_* environment variables, or wait for the next reset.",
  },
  PERSONA_GENERATION_FAILED: {
    title: "Generation failed",
    severity: "error",
    guidance: "Nothing was saved. Retry — if it keeps failing, check the AI provider logs for the reason.",
    retryable: true,
  },
  PERSONA_COUNT_MISMATCH: {
    title: "The model returned too few personas",
    severity: "warning",
    guidance:
      "Fewer personas came back than requested, so the incomplete set was discarded rather than saved. Retry, or ask for a smaller number.",
    retryable: true,
  },
  PERSONA_OUTPUT_INVALID: {
    title: "The model returned an unusable shape",
    severity: "error",
    guidance:
      "The response did not match the expected structure and was discarded rather than half-saved. Retry; if it repeats, the provider may be truncating long outputs.",
    retryable: true,
  },

  // ─── Prerequisites ────────────────────────────────────────────────────────
  STRATEGY_REQUIRED: {
    title: "Approve your marketing plan first",
    severity: "warning",
    guidance:
      "Content is generated from an approved strategy, so the plan has to exist and be approved before this can run.",
    action: { href: "/strategy", label: "Go to Marketing Plan" },
  },
  MEDIA_QUEUE_UNAVAILABLE: {
    title: "The media queue is not running",
    severity: "error",
    guidance:
      "Background video jobs need Redis. Start it with `pnpm db:up`, then retry — nothing was queued.",
  },
  QUEUE_UNAVAILABLE: {
    title: "The background queue is not running",
    severity: "error",
    guidance:
      "This job runs in the background and needs Redis. Start it with `pnpm db:up`, then retry.",
  },
  SOURCE_VIDEO_INCOMPLETE: {
    title: "The source video is still processing",
    severity: "warning",
    guidance:
      "Repurposing needs a fully downloaded source. Wait for the download to finish, then retry.",
  },

  // ─── Generic ──────────────────────────────────────────────────────────────
  INVALID_RESPONSE: {
    title: "The server sent something unreadable",
    severity: "error",
    guidance:
      "The response did not parse. Retry — if it repeats, check the server logs for the raw payload.",
    retryable: true,
  },
  ACTION_FAILED: {
    title: "That action didn't complete",
    severity: "error",
    guidance: "Nothing was changed. Retry, and check the server logs if it keeps failing.",
    retryable: true,
  },
  VALIDATION_FAILED: {
    title: "That request was incomplete",
    severity: "error",
    guidance: "Check the highlighted values and try again.",
  },
  NOT_FOUND: {
    title: "Not found",
    severity: "error",
    guidance: "It may have been deleted. Go back and refresh the list.",
  },
  RATE_LIMITED: {
    title: "Too many requests",
    severity: "warning",
    guidance: "Wait before retrying — repeated calls are being throttled.",
    retryable: true,
  },
  INTERNAL_ERROR: {
    title: "Something went wrong on our side",
    severity: "error",
    guidance: "Retry once. If it persists, check the server logs for the stack trace.",
    retryable: true,
  },
  NETWORK: {
    title: "Could not reach the server",
    severity: "error",
    guidance: "Check the dev server is running, then retry.",
    retryable: true,
  },
};

const FALLBACK: Omit<ErrorDescription, "code" | "message"> & { message: string } = {
  title: "Something went wrong",
  message: "Unexpected error.",
  severity: "error",
  guidance: "Retry. If it keeps happening, check the server logs for details.",
  // Deliberately no `retryable`: an unrecognised code must not claim the
  // failure is transient. Routes assert it explicitly when they know.
};

/** HTTP status → default severity, for codes with no registry entry. */
function severityForStatus(status: number): ErrorSeverity {
  if (status === 429) return "warning";
  if (status === 503) return "warning";
  if (status >= 400 && status < 500) return "error";
  return "error";
}

/**
 * Resolve a machine code into a full description. Overrides always win, so a
 * route can add specifics (e.g. which fields were missing) while still
 * inheriting the shared guidance and action link.
 */
export function describeError(
  code: string,
  message?: string,
  overrides: ErrorOverrides = {},
): ErrorDescription {
  const known = REGISTRY[code];
  // An unregistered code must still produce a complete description — guidance
  // is part of the contract, not a bonus.
  const retryable = overrides.retryable ?? known?.retryable;

  return {
    code,
    title: known?.title ?? titleFromCode(code),
    message: overrides.message ?? message ?? known?.message ?? FALLBACK.message,
    guidance: overrides.guidance ?? known?.guidance ?? FALLBACK.guidance,
    action: overrides.action ?? known?.action,
    severity:
      overrides.severity ??
      known?.severity ??
      (retryable ? "warning" : severityForStatus(overrides.status ?? 500)),
    retryable,
  };
}

/**
 * Turn a machine code into a headline, e.g. NO_ORGANIZATION -> "No organization".
 *
 * Many routes predate the registry and put a finished English sentence in the
 * `error` field ("Service not found"). Title-casing those produces nonsense
 * ("An Error Occurred While Creating The Service"), so a code that is not
 * SCREAMING_SNAKE_CASE is treated as prose and returned untouched.
 */
function titleFromCode(code: string): string {
  const isMachineCode = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(code);
  if (!isMachineCode) {
    const trimmed = code.trim();
    return trimmed.length > 0 ? trimmed : FALLBACK.title;
  }
  const words = code
    .toLowerCase()
    .split(/[_\s-]+/)
    .filter(Boolean);
  if (words.length === 0) return FALLBACK.title;
  return words
    .map((word, index) =>
      index === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word,
    )
    .join(" ");
}

/**
 * Adapter for pages that already build errors as `{ status, error, message }`.
 *
 * Lets a page swap its local `interface PageError` for `ErrorDescription`
 * without rewriting every `setError({...})` call site — pass the same object.
 */
export function toErrorDescription(input: {
  status?: number;
  error?: string;
  message?: string;
}): ErrorDescription {
  const status = input.status ?? 0;
  // A 0 status means the request never completed (offline / server down).
  if (status === 0) {
    return describeError("NETWORK", input.message);
  }
  const code = input.error && input.error.trim().length > 0 ? input.error : `HTTP_${status}`;
  return describeError(code, input.message, { status });
}

/** The body shape every API route should return on failure. */
export function toErrorBody(description: ErrorDescription) {
  return {
    error: description.code,
    title: description.title,
    message: description.message,
    ...(description.guidance ? { guidance: description.guidance } : {}),
    ...(description.action ? { action: description.action } : {}),
    ...(description.retryable ? { retryable: true } : {}),
  };
}

/** Parse a failed API response body into a description, tolerating old shapes. */
export function parseApiError(status: number, body: unknown): ErrorDescription {
  const record = (body ?? {}) as Record<string, unknown>;
  const rawError =
    typeof record.error === "string" && record.error.trim().length > 0
      ? record.error
      : null;
  const code = rawError ?? `HTTP_${status}`;
  const explicitMessage =
    typeof record.message === "string" && record.message.trim().length > 0
      ? record.message
      : undefined;
  // A legacy route that returns only `error: "Service not found"` has no
  // separate message. Keep its text as the message rather than letting it
  // degrade to "Unexpected error." — the registry supplies the rest.
  const legacyMessage = REGISTRY[code] ? undefined : (rawError ?? undefined);
  const message = explicitMessage ?? legacyMessage;
  const guidance = typeof record.guidance === "string" ? record.guidance : undefined;
  const action =
    record.action && typeof record.action === "object"
      ? (record.action as Record<string, unknown>)
      : undefined;
  const retryable =
    typeof record.retryable === "boolean"
      ? record.retryable
      : // 503/502/504/429 from a legacy route still means "try again".
        [429, 502, 503, 504].includes(status)
          ? true
          : undefined;

  return describeError(code, message, {
    status,
    guidance,
    retryable,
    action:
      action && typeof action.href === "string" && typeof action.label === "string"
        ? { href: action.href, label: action.label }
        : undefined,
  });
}
