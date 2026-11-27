import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PRIORITY_RANK,
  isTaskOverdue,
  sortTasks,
  summarizeTasks,
  extractMentions,
  resolveMentions,
  nextVersionNumber,
} from "../approvals/collaboration.js";

const task = (over: Partial<import("../approvals/collaboration.js").TaskLike> = {}) => ({
  id: "t",
  status: "OPEN" as const,
  priority: "MEDIUM" as const,
  ...over,
});

describe("task priorities", () => {
  it("ranks urgency linearly", () => {
    assert.equal(PRIORITY_RANK.LOW, 0);
    assert.equal(PRIORITY_RANK.MEDIUM, 1);
    assert.equal(PRIORITY_RANK.HIGH, 2);
    assert.equal(PRIORITY_RANK.URGENT, 3);
  });
});

describe("isTaskOverdue", () => {
  const now = new Date("2026-01-10T12:00:00Z");
  it("flags overdue only for actionable tasks past the due date", () => {
    assert.equal(isTaskOverdue(task({ dueAt: "2026-01-09T00:00:00Z" }), now), true);
    assert.equal(isTaskOverdue(task({ dueAt: "2026-01-11T00:00:00Z" }), now), false);
    assert.equal(isTaskOverdue(task({ dueAt: "2026-01-09T00:00:00Z", status: "DONE" }), now), false);
    assert.equal(isTaskOverdue(task({ dueAt: "2026-01-09T00:00:00Z", status: "ARCHIVED" }), now), false);
    assert.equal(isTaskOverdue(task({}), now), false);
  });
});

describe("sortTasks + summarizeTasks", () => {
  it("orders by open-first, priority, then due date", () => {
    const tasks = [
      task({ id: "a", priority: "LOW", dueAt: "2026-01-01" }),
      task({ id: "b", priority: "URGENT", dueAt: "2026-02-01", status: "DONE" }),
      task({ id: "c", priority: "MEDIUM", dueAt: "2026-01-15" }),
      task({ id: "d", priority: "URGENT", dueAt: "2026-01-05" }),
    ];
    assert.deepEqual(
      sortTasks(tasks).map((t) => t.id),
      ["d", "c", "a", "b"],
    );
  });

  it("counts buckets + overdue", () => {
    const now = new Date("2026-01-10T12:00:00Z");
    const stats = summarizeTasks(
      [
        task({ id: "a", dueAt: "2026-01-01", priority: "URGENT" }),
        task({ id: "b", status: "IN_PROGRESS", priority: "HIGH" }),
        task({ id: "c", status: "DONE", priority: "HIGH" }),
        task({ id: "d", status: "ARCHIVED", priority: "LOW" }),
      ],
      now,
    );
    assert.equal(stats.total, 4);
    assert.equal(stats.open, 1);
    assert.equal(stats.inProgress, 1);
    assert.equal(stats.done, 1);
    assert.equal(stats.archived, 1);
    assert.equal(stats.overdue, 1);
    assert.deepEqual(stats.byPriority, { LOW: 1, MEDIUM: 0, HIGH: 2, URGENT: 1 });
  });
});

describe("mentions", () => {
  it("extracts unique @mentions", () => {
    assert.deepEqual(extractMentions("Hey @sophie check @sophie and @omar-92 pls"), ["sophie", "omar-92"]);
    assert.deepEqual(extractMentions("no one here"), []);
  });
  it("resolves mentions against users by name or email prefix", () => {
    const users = [
      { id: "u1", name: "Sophie", email: "sophie@agency.dev" },
      { id: "u2", name: "Omar", email: "omar@agency.dev" },
    ];
    assert.deepEqual(resolveMentions(["sophie", "unknown"], users), [
      { name: "sophie", userId: "u1" },
      { name: "unknown", userId: undefined },
    ]);
  });
});

describe("version numbers", () => {
  it("returns max+1 and starts at 1", () => {
    assert.equal(nextVersionNumber([]), 1);
    assert.equal(nextVersionNumber([{ version: 1 }, { version: 3 }]), 4);
  });
});