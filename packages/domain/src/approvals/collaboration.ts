// Feature 61: Collaboration helpers — @mentions, task priorities/due dates,
// task stats, and sequential entity version numbers. Pure logic so the web
// layer stays thin and the behavior is unit-testable.

export type TaskPriorityName = "LOW" | "MEDIUM" | "HIGH" | "URGENT";
export type TaskStatusName = "OPEN" | "IN_PROGRESS" | "DONE" | "ARCHIVED";

export const PRIORITY_RANK: Record<TaskPriorityName, number> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
  URGENT: 3,
};

export const PRIORITY_WEIGHT: Record<TaskPriorityName, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  URGENT: 4,
};

export interface TaskLike {
  id: string;
  status: TaskStatusName;
  priority: TaskPriorityName;
  dueAt?: Date | string | null;
}

/** True when an open/in-progress task passed its due date. */
export function isTaskOverdue<T extends TaskLike>(
  task: T,
  now: Date = new Date(),
): boolean {
  if (task.status === "DONE" || task.status === "ARCHIVED") return false;
  if (!task.dueAt) return false;
  const due = task.dueAt instanceof Date ? task.dueAt : new Date(task.dueAt);
  return due.getTime() < now.getTime();
}

/** Urgency-first ordering: open before done, then priority, then due date. */
export function sortTasks<T extends TaskLike>(tasks: T[], _now: Date = new Date()): T[] {
  const activeFirst = (s: TaskStatusName): number => (s === "OPEN" || s === "IN_PROGRESS" ? 0 : 1);
  return [...tasks].sort((a, b) => {
    const byStatus = activeFirst(a.status) - activeFirst(b.status);
    if (byStatus !== 0) return byStatus;
    const byPriority = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
    if (byPriority !== 0) return byPriority;
    const aDue = a.dueAt ? (a.dueAt instanceof Date ? a.dueAt.getTime() : new Date(a.dueAt).getTime()) : Infinity;
    const bDue = b.dueAt ? (b.dueAt instanceof Date ? b.dueAt.getTime() : new Date(b.dueAt).getTime()) : Infinity;
    if (aDue !== bDue) return aDue - bDue;
    return a.id < b.id ? -1 : 1;
  });
}

export interface TaskStats {
  total: number;
  open: number;
  inProgress: number;
  done: number;
  archived: number;
  overdue: number;
  byPriority: Record<TaskPriorityName, number>;
}

export function summarizeTasks<T extends TaskLike>(tasks: T[], now: Date = new Date()): TaskStats {
  const stats: TaskStats = {
    total: tasks.length,
    open: 0,
    inProgress: 0,
    done: 0,
    archived: 0,
    overdue: 0,
    byPriority: { LOW: 0, MEDIUM: 0, HIGH: 0, URGENT: 0 },
  };
  for (const t of tasks) {
    if (t.status === "OPEN" || t.status === "IN_PROGRESS") {
      stats[t.status === "OPEN" ? "open" : "inProgress"] += 1;
      if (isTaskOverdue(t, now)) stats.overdue += 1;
    } else if (t.status === "DONE") stats.done += 1;
    else if (t.status === "ARCHIVED") stats.archived += 1;
    stats.byPriority[t.priority] += 1;
  }
  return stats;
}

/** Extract unique "@name" mentions from a comment body. */
export function extractMentions(body: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /@([\w.-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const name = m[1].toLowerCase();
    if (!seen.has(name)) {
      seen.add(name);
      out.push(m[1]);
    }
  }
  return out;
}

export interface MentionRow {
  name: string;
  userId?: string | null;
}

/** Resolve extracted mentions against known users (name or email prefix match). */
export function resolveMentions(
  mentions: string[],
  users: { id: string; name?: string | null; email?: string | null }[],
): MentionRow[] {
  const matchable = new Map<string, string[]>();
  for (const u of users) {
    const keys = new Set<string>();
    if (u.name) keys.add(u.name.toLowerCase());
    if (u.email) keys.add(u.email.toLowerCase().split("@")[0]);
    for (const k of keys) {
      const existing = matchable.get(k) ?? [];
      existing.push(u.id);
      matchable.set(k, existing);
    }
  }
  return mentions.map((name) => {
    const key = name.toLowerCase();
    const userId = matchable.get(key)?.[0] ?? null;
    return { name, userId: userId ?? undefined };
  });
}

/** Next sequential version number for an entity (max seen + 1). */
export function nextVersionNumber(versions: { version: number }[]): number {
  return versions.reduce((max, v) => Math.max(max, v.version), 0) + 1;
}