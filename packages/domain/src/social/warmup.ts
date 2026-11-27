import { z } from "zod";

// ─── Social account warm-up: 14-day gradual-activity plan ────────────────────
// New accounts that post at full volume get flagged. Each platform detects
// automation differently, so every platform gets its OWN task list below —
// TikTok cares about watch-time + sounds, Facebook about Groups + Page
// completeness, LinkedIn punishes external links, X/Threads are
// reply-first, YouTube wants Shorts + subs, Snapchat wants sends + Spotlight.
// Posting ramps per platform (see PLATFORM_DAILY_CAPS) while the user ticks
// off daily engagement tasks. Per-account opt-in: the SocialAccount row
// carries warmupEnabled + warmupStatus, tasks persist as SocialWarmupTask
// rows generated on start.

export const WARMUP_DURATION_DAYS = 14;

export const WARMUP_STATUSES = [
  "DISABLED",
  "NOT_STARTED",
  "IN_PROGRESS",
  "COMPLETED",
  "SKIPPED",
] as const;
export type WarmupStatus = (typeof WARMUP_STATUSES)[number];
export const WarmupStatusSchema = z.enum(WARMUP_STATUSES);

/**
 * Per-platform daily POST caps while IN_PROGRESS: [days 1-3, days 4-7, days 8-14].
 *
 * Text platforms (X/Threads) tolerate more volume; YouTube/LinkedIn punish
 * fast ramps, so they stay at 1/day for the full first week.
 */
export const PLATFORM_DAILY_CAPS: Record<string, [number, number, number]> = {
  TIKTOK: [1, 2, 3],
  INSTAGRAM: [1, 2, 3],
  FACEBOOK: [1, 2, 3],
  YOUTUBE: [1, 1, 2],
  LINKEDIN: [1, 1, 2],
  X: [2, 3, 5],
  THREADS: [2, 3, 5],
  SNAPCHAT: [1, 2, 3],
};

/** Daily post cap while IN_PROGRESS. Uncapped otherwise. Platform-aware. */
export function warmupDailyCap(day: number, platform?: string): number {
  // `platform && …` would keep "" in the union (""[0] is string) — use a
  // ternary so only the tuple (or the fallback) reaches the indexing below.
  const caps = (platform ? PLATFORM_DAILY_CAPS[platform] : undefined) ?? [1, 2, 3];
  if (day <= 3) return caps[0] ?? 1;
  if (day <= 7) return caps[1] ?? 2;
  return caps[2] ?? 3;
}

export interface WarmupTaskDef {
  taskKey: string;
  label: string;
  countsAsPost: boolean;
}

export interface WarmupDayPlan {
  day: number;
  maxPosts: number;
  tasks: WarmupTaskDef[];
}

function engagementFor(platform: string, day: number): WarmupTaskDef[] {
  switch (platform) {
    case "TIKTOK":
      return tiktokTasks(day);
    case "INSTAGRAM":
      return instagramTasks(day);
    case "FACEBOOK":
      return facebookTasks(day);
    case "YOUTUBE":
      return youtubeTasks(day);
    case "LINKEDIN":
      return linkedinTasks(day);
    case "X":
      return xTasks(day);
    case "THREADS":
      return threadsTasks(day);
    case "SNAPCHAT":
      return snapchatTasks(day);
    default:
      return genericTasks(day);
  }
}

// ─── TikTok: watch-time is king. FYP signals + sounds + no links early ──────
function tiktokTasks(day: number): WarmupTaskDef[] {
  const tasks: WarmupTaskDef[] = [
    { taskKey: "WATCH_FYP", label: "Watch For You feed 25-30 min (full videos, no mass-skipping)", countsAsPost: false },
    { taskKey: "LIKE_5", label: "Like 5-10 niche videos", countsAsPost: false },
  ];
  if (day === 1) {
    tasks.push({ taskKey: "COMPLETE_PROFILE", label: "Complete profile: avatar, bio, link, creator/business switch", countsAsPost: false });
  }
  if (day >= 2) {
    tasks.push({ taskKey: "COMMENT_2", label: "Leave 2 genuine comments (no links, no selling)", countsAsPost: false });
  }
  if (day >= 3) {
    tasks.push({ taskKey: "FOLLOW_3", label: "Follow 3-5 niche creators", countsAsPost: false });
  }
  if (day >= 4) {
    tasks.push({ taskKey: "SAVE_SOUNDS", label: "Save 3 trending sounds for later videos", countsAsPost: false });
  }
  if (day >= 6) {
    tasks.push({ taskKey: "DUET_STITCH", label: "Duet or Stitch 1 niche video (or draft one)", countsAsPost: false });
  }
  if (day >= 8) {
    tasks.push({ taskKey: "GO_LIVE_PREP", label: "Check LIVE eligibility + plan first live topic", countsAsPost: false });
  }
  return tasks;
}

// ─── Instagram: Reels views + Stories + Saves; hashtags only after day 4 ───
function instagramTasks(day: number): WarmupTaskDef[] {
  const tasks: WarmupTaskDef[] = [
    { taskKey: "WATCH_REELS", label: "Watch Reels 20 min + view 5-10 Stories fully (react to 2)", countsAsPost: false },
    { taskKey: "LIKE_SAVE", label: "Like 5 posts + Save 2 niche posts", countsAsPost: false },
  ];
  if (day === 1) {
    tasks.push({ taskKey: "COMPLETE_PROFILE", label: "Complete profile: photo, bio, category, action buttons", countsAsPost: false });
  }
  if (day >= 2) {
    tasks.push({ taskKey: "COMMENT_2", label: "Leave 2 thoughtful comments (4+ words, no emojis-only)", countsAsPost: false });
  }
  if (day >= 3) {
    tasks.push({ taskKey: "FOLLOW_3", label: "Follow 3-5 niche accounts", countsAsPost: false });
  }
  if (day >= 4) {
    tasks.push({ taskKey: "STORY_1", label: "Post 1 native Story (poll/sticker, no links)", countsAsPost: false });
  }
  if (day >= 7) {
    tasks.push({ taskKey: "COLLAB_CHECK", label: "Identify 3 accounts for future Collab posts", countsAsPost: false });
  }
  return tasks;
}

// ─── Facebook: Page completeness + Groups are the trust signals ─────────────
function facebookTasks(day: number): WarmupTaskDef[] {
  const tasks: WarmupTaskDef[] = [
    { taskKey: "SCROLL_FEED", label: "Scroll Feed 15-20 min, read posts fully, watch 2 videos", countsAsPost: false },
    { taskKey: "REACT_5", label: "React to 5 niche posts (Like/Love, not just Like)", countsAsPost: false },
  ];
  if (day === 1) {
    tasks.push({ taskKey: "COMPLETE_PAGE", label: "Complete Page: photo, cover, About, hours, action button, invite 10 friends", countsAsPost: false });
  }
  if (day >= 2) {
    tasks.push({ taskKey: "JOIN_GROUP", label: "Join 1 niche Group + react to 2 posts inside it", countsAsPost: false });
    tasks.push({ taskKey: "COMMENT_2", label: "Comment helpfully in 2 places (no links, no promo)", countsAsPost: false });
  }
  if (day >= 3) {
    tasks.push({ taskKey: "STORY_1", label: "Post 1 Page Story (behind-the-scenes photo)", countsAsPost: false });
  }
  if (day >= 5) {
    tasks.push({ taskKey: "GROUP_COMMENT", label: "Answer 1 Group question in depth (this builds reach)", countsAsPost: false });
  }
  if (day >= 8) {
    tasks.push({ taskKey: "EVENT_CHECK", label: "Create or join 1 niche Event", countsAsPost: false });
  }
  return tasks;
}

// ─── YouTube: watch-history + subs. Strictest ramp: 1/day all week 1 ────────
function youtubeTasks(day: number): WarmupTaskDef[] {
  const tasks: WarmupTaskDef[] = [
    { taskKey: "WATCH_30MIN", label: "Watch 25-30 min niche content (full videos, not clicks)", countsAsPost: false },
    { taskKey: "LIKE_SUB", label: "Like 3 videos + Subscribe to 1-2 niche channels", countsAsPost: false },
  ];
  if (day === 1) {
    tasks.push({ taskKey: "COMPLETE_CHANNEL", label: "Complete channel: icon, banner, About, links, handle", countsAsPost: false });
  }
  if (day >= 2) {
    tasks.push({ taskKey: "COMMENT_1", label: "Leave 1 substantive comment (shows watch-time)", countsAsPost: false });
  }
  if (day >= 4) {
    tasks.push({ taskKey: "SHORTS_CHECK", label: "Study 3 viral Shorts in your niche (hook + pacing notes)", countsAsPost: false });
  }
  if (day >= 6) {
    tasks.push({ taskKey: "PLAYLIST_1", label: "Create/maintain 1 public playlist in your niche", countsAsPost: false });
  }
  if (day >= 9) {
    tasks.push({ taskKey: "COMMUNITY_POST", label: "Publish 1 Community-tab poll or image", countsAsPost: false });
  }
  return tasks;
}

// ─── LinkedIn: no external links (kills reach). Comments > posts early ──────
function linkedinTasks(day: number): WarmupTaskDef[] {
  const tasks: WarmupTaskDef[] = [
    { taskKey: "SCROLL_FEED", label: "Read feed 15 min fully (dwell time matters here)", countsAsPost: false },
    { taskKey: "REACT_5", label: "React to 5 niche posts + Follow 2 creators/companies", countsAsPost: false },
  ];
  if (day === 1) {
    tasks.push({ taskKey: "COMPLETE_PAGE", label: "Complete Page/profile: logo, tagline, About, specialties, invite connections", countsAsPost: false });
  }
  if (day >= 2) {
    tasks.push({ taskKey: "COMMENT_2", label: "Write 2 insight comments (2+ lines, zero links, zero pitch)", countsAsPost: false });
  }
  if (day >= 4) {
    tasks.push({ taskKey: "CONNECT_3", label: "Send 3 personalized connection requests (no pitch)", countsAsPost: false });
  }
  if (day >= 7) {
    tasks.push({ taskKey: "REPOST_1", label: "Repost 1 niche post WITH your take (no bare reposts)", countsAsPost: false });
  }
  return tasks;
}

// ─── X: reply-first. Replies build trust faster than posts on new accounts ──
function xTasks(day: number): WarmupTaskDef[] {
  const tasks: WarmupTaskDef[] = [
    { taskKey: "SCROLL_15", label: "Read timeline 15 min (open threads fully)", countsAsPost: false },
    { taskKey: "LIKE_REPOST", label: "Like 5 + Repost 1 niche post", countsAsPost: false },
  ];
  if (day === 1) {
    tasks.push({ taskKey: "COMPLETE_PROFILE", label: "Complete profile: avatar, banner, bio, pinned post", countsAsPost: false });
  }
  if (day >= 2) {
    tasks.push({ taskKey: "REPLY_3", label: "Reply 3x helpfully to niche accounts (no links)", countsAsPost: false });
  }
  if (day >= 3) {
    tasks.push({ taskKey: "FOLLOW_5", label: "Follow 5 niche accounts + 1 List", countsAsPost: false });
  }
  if (day >= 5) {
    tasks.push({ taskKey: "BOOKMARK_STUDY", label: "Bookmark 3 high-performing posts, note their hooks", countsAsPost: false });
  }
  if (day >= 8) {
    tasks.push({ taskKey: "SPACE_1", label: "Listen to 1 Space in your niche + ask or comment", countsAsPost: false });
  }
  return tasks;
}

// ─── Threads: same reply-first DNA as X, tied to Instagram graph ────────────
function threadsTasks(day: number): WarmupTaskDef[] {
  const tasks: WarmupTaskDef[] = [
    { taskKey: "SCROLL_15", label: "Scroll 15 min + open full threads", countsAsPost: false },
    { taskKey: "LIKE_REPLY", label: "Like 5 + reply to 2 threads genuinely", countsAsPost: false },
  ];
  if (day === 1) {
    tasks.push({ taskKey: "IMPORT_IG", label: "Import Instagram follows + complete bio/photo", countsAsPost: false });
  }
  if (day >= 3) {
    tasks.push({ taskKey: "FOLLOW_5", label: "Follow 5 niche voices", countsAsPost: false });
  }
  if (day >= 5) {
    tasks.push({ taskKey: "REPOST_1", label: "Repost 1 thread with your added insight", countsAsPost: false });
  }
  return tasks;
}

// ─── Snapchat: sending + Spotlight views. Must feel like a real person ──────
function snapchatTasks(day: number): WarmupTaskDef[] {
  const tasks: WarmupTaskDef[] = [
    { taskKey: "SPOTLIGHT_15", label: "Watch Spotlight 15 min + subscribe to 2 niche creators", countsAsPost: false },
    { taskKey: "SEND_SNAPS", label: "Send 3-5 personal Snaps + reply to all messages", countsAsPost: false },
  ];
  if (day === 1) {
    tasks.push({ taskKey: "COMPLETE_PROFILE", label: "Complete public profile: Bitmoji/photo, bio, location, link", countsAsPost: false });
  }
  if (day >= 2) {
    tasks.push({ taskKey: "STORY_1", label: "Post 1 Story (raw day-in-life, stickers ok)", countsAsPost: false });
  }
  if (day >= 3) {
    tasks.push({ taskKey: "ADD_3", label: "Add 3 niche friends by username/mention", countsAsPost: false });
  }
  if (day >= 6) {
    tasks.push({ taskKey: "SPOTLIGHT_STUDY", label: "Save 3 viral Spotlight formats to imitate", countsAsPost: false });
  }
  return tasks;
}

function genericTasks(day: number): WarmupTaskDef[] {
  const tasks: WarmupTaskDef[] = [
    { taskKey: "WATCH_FEED", label: "Scroll the feed 15-20 min and read posts fully", countsAsPost: false },
    { taskKey: "LIKE_5", label: "Like 5-10 posts in your niche", countsAsPost: false },
  ];
  if (day >= 2) {
    tasks.push({ taskKey: "COMMENT_2", label: "Leave 2 genuine comments (no links, no selling)", countsAsPost: false });
  }
  if (day >= 3) {
    tasks.push({ taskKey: "FOLLOW_3", label: "Follow 3-5 creators in your niche", countsAsPost: false });
  }
  return tasks;
}

function postTasksFor(day: number, platform: string): WarmupTaskDef[] {
  const cap = warmupDailyCap(day, platform);
  const format = platformPostFormat(platform, day);
  const tasks: WarmupTaskDef[] = [];
  for (let i = 1; i <= cap; i++) {
    tasks.push({
      taskKey: `POST_${i}`,
      label:
        cap === 1
          ? `Publish max 1 ${format} (no links — links trigger spam filters in week 1)`
          : `Publish ${format} ${i} of ${cap} max (space hours apart, reply to every comment)`,
      countsAsPost: true,
    });
  }
  return tasks;
}

/** What "one post" means per platform at this stage of warming. */
function platformPostFormat(platform: string, day: number): string {
  switch (platform) {
    case "TIKTOK":
      return day <= 3 ? "value-first video (trending sound, no CTA)" : "value-first video";
    case "INSTAGRAM":
      return day <= 3 ? "Reel (no hashtags yet, no link sticker)" : "Reel";
    case "FACEBOOK":
      return day <= 3 ? "native Page post, zero external links (links kill reach)" : "native Page post";
    case "YOUTUBE":
      return day <= 7 ? "1 Short only (no long-form until week 2)" : "Short (long-form unlocked)";
    case "LINKEDIN":
      return day <= 7 ? "text-only post, zero external links (link = reach death)" : "text or image post";
    case "X":
      return day <= 3 ? "short text post (no links, no thread yet)" : "post or short thread";
    case "THREADS":
      return day <= 3 ? "single text thread (no links yet)" : "thread";
    case "SNAPCHAT":
      return day <= 3 ? "Spotlight or Story (raw, native, no promos)" : "Spotlight/Story";
    default:
      return "value-first post";
  }
}

/** One-line ramp summary per platform for the UI header. */
export function warmupRampSummary(platform: string): string {
  const caps = PLATFORM_DAILY_CAPS[platform] ?? [1, 2, 3];
  return `Days 1-3: ${caps[0]}/day · days 4-7: ${caps[1]}/day · days 8-14: ${caps[2]}/day`;
}

/** Deterministic 14-day plan for a platform. Pure function — same input, same plan. */
export function buildWarmupPlan(platform: string): WarmupDayPlan[] {
  const plan: WarmupDayPlan[] = [];
  for (let day = 1; day <= WARMUP_DURATION_DAYS; day++) {
    const tasks = [...engagementFor(platform, day), ...postTasksFor(day, platform)];
    // Day 1 is observe-only on top of the single post: keep it light.
    plan.push({ day, maxPosts: warmupDailyCap(day, platform), tasks });
  }
  return plan;
}

/** Flattened rows to insert on warm-up start. */
export function buildWarmupTaskRows(platform: string): Array<{
  day: number;
  taskKey: string;
  label: string;
  countsAsPost: boolean;
}> {
  return buildWarmupPlan(platform).flatMap((d) =>
    d.tasks.map((t) => ({ day: d.day, taskKey: t.taskKey, label: t.label, countsAsPost: t.countsAsPost })),
  );
}

export const WarmupActionSchema = z.object({
  action: z.enum(["enable", "disable", "start", "skip", "complete_task", "uncomplete_task", "reset", "advance_day"]),
  day: z.number().int().min(1).max(WARMUP_DURATION_DAYS).optional(),
  taskKey: z.string().trim().min(1).max(60).optional(),
});

export type WarmupAction = z.infer<typeof WarmupActionSchema>;
