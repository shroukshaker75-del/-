import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validatePublishTargetForAutomation,
  parseScopes,
  type PublishableTarget,
} from "./target-validation";

function target(overrides: Partial<PublishableTarget> = {}): PublishableTarget {
  return {
    id: "target-1",
    organizationId: "org-1",
    status: "SCHEDULED",
    contentAssetId: "asset-1",
    socialAccount: {
      id: "acct-1",
      organizationId: "org-1",
      platform: "TIKTOK",
      username: "brand",
      status: "ACTIVE",
      token: "token-123",
      scope: "user.info.basic,video.publish",
    },
    ...overrides,
  };
}

const base = {
  organizationId: "org-1",
  targetId: "target-1",
  env: {} as NodeJS.ProcessEnv,
};

test("PUBLISH_CONTENT accepts a valid same-org active target", () => {
  const result = validatePublishTargetForAutomation({ ...base, target: target() });
  assert.equal(result.ok, true);
});

test("PUBLISH_CONTENT rejects a target from another organization", () => {
  const result = validatePublishTargetForAutomation({
    ...base,
    target: target({ organizationId: "org-2" }),
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.code, "CROSS_ORG");
  assert.match(result.message, /different organization/i);
});

test("PUBLISH_CONTENT rejects a disconnected / paused / tokenless account", () => {
  const disconnected = validatePublishTargetForAutomation({
    ...base,
    target: target({
      socialAccount: { ...target().socialAccount!, status: "DISCONNECTED" },
    }),
  });
  assert.equal(disconnected.ok, false);
  if (!disconnected.ok) {
    assert.equal(disconnected.code, "ACCOUNT_UNAVAILABLE");
    assert.match(disconnected.message, /reconnect/i);
  }

  const paused = validatePublishTargetForAutomation({
    ...base,
    target: target({
      socialAccount: { ...target().socialAccount!, status: "INACTIVE" },
    }),
  });
  assert.equal(paused.ok, false);
  if (!paused.ok) assert.equal(paused.code, "ACCOUNT_UNAVAILABLE");

  const noToken = validatePublishTargetForAutomation({
    ...base,
    target: target({
      socialAccount: { ...target().socialAccount!, token: "   " },
    }),
  });
  assert.equal(noToken.ok, false);
  if (!noToken.ok) {
    assert.equal(noToken.code, "CREDENTIALS_MISSING");
    assert.match(noToken.message, /no access token/i);
  }
});

test("PUBLISH_CONTENT enforces TikTok video.publish for direct posts", () => {
  const missing = validatePublishTargetForAutomation({
    ...base,
    target: target({
      socialAccount: {
        ...target().socialAccount!,
        scope: "user.info.basic,video.upload",
      },
    }),
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.code, "SCOPE_MISSING");
    assert.match(missing.message, /video\.publish/);
  }

  // Inbox/draft mode needs video.upload instead.
  const draft = validatePublishTargetForAutomation({
    ...base,
    env: { TIKTOK_POST_MODE: "DRAFT" } as NodeJS.ProcessEnv,
    target: target({
      socialAccount: {
        ...target().socialAccount!,
        scope: "video.upload",
      },
    }),
  });
  assert.equal(draft.ok, true);
});

test("PUBLISH_CONTENT rejects cross-org accounts, wrong assets, duplicates", () => {
  const crossAccount = validatePublishTargetForAutomation({
    ...base,
    target: target({
      socialAccount: { ...target().socialAccount!, organizationId: "org-2" },
    }),
  });
  assert.equal(crossAccount.ok, false);
  if (!crossAccount.ok) assert.equal(crossAccount.code, "CROSS_ORG");

  const wrongAsset = validatePublishTargetForAutomation({
    ...base,
    target: target(),
    assetId: "asset-other",
  });
  assert.equal(wrongAsset.ok, false);
  if (!wrongAsset.ok) assert.equal(wrongAsset.code, "TARGET_ASSET_MISMATCH");

  const published = validatePublishTargetForAutomation({
    ...base,
    target: target({ status: "PUBLISHED" }),
  });
  assert.equal(published.ok, false);
  if (!published.ok) assert.equal(published.code, "ALREADY_PUBLISHED");
});

test("PUBLISH_CONTENT allows legacy accounts with unknown scopes and LinkedIn member scope", () => {
  const legacy = validatePublishTargetForAutomation({
    ...base,
    target: target({
      socialAccount: { ...target().socialAccount!, scope: null },
    }),
  });
  assert.equal(legacy.ok, true);

  const linkedin = validatePublishTargetForAutomation({
    ...base,
    target: target({
      socialAccount: {
        ...target().socialAccount!,
        platform: "LINKEDIN",
        scope: "openid profile w_member_social",
      },
    }),
  });
  assert.equal(linkedin.ok, true);

  assert.deepEqual(parseScopes("a, b  c"), new Set(["a", "b", "c"]));
});

test("PUBLISH_CONTENT reports a missing target clearly", () => {
  const result = validatePublishTargetForAutomation({ ...base, target: null });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, "NOT_FOUND");
    assert.match(result.message, /does not exist/i);
  }
});
