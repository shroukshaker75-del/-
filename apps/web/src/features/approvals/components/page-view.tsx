"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  UserRoundCheck,
  XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/components/EmptyState";
import { getOrgId } from "@/features/workspace/hooks/selection";

// ─── Feature 60: Approval System ────────────────────────────────────────────
// AI Draft → Manager → Client → Approved → Scheduled, with frozen snapshots,
// comments/mentions per request (Feature 61), and a full change-history feed.

type Stage = "AI_DRAFT" | "MANAGER_REVIEW" | "CLIENT_REVIEW" | "APPROVED" | "SCHEDULED" | "REJECTED";

interface FlowTick {
  name: Stage;
  label: string;
  state: "done" | "current" | "pending" | "rejected";
}

interface ApprovalRequest {
  id: string;
  entityType: string;
  entityId: string;
  title: string;
  snapshot?: {
    hook?: string;
    body?: string;
    pillar?: string;
    tone?: string;
    meta?: Record<string, string> | null;
  } | null;
  workflow: "INTERNAL" | "AGENCY";
  stage: Stage;
  managerApproved?: boolean | null;
  clientApproved?: boolean | null;
  clientName?: string | null;
  assignedReviewer?: { id: string; name: string | null; email: string | null } | null;
  requestedBy?: { id: string; name: string | null; email: string | null } | null;
  note?: string | null;
  scheduledFor?: string | null;
  dueAt?: string | null;
  createdAt: string;
  flow: { stages: FlowTick[]; completed: boolean; rejected: boolean; nextActor: "MANAGER" | "CLIENT" | "SYSTEM" | "NONE" };
}

interface Comment {
  id: string;
  body: string;
  author?: { id: string; name: string | null; email: string | null } | null;
  createdAt: string;
}

interface ActivityEntry {
  id: string;
  action: string;
  detail?: unknown;
  user?: { id: string; name: string | null } | null;
  createdAt: string;
}

const ENTITY_TYPES = [
  "content_asset",
  "content_batch",
  "strategy",
  "campaign",
  "ad_creative",
  "email",
  "landing_page",
  "calendar",
  "experiment",
];
const TYPE_LABELS: Record<string, string> = {
  content_asset: "Content Asset",
  content_batch: "Content Batch",
  strategy: "Strategy",
  campaign: "Campaign",
  ad_creative: "Ad Creative",
  email: "Email",
  landing_page: "Landing Page",
  calendar: "Calendar",
  experiment: "Experiment",
};
const STAGE_BADGE: Record<string, string> = {
  AI_DRAFT: "border-border bg-white/[0.04] text-muted-foreground",
  MANAGER_REVIEW: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  CLIENT_REVIEW: "bg-sky-500/15 text-sky-400 border-sky-500/30",
  APPROVED: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  SCHEDULED: "bg-violet-500/15 text-violet-400 border-violet-500/30",
  REJECTED: "bg-rose-500/15 text-rose-400 border-rose-500/30",
};

function authHeaders(json?: boolean): Record<string, string> {
  const h: Record<string, string> = { "x-organization-id": getOrgId() };
  if (json) h["Content-Type"] = "application/json";
  return h;
}

export default function ApprovalsPage() {
  const [requests, setRequests] = useState<ApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [workflow, setWorkflow] = useState<"" | "INTERNAL" | "AGENCY">("");
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [details, setDetails] = useState<{ comments: Comment[]; activity: ActivityEntry[] } | null>(null);
  const [commentBody, setCommentBody] = useState("");
  const [contentAssets, setContentAssets] = useState<
    { id: string; hook: string; type: string; status: string }[]
  >([]);

  const [form, setForm] = useState({
    entityType: "content_asset",
    entityId: "",
    title: "",
    workflow: "AGENCY" as "INTERNAL" | "AGENCY",
    assignedReviewerId: "",
    clientName: "",
    clientEmail: "",
    note: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = workflow ? `?workflow=${workflow}` : "";
      const res = await fetch(`/api/approvals${q}`, { headers: authHeaders() });
      const data = await res.json();
      setRequests(data.requests ?? []);
    } finally {
      setLoading(false);
    }
  }, [workflow]);

  useEffect(() => {
    void load();
  }, [load]);

  // Content Studio files approvals automatically, but the manual form should
  // also be able to pick a real asset instead of asking for a raw database id.
  useEffect(() => {
    let cancelled = false;
    void fetch("/api/content", { headers: authHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { assets?: { id: string; hook: string; type: string; status: string }[] } | null) => {
        if (!cancelled) setContentAssets(data?.assets ?? []);
      })
      .catch(() => {
        // best-effort
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openDetails = async (id: string) => {
    if (openId === id) {
      setOpenId(null);
      setDetails(null);
      return;
    }
    setOpenId(id);
    setDetails(null);
    const [c, a] = await Promise.all([
      fetch(`/api/comments?entityType=approval&entityId=${id}`, { headers: authHeaders() }).then((r) => r.json()),
      fetch(`/api/activity?entityType=approval&entityId=${id}`, { headers: authHeaders() }).then((r) => r.json()),
    ]);
    setDetails({ comments: c.comments ?? [], activity: a.entries ?? [] });
  };

  const submitApproval = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/approvals", {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          ...form,
          clientName: form.workflow === "AGENCY" ? form.clientName : undefined,
          clientEmail: form.workflow === "AGENCY" ? form.clientEmail : undefined,
          assignedReviewerId: form.assignedReviewerId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to submit");
      setForm({ ...form, entityId: "", title: "", note: "", clientName: "", clientEmail: "", assignedReviewerId: "" });
      setShowForm(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to submit");
    } finally {
      setBusy(false);
    }
  };

  const advance = async (r: ApprovalRequest, actor: "MANAGER" | "CLIENT" | "SYSTEM", approved: boolean, scheduledFor?: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/approvals/${r.id}`, {
        method: "PATCH",
        headers: authHeaders(true),
        body: JSON.stringify({ actor, approved, scheduledFor }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to advance");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to advance");
    } finally {
      setBusy(false);
    }
  };

  const postComment = async (id: string) => {
    if (!commentBody.trim()) return;
    const res = await fetch("/api/comments", {
      method: "POST",
      headers: authHeaders(true),
      body: JSON.stringify({ entityType: "approval", entityId: id, body: commentBody.trim() }),
    });
    if (res.ok) {
      setCommentBody("");
      // Refresh the open thread in place (openDetails would toggle it shut).
      const [c, a] = await Promise.all([
        fetch(`/api/comments?entityType=approval&entityId=${id}`, { headers: authHeaders() }).then((r) => r.json()),
        fetch(`/api/activity?entityType=approval&entityId=${id}`, { headers: authHeaders() }).then((r) => r.json()),
      ]);
      setDetails({ comments: c.comments ?? [], activity: a.entries ?? [] });
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Approval Center"
        description="Feature 60: AI drafts, humans approve. Every content asset, strategy, calendar, campaign, ad, email, and landing page rides the AI Draft → Manager → Client → Approved → Scheduled workflow with a frozen snapshot, comments, and a change-history audit trail." data-tour="approvals-approval-center"
      />

      <div className="flex flex-wrap items-center gap-2">
        <Badge onClick={() => setWorkflow("")} className="cursor-pointer" variant={workflow === "" ? "default" : "outline"}>
          All
        </Badge>
        <Badge onClick={() => setWorkflow("AGENCY")} className="cursor-pointer" variant={workflow === "AGENCY" ? "default" : "outline"}>
          Agency (client review)
        </Badge>
        <Badge onClick={() => setWorkflow("INTERNAL")} className="cursor-pointer" variant={workflow === "INTERNAL" ? "default" : "outline"}>
          Internal
        </Badge>
        <div className="flex-1" />
        <Button size="sm" onClick={() => setShowForm((v) => !v)}>
          <Plus className="mr-1 h-4 w-4" /> New approval
        </Button>
      </div>

      {showForm && (
        <Card data-tour="approvals-approvals-page">
          <CardContent className="grid gap-4 pt-6">
            <div className="grid gap-4 md:grid-cols-3">
              <div className="grid gap-2">
                <Label>Entity type</Label>
                <select
                  className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
                  value={form.entityType}
                  onChange={(e) => setForm({ ...form, entityType: e.target.value })}
                >
                  {ENTITY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {TYPE_LABELS[t] ?? t}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-2">
                <Label>{form.entityType === "content_asset" ? "Content asset" : "Entity ID"}</Label>
                {form.entityType === "content_asset" ? (
                  <select
                    className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
                    value={form.entityId}
                    onChange={(e) => {
                      const asset = contentAssets.find((a) => a.id === e.target.value);
                      setForm({
                        ...form,
                        entityId: e.target.value,
                        title:
                          form.title ||
                          (asset ? `${asset.type.replaceAll("_", " ")} · ${asset.hook.slice(0, 70)}` : ""),
                      });
                    }}
                  >
                    <option value="">Select a content asset…</option>
                    {contentAssets.map((asset) => (
                      <option key={asset.id} value={asset.id}>
                        {asset.hook.slice(0, 70)} ({asset.status})
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input value={form.entityId} onChange={(e) => setForm({ ...form, entityId: e.target.value })} placeholder="Entity id" />
                )}
                {form.entityType === "content_asset" && contentAssets.length === 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    No content assets yet — generate some in Content Studio first.
                  </p>
                )}
              </div>
              <div className="grid gap-2">
                <Label>Workflow</Label>
                <select
                  className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
                  value={form.workflow}
                  onChange={(e) => setForm({ ...form, workflow: e.target.value as "INTERNAL" | "AGENCY" })}
                >
                  <option value="AGENCY">Agency (manager → client)</option>
                  <option value="INTERNAL">Internal (manager only)</option>
                </select>
              </div>
              <div className="grid gap-2 md:col-span-3">
                <Label>Title</Label>
                <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. June product-launch TikTok scripts" />
              </div>
              {form.workflow === "AGENCY" && (
                <>
                  <div className="grid gap-2">
                    <Label>Client name</Label>
                    <Input value={form.clientName} onChange={(e) => setForm({ ...form, clientName: e.target.value })} placeholder="Acme Retail" />
                  </div>
                  <div className="grid gap-2">
                    <Label>Client email</Label>
                    <Input value={form.clientEmail} onChange={(e) => setForm({ ...form, clientEmail: e.target.value })} placeholder="me@acme.com" />
                  </div>
                </>
              )}
              <div className="grid gap-2">
                <Label>Reviewer ID (internal manager)</Label>
                <Input value={form.assignedReviewerId} onChange={(e) => setForm({ ...form, assignedReviewerId: e.target.value })} placeholder="User id (optional)" />
              </div>
              <div className="grid gap-2 md:col-span-3">
                <Label>Submitter note</Label>
                <Textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="What is this and what should reviewers check?" />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Button onClick={submitApproval} disabled={busy || !form.title || !form.entityId}>
                {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}
                Submit for review
              </Button>
              {error && <p className="text-sm text-rose-400">{error}</p>}
            </div>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <div className="flex justify-center py-16 text-muted-foreground">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : requests.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="h-10 w-10" />}
          title="No approval requests"
          description="Submit an entity for review to start the AI → Manager → Client → Approved → Scheduled workflow."
        />
      ) : (
        <div className="flex flex-col gap-4">
          {requests.map((r) => (
            <Card key={r.id}>
              <CardContent className="grid gap-4 pt-6">
                <div className="flex flex-wrap items-center gap-3">
                  <Badge variant="outline">{TYPE_LABELS[r.entityType] ?? r.entityType}</Badge>
                  <Badge variant="outline">{r.workflow === "AGENCY" ? "Agency" : "Internal"}</Badge>
                  <Badge className={STAGE_BADGE[r.stage]}>{r.stage.replaceAll("_", " ")}</Badge>
                  {r.clientName && <span className="text-sm text-muted-foreground">Client: {r.clientName}</span>}
                  <div className="flex-1" />
                  {r.flow.nextActor && r.flow.nextActor !== "NONE" && (
                    <Badge className="bg-white/[0.06] text-foreground">Waiting on: {r.flow.nextActor}</Badge>
                  )}
                </div>

                <div>
                  <h3 className="font-semibold">{r.title}</h3>
                  <p className="text-xs text-muted-foreground">
                    {r.workflow === "AGENCY" && r.clientName ? `${r.clientName} · ` : ""}
                    Requested {new Date(r.createdAt).toLocaleDateString()}
                    {r.dueAt && ` · due ${new Date(r.dueAt).toLocaleDateString()}`}
                  </p>
                </div>

                {(r.snapshot?.hook || r.snapshot?.body) && (
                  <div className="rounded-lg border border-border bg-white/[0.02] p-3">
                    <p className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      Frozen snapshot · what reviewers are approving
                    </p>
                    {r.snapshot.hook && <p className="text-sm font-medium text-foreground">{r.snapshot.hook}</p>}
                    {r.snapshot.body && (
                      <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-xs text-muted-foreground">{r.snapshot.body}</p>
                    )}
                    {(r.snapshot.pillar || r.snapshot.tone) && (
                      <p className="mt-1 text-[10px] text-muted-foreground">
                        {[r.snapshot.pillar, r.snapshot.tone].filter(Boolean).join(" · ")}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-1">
                  {r.flow.stages.map((t, i) => (
                    <div key={t.name} className="flex flex-1 items-center gap-1">
                      <div
                        className={`flex h-6 flex-1 items-center justify-center rounded-md text-[10px] font-medium ${
                          t.state === "done"
                            ? "bg-emerald-500/15 text-emerald-400"
                            : t.state === "current"
                              ? "bg-sky-500/20 text-sky-300"
                              : t.state === "rejected"
                                ? "bg-rose-500/20 text-rose-300"
                                : "bg-white/[0.03] text-muted-foreground"
                        }`}
                      >
                        {t.label}
                      </div>
                      {i < r.flow.stages.length - 1 && <div className="h-px w-2 bg-border" />}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2">
                  {r.stage === "AI_DRAFT" && (
                    <Button size="sm" onClick={() => advance(r, "SYSTEM", true)} disabled={busy}>
                      <Send className="mr-1 h-3.5 w-3.5" /> Submit to manager
                    </Button>
                  )}
                  {r.stage === "MANAGER_REVIEW" && (
                    <>
                      <Button size="sm" onClick={() => advance(r, "MANAGER", true)} disabled={busy}>
                        <UserRoundCheck className="mr-1 h-3.5 w-3.5" /> Approve (Manager)
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => advance(r, "MANAGER", false)} disabled={busy}>
                        <XCircle className="mr-1 h-3.5 w-3.5" /> Request changes
                      </Button>
                    </>
                  )}
                  {r.stage === "CLIENT_REVIEW" && (
                    <>
                      <Button size="sm" onClick={() => advance(r, "CLIENT", true)} disabled={busy}>
                        <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Approve (Client)
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => advance(r, "CLIENT", false)} disabled={busy}>
                        <XCircle className="mr-1 h-3.5 w-3.5" /> Reject
                      </Button>
                    </>
                  )}
                  {r.stage === "APPROVED" && (
                    <>
                      <Button
                        size="sm"
                        disabled
                        title="Scheduling from approvals isn't wired to the publishing calendar yet."
                      >
                        <Send className="mr-1 h-3.5 w-3.5" /> Schedule for tomorrow
                      </Button>
                      <span className="self-center text-xs text-muted-foreground">
                        Not available yet — open the content item to schedule it.
                      </span>
                    </>
                  )}
                  <div className="flex-1" />
                  <Button size="sm" variant="ghost" onClick={() => void openDetails(r.id)}>
                    <MessageSquare className="mr-1 h-3.5 w-3.5" /> Comments & history
                    <ChevronDown className={openId === r.id ? "ml-1 h-3.5 w-3.5 rotate-180" : "ml-1 h-3.5 w-3.5"} />
                  </Button>
                </div>

                {openId === r.id && (
                  <div className="grid gap-4 border-t pt-4 md:grid-cols-2">
                    <div className="grid gap-2">
                      <h4 className="text-sm font-medium">Comments</h4>
                      <div className="flex gap-2">
                        <Input
                          value={commentBody}
                          onChange={(e) => setCommentBody(e.target.value)}
                          placeholder="Reply… (use @name to mention a teammate)"
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void postComment(r.id);
                          }}
                        />
                        <Button size="sm" onClick={() => void postComment(r.id)}>
                          Send
                        </Button>
                      </div>
                      <div className="flex flex-col gap-2">
                        {details?.comments.map((c) => (
                          <div key={c.id} className="rounded-md border border-border bg-white/[0.03] p-2">
                            <p className="text-sm">{c.body}</p>
                            <p className="mt-1 text-[10px] text-muted-foreground">
                              {c.author?.name ?? c.author?.email ?? "Unknown"} · {new Date(c.createdAt).toLocaleString()}
                            </p>
                          </div>
                        ))}
                        {details && details.comments.length === 0 && (
                          <p className="text-xs text-muted-foreground">No comments yet.</p>
                        )}
                      </div>
                    </div>
                    <div className="grid gap-1">
                      <h4 className="text-sm font-medium">Change history</h4>
                      {details?.activity.map((a) => (
                        <p key={a.id} className="text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">{a.action.replaceAll("_", " ")}</span>
                          {" · "}
                          {a.user?.name ?? "System"} · {new Date(a.createdAt).toLocaleString()}
                        </p>
                      ))}
                      {details && details.activity.length === 0 && (
                        <p className="text-xs text-muted-foreground">No activity recorded yet.</p>
                      )}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}