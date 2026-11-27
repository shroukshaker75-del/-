// ─── Automation PUBLISH_CONTENT target validation ─────────────────────────────
// A rule supplies targetId from its own config/context. Before enqueueing, the
// worker must prove the target is publishable: same organization, live channel,
// a usable token, and (when scopes are known) permission to post. Otherwise the
// automation run fails with a human-readable reason instead of silently
// enqueueing a doomed — or cross-tenant — publish.

export interface PublishableSocialAccount {
  id?: string;
  organizationId?: string;
  platform: string;
  username: string;
  status: string;
  token: string | null;
  scope?: string | null;
}

export interface PublishableTarget {
  id: string;
  organizationId: string;
  status: string;
  /** Optional: lets the caller prove the rule's asset matches the target. */
  contentAssetId?: string;
  socialAccount: PublishableSocialAccount | null;
}

export type PublishTargetValidation =
  | { ok: true }
  | {
      ok: false;
      code:
        | "NOT_FOUND"
        | "CROSS_ORG"
        | "ALREADY_PUBLISHED"
        | "ALREADY_RUNNING"
        | "TARGET_ASSET_MISMATCH"
        | "ACCOUNT_UNAVAILABLE"
        | "CREDENTIALS_MISSING"
        | "SCOPE_MISSING";
      /** Short, user-readable sentence shown in the automation run detail. */
      message: string;
    };

export function parseScopes(scope: string | null | undefined): Set<string> {
  if (!scope) return new Set();
  return new Set(
    scope
      .split(/[\s,]+/)
      .map((part) => part.trim())
      .filter(Boolean),
  );
}

/** TikTok's posting scope depends on flow: direct post vs inbox draft. */
export function tiktokPostingScope(
  env: NodeJS.ProcessEnv = process.env,
): "video.publish" | "video.upload" {
  return env.TIKTOK_POST_MODE === "DRAFT" ? "video.upload" : "video.publish";
}

function requiredScopesFor(
  account: PublishableSocialAccount,
  env: NodeJS.ProcessEnv,
): { anyOf: string[]; label: string } | null {
  if (account.platform === "TIKTOK") {
    const scope = tiktokPostingScope(env);
    return {
      anyOf: [scope],
      label:
        scope === "video.publish"
          ? "video.publish (direct post)"
          : "video.upload (draft upload)",
    };
  }
  if (account.platform === "LINKEDIN") {
    return {
      anyOf: ["w_organization_social", "w_member_social"],
      label: "w_organization_social or w_member_social",
    };
  }
  if (account.platform === "YOUTUBE") {
    return {
      anyOf: [
        "https://www.googleapis.com/auth/youtube.upload",
        "youtube.upload",
        "https://www.googleapis.com/auth/youtube",
      ],
      label: "YouTube upload scope",
    };
  }
  return null;
}

export function validatePublishTargetForAutomation(input: {
  organizationId: string;
  targetId: string;
  target: PublishableTarget | null;
  assetId?: string;
  env?: NodeJS.ProcessEnv;
}): PublishTargetValidation {
  const { organizationId, targetId, target, assetId } = input;
  const env = input.env ?? process.env;

  if (!target || target.id !== targetId) {
    return {
      ok: false,
      code: "NOT_FOUND",
      message: `Publish target ${targetId} does not exist — check the rule's target.`,
    };
  }

  if (target.organizationId !== organizationId) {
    return {
      ok: false,
      code: "CROSS_ORG",
      message: `Publish target ${targetId} belongs to a different organization and cannot be published by this rule.`,
    };
  }

  if (target.status === "PUBLISHED") {
    return {
      ok: false,
      code: "ALREADY_PUBLISHED",
      message: `Publish target ${targetId} is already published — refusing to create a duplicate post.`,
    };
  }
  if (target.status === "PUBLISHING") {
    return {
      ok: false,
      code: "ALREADY_RUNNING",
      message: `Publish target ${targetId} is already publishing — wait for that run to finish.`,
    };
  }
  if (assetId && target.contentAssetId && target.contentAssetId !== assetId) {
    return {
      ok: false,
      code: "TARGET_ASSET_MISMATCH",
      message: `Publish target ${targetId} publishes a different content asset (${target.contentAssetId}) than the rule's asset (${assetId}) — fix the rule config.`,
    };
  }

  const account = target.socialAccount;
  if (!account) {
    return {
      ok: false,
      code: "ACCOUNT_UNAVAILABLE",
      message: `Publish target ${targetId} has no social account attached — reconnect a channel and reschedule it.`,
    };
  }
  if (account.organizationId && account.organizationId !== organizationId) {
    return {
      ok: false,
      code: "CROSS_ORG",
      message: `The social account on target ${targetId} belongs to a different organization.`,
    };
  }
  if (account.status !== "ACTIVE") {
    const state =
      account.status === "DISCONNECTED"
        ? "disconnected — reconnect it"
        : "paused — resume the channel";
    return {
      ok: false,
      code: "ACCOUNT_UNAVAILABLE",
      message: `@${account.username} (${account.platform}) is ${state} before publishing.`,
    };
  }
  if (!account.token || account.token.trim().length === 0) {
    return {
      ok: false,
      code: "CREDENTIALS_MISSING",
      message: `@${account.username} (${account.platform}) has no access token — reconnect the account before publishing.`,
    };
  }

  const required = requiredScopesFor(account, env);
  const granted = parseScopes(account.scope);
  // Unknown scopes (manual/legacy accounts) cannot be verified — the token is
  // the minimum bar. When scopes were recorded, enforce them.
  if (required && granted.size > 0 && !required.anyOf.some((s) => granted.has(s))) {
    return {
      ok: false,
      code: "SCOPE_MISSING",
      message: `@${account.username} (${account.platform}) was connected without the posting permission ${required.label} — reconnect and grant it, then retry.`,
    };
  }

  return { ok: true };
}
