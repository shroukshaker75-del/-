import { test } from "node:test";
import assert from "node:assert/strict";
import {
  enqueuePublishJob,
  isStuckPublishing,
  publishJobId,
  reclaimStuckPublishingTargets,
  stuckPublishingTimeoutMs,
  type PublishQueueLike,
  type RecoveryDb,
  type StuckPublishTargetRow,
} from "./recovery";

// ─── Stuck PUBLISHING recovery ────────────────────────────────────────────────

function fakeDb(rows: Array<StuckPublishTargetRow & { status: string }>) {
  const activity: unknown[] = [];
  const db: RecoveryDb = {
    publishTarget: {
      async findMany(raw: unknown) {
        const args = raw as { where?: { updatedAt?: { lt?: Date } }; take?: number };
        const lt = args?.where?.updatedAt?.lt as Date | undefined;
        const take = args?.take ?? 50;
        return rows
          .filter((row) => row.status === "PUBLISHING")
          .filter((row) => !lt || row.updatedAt.getTime() < lt.getTime())
          .slice(0, take);
      },
      async updateMany(raw: unknown) {
        const args = raw as { where?: { id?: string; updatedAt?: { lt?: Date } }; data: { status: string } };
        const id = args?.where?.id;
        const lt = args?.where?.updatedAt?.lt as Date | undefined;
        const row = rows.find(
          (candidate) =>
            candidate.id === id &&
            candidate.status === "PUBLISHING" &&
            (!lt || candidate.updatedAt.getTime() < lt.getTime()),
        );
        if (!row) return { count: 0 };
        row.status = args.data.status;
        return { count: 1 };
      },
    },
    activityLog: {
      async create(args: unknown) {
        activity.push(args);
        return args;
      },
    },
  };
  return { db, rows, activity };
}

test("stuck PUBLISHING recovery fails only abandoned slots and frees their job ids", async () => {
  const now = new Date("2026-10-24T12:00:00Z");
  const abandoned = new Date(now.getTime() - 20 * 60_000);
  const fresh = new Date(now.getTime() - 60_000);
  const { db, rows, activity } = fakeDb([
    {
      id: "t-old",
      organizationId: "org-1",
      businessBrainId: "brain-1",
      contentAssetId: "asset-old",
      updatedAt: abandoned,
      status: "PUBLISHING",
    },
    {
      id: "t-new",
      organizationId: "org-1",
      businessBrainId: "brain-1",
      contentAssetId: "asset-new",
      updatedAt: fresh,
      status: "PUBLISHING",
    },
  ]);
  const removed: string[] = [];

  const result = await reclaimStuckPublishingTargets({
    db,
    queue: { remove: async (id) => removed.push(id) },
    now,
    timeoutMs: 15 * 60_000,
  });

  assert.equal(result.reclaimed, 1);
  assert.deepEqual(result.targetIds, ["t-old"]);
  assert.deepEqual(result.contentAssetIds, ["asset-old"]);
  assert.equal(rows[0].status, "FAILED");
  assert.equal(rows[1].status, "PUBLISHING");
  assert.deepEqual(removed, [publishJobId("t-old")]);
  assert.equal(activity.length, 1);
  assert.match(JSON.stringify(activity[0]), /PUBLISHING_TIMEOUT/);
});

test("stuck timeout defaults safely and honours the env override", () => {
  assert.equal(stuckPublishingTimeoutMs({} as NodeJS.ProcessEnv), 15 * 60_000);
  assert.equal(
    stuckPublishingTimeoutMs({ PUBLISHING_STUCK_TIMEOUT_MS: "120000" } as NodeJS.ProcessEnv),
    120_000,
  );
  assert.equal(
    stuckPublishingTimeoutMs({ PUBLISHING_STUCK_TIMEOUT_MS: "1" } as NodeJS.ProcessEnv),
    60_000,
  );
  const now = new Date("2026-10-24T12:00:00Z");
  assert.equal(isStuckPublishing(new Date(now.getTime() - 15 * 60_000), now), true);
  assert.equal(isStuckPublishing(new Date(now.getTime() - 14 * 60_000), now), false);
});

// ─── Stable job id: a retained failed job must not swallow a retry ──────────

function fakeQueue(initialState?: string) {
  const added: Array<{ id: string; name: string }> = [];
  const removed: string[] = [];
  let state = initialState;
  const queue: PublishQueueLike = {
    async getJob(id) {
      if (!state) return null;
      return {
        getState: async () => state as string,
        remove: async () => {
          removed.push(id);
          state = undefined;
        },
      };
    },
    async add(name, _data, options) {
      added.push({ id: String(options?.jobId), name });
      state = "waiting";
      return { id: options?.jobId };
    },
  };
  return { queue, added, removed, getState: () => state };
}

test("re-enqueue removes a failed job so a retry actually becomes runnable", async () => {
  const { queue, added, removed } = fakeQueue("failed");

  const result = await enqueuePublishJob(queue, {
    publishTargetId: "t-1",
    organizationId: "org-1",
  });

  assert.equal(result.enqueued, true);
  assert.deepEqual(removed, ["publish-t-1"]);
  assert.equal(added.length, 1);
  assert.equal(added[0].id, "publish-t-1");
  assert.equal(added[0].name, "publish");
});

test("re-enqueue also replaces a retained completed job but not an active one", async () => {
  const completed = await enqueuePublishJob(fakeQueue("completed").queue, {
    publishTargetId: "t-2",
    organizationId: "org-1",
  });
  assert.equal(completed.enqueued, true);

  const active = fakeQueue("active");
  const result = await enqueuePublishJob(active.queue, {
    publishTargetId: "t-3",
    organizationId: "org-1",
  });
  assert.equal(result.enqueued, false);
  assert.equal(result.reason, "active");
  assert.equal(active.added.length, 0);
  assert.deepEqual(active.removed, []);
});

test("a missing job is simply enqueued", async () => {
  const empty = fakeQueue();
  const result = await enqueuePublishJob(empty.queue, {
    publishTargetId: "t-4",
    organizationId: "org-1",
  });
  assert.equal(result.enqueued, true);
  assert.deepEqual(empty.removed, []);
  assert.equal(empty.added.length, 1);
});
