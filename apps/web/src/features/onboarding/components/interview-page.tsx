"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/shared/utils";
import { getOrgId } from "@/features/workspace/hooks/selection";
import type { BrainSnapshot, InterviewFacts } from "@ai-marketing-os/domain/client";

// ─── Types ────────────────────────────────────────────────────────────────────

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

interface InterviewApiResponse {
  reply: string;
  topic?: string | null;
  updatedFacts: InterviewFacts;
  askedTopics: string[];
  unknownTopics: string[];
  researchableTopics: string[];
  completeness: { score: number; missingItems: string[] };
  brainSnapshot?: BrainSnapshot | null;
  skipped?: boolean;
  /** Is this workspace set up at all? Sticky — true for form-onboarded users too. */
  onboardingCompleted?: boolean;
  /**
   * Did *this* turn reach the wrap-up? This is what shows the finish screen.
   * Deliberately not `onboardingCompleted`: that flag is already true for a
   * workspace that onboarded via the form, so keying the screen off it ended
   * the interview instantly for anyone coming back to fill the gaps.
   */
  interviewFinished?: boolean;
}

interface InterviewApiError {
  error?: string;
  code?: string;
}

const EMPTY_COMPLETENESS = { score: 0, missingItems: [] as string[] };
const COMPLETENESS_BLOCKS = 10;

export default function InterviewPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [facts, setFacts] = useState<InterviewFacts>({});
  const [askedTopics, setAskedTopics] = useState<string[]>([]);
  const [unknownTopics, setUnknownTopics] = useState<string[]>([]);
  const [researchableTopics, setResearchableTopics] = useState<string[]>([]);
  const [completeness, setCompleteness] = useState(EMPTY_COMPLETENESS);
  const [brainSnapshot, setBrainSnapshot] = useState<BrainSnapshot | null>(null);
  // Set once the server reports the interview has covered everything and the
  // workspace counts as set up. Until this lands the user has no idea whether
  // the chat is doing anything durable, so the panel is the progress report.
  const [finished, setFinished] = useState(false);

  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [started, setStarted] = useState(false);
  const [unconfigured, setUnconfigured] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Quick mode asks 2 topics per question → roughly half the LLM calls (and
  // tokens) for a complete interview. Defaults on; one click returns to
  // one-at-a-time. The engine is stateless, so switching mid-interview is safe.
  const [quickMode, setQuickMode] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try {
      return localStorage.getItem(QUICK_MODE_KEY) !== "0";
    } catch {
      return true;
    }
  });

  const toggleQuickMode = () => {
    setQuickMode((prev) => {
      try {
        localStorage.setItem(QUICK_MODE_KEY, prev ? "0" : "1");
      } catch { /* Optional persisted preference: continue with the in-memory value. */ }
      return !prev;
    });
  };

  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Guards against StrictMode double-invoking the auto-start effect in dev.
  const startedRef = useRef(false);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading]);

  const INTERVIEW_SKIP_KEY = "interview-skipped";
  const QUICK_MODE_KEY = "interview-quick-mode";

  const send = useCallback(
    async (action: "start" | "answer" | "skip", answer: string | undefined, history: ChatMessage[]) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/interview", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-organization-id": getOrgId(),
          },
          body: JSON.stringify({
            action,
            answer,
            messages: history,
            facts,
            askedTopics,
            unknownTopics,
            researchableTopics,
            topicsPerTurn: quickMode ? 2 : 1,
            ...(brainSnapshot ? { brainSnapshot } : {}),
          }),
        });

        const data = (await res.json()) as InterviewApiResponse & InterviewApiError;

        if (action === "skip") {
          // Best-effort server persistence — the local reminder lands even
          // when the API call fails, so skip always lets the user leave.
          try {
            localStorage.setItem(INTERVIEW_SKIP_KEY, String(Date.now()));
          } catch { /* Optional persisted preference: continue with the in-memory value. */ }
          window.location.href = "/content";
          return;
        }

        if (!res.ok) {
          if (data.code === "LLM_NOT_CONFIGURED") setUnconfigured(true);
          setError(data.error ?? `Request failed (${res.status})`);
          return;
        }

        if (action === "answer") {
          // Resuming clears the local reminder; the overview banner + alerts
          // feed stop nudging once the user is back in the interview.
          try {
            localStorage.removeItem(INTERVIEW_SKIP_KEY);
          } catch { /* Optional persisted preference: continue with the in-memory value. */ }
        }
        setMessages((prev) => [...prev, { role: "assistant", content: data.reply }]);
        setFacts(data.updatedFacts);
        setAskedTopics(data.askedTopics);
        setUnknownTopics(data.unknownTopics);
        setResearchableTopics(data.researchableTopics);
        setCompleteness(data.completeness);
        if (data.brainSnapshot) setBrainSnapshot(data.brainSnapshot);
        // Only an answer that actually wrapped up ends the interview.
        if (action === "answer" && data.interviewFinished) setFinished(true);
        setStarted(true);
      } catch (err) {
        if (action === "skip") {
          // Network failure — still let the user leave with a local reminder.
          try {
            localStorage.setItem(INTERVIEW_SKIP_KEY, String(Date.now()));
          } catch { /* Optional persisted preference: continue with the in-memory value. */ }
          window.location.href = "/content";
          return;
        }
        setError(err instanceof Error ? err.message : "Network error — try again.");
      } finally {
        setLoading(false);
      }
    },
    [facts, askedTopics, unknownTopics, researchableTopics, brainSnapshot, quickMode],
  );

  // Kick off the interview automatically when the page loads.
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    if (!started && !loading) {
      void send("start", undefined, []);
    }
    // Legacy tooling note: framework-specific rule is not part of this ESLint configuration.
  }, []);

  const restart = () => {
    setMessages([]);
    setFacts({});
    setAskedTopics([]);
    setUnknownTopics([]);
    setResearchableTopics([]);
    setCompleteness(EMPTY_COMPLETENESS);
    setBrainSnapshot(null);
    setFinished(false);
    setError(null);
    setUnconfigured(false);
    setStarted(false);
    void send("start", undefined, []);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || loading) return;

    const history = [...messages, { role: "user" as const, content: text }];
    setMessages(history);
    setInput("");
    void send("answer", text, history);
  };

  const thinking = loading && (messages.length === 0 || messages[messages.length - 1]?.role === "user");

  const filledBlocks = Math.round((completeness.score / 100) * COMPLETENESS_BLOCKS);

  return (
    <>
      <header className="flex flex-col gap-2">
        {/* ─── Header actions ─────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">AI Business Interview</h1>
            <p className="text-sm text-muted-foreground">
              A marketing strategist asks one question at a time and builds your
              Business Brain as you chat.
            </p>
          </div>
          {/* Skip is always available — the user can finish later via the
              overview banner or the alerts feed. Restart needs a session. */}
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleQuickMode}
              disabled={loading}
              title={
                quickMode
                  ? "Quick mode asks 2 topics per question — roughly half the turns. Click for one question at a time."
                  : "One question at a time. Click for quick mode (2 topics per question, fewer turns)."
              }
              className="text-muted-foreground hover:text-foreground"
            >
              {quickMode ? "Quick mode: on" : "Quick mode: off"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void send("skip", undefined, messages)}
              disabled={loading}
              className="text-muted-foreground hover:text-foreground"
            >
              Skip for now
            </Button>
            {started && (
              <Button variant="ghost" size="sm" onClick={restart} disabled={loading}>
                Restart
              </Button>
            )}
          </div>
        </div>
      </header>

      <div className="grid w-full items-start gap-4 lg:grid-cols-[1fr_320px]">
        {/* ─── Chat column ─────────────────────────────────────────────────────── */}
        <Card className="flex min-h-[540px] flex-col justify-between">
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
                <CardDescription>Strategist · always listening</CardDescription>
              </div>
              <CardDescription className="tabular-nums">
                Brain completeness: <span className="font-medium text-foreground">{completeness.score}%</span>
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col gap-4">
            {/* Message list */}
            <div className="flex max-h-[52vh] flex-1 flex-col gap-3 overflow-y-auto pr-1">
              {messages.length === 0 && !loading && (
                <p className="text-sm text-muted-foreground">
                  Ask anything to get started — the strategist will pick the most
                  important missing detail first.
                </p>
              )}

              {messages.map((message, index) => (
                <div
                  key={index}
                  className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[85%] whitespace-pre-wrap rounded-xl border px-4 py-2.5 text-sm shadow-sm ${
                      message.role === "user"
                        ? "border-border-strong bg-white/[0.06] text-foreground"
                        : "border-border bg-card"
                    }`}
                  >
                    {message.content}
                  </div>
                </div>
              ))}

              {thinking && (
                <div className="flex justify-start">
                  <div className="shimmer-border flex items-center gap-1.5 rounded-xl border border-border bg-card px-4 py-3">
                    <span className="thinker-dot" />
                    <span className="thinker-dot" />
                    <span className="thinker-dot" />
                    <span className="ml-2 text-xs text-muted-foreground">
                      Strategist is thinking…
                    </span>
                  </div>
                </div>
              )}
              {loading && !thinking && messages.length > 0 && messages[messages.length - 1]?.role === "assistant" && (
                <p className="text-xs text-muted-foreground">Working…</p>
              )}
              <div ref={scrollRef} />
            </div>

            {/* Error / fallback states */}
            {unconfigured && (
              <Card className="border-destructive/40 bg-destructive/5">
                <CardContent className="space-y-2 py-4">
                  <p className="text-sm font-medium text-destructive-foreground">
                    No AI provider is configured yet.
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Add <code className="rounded bg-white/[0.06] px-1 py-0.5 text-xs">OPENAI_API_KEY</code>{" "}
                    (or <code className="rounded bg-white/[0.06] px-1 py-0.5 text-xs">ANTHROPIC_API_KEY</code>)
                    to your <code className="rounded bg-white/[0.06] px-1 py-0.5 text-xs">.env</code> file to
                    unlock the AI interview. You can also use the regular onboarding form.
                  </p>
                  <Link
                    href="/onboarding"
                    className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                  >
                    Back to the form
                  </Link>
                </CardContent>
              </Card>
            )}
            {error && !unconfigured && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5">
                <p className="text-xs text-destructive-foreground">{error}</p>
                {started && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void send(
                        "answer",
                        messages.filter((m) => m.role === "user").at(-1)?.content ?? "",
                        messages,
                      )
                    }
                  >
                    Retry
                  </Button>
                )}
              </div>
            )}

            {/* Input */}
            {!unconfigured && (
              <form onSubmit={handleSubmit} className="flex items-center gap-2">
                <Input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Type your answer…"
                  maxLength={4000}
                  disabled={loading}
                  autoComplete="off"
                />
                <Button type="submit" disabled={loading || !input.trim()}>
                  Send
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        {/* ─── Live completeness panel ─────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle>Business Brain</CardTitle>
            <CardDescription>Live completeness as you answer</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <div className="mb-1.5 flex items-baseline justify-between">
                <span className="text-sm font-medium">Completeness</span>
                <span className="text-sm font-semibold tabular-nums text-emerald-400">
                  {completeness.score}%
                </span>
              </div>
              <div
                className="flex gap-1"
                role="progressbar"
                aria-valuenow={completeness.score}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`Business brain completeness ${completeness.score} percent`}
              >
                {Array.from({ length: COMPLETENESS_BLOCKS }).map((_, index) => (
                  <span
                    key={index}
                    className={`h-2 flex-1 rounded-sm ${
                      index < filledBlocks ? "bg-emerald-500" : "bg-white/[0.06]"
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2 border-t border-border pt-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Still missing
              </h3>
              {completeness.missingItems.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Everything collected — nice work!
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {completeness.missingItems.map((item) => (
                    <li key={item} className="flex items-center gap-2 text-sm text-muted-foreground">
                      <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-white/[0.16]" />
                      {item}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-2 border-t border-border pt-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Topics covered
              </h3>
              {askedTopics.length === 0 ? (
                <p className="text-sm text-muted-foreground">None yet.</p>
              ) : (
                <ul className="space-y-1.5">
                  {askedTopics.map((topic) => (
                    <li key={topic} className="flex items-center gap-2 text-sm text-muted-foreground">
                      <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500/70" />
                      {topic}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {(unknownTopics.length > 0 || researchableTopics.length > 0) && (
              <div className="space-y-2 border-t border-border pt-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Flagged for research
                </h3>
                {researchableTopics.length > 0 && (
                  <p className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                    {researchableTopics.map((topic) => (
                      <span key={topic} className="rounded-full border border-border px-2 py-0.5">
                        {topic}
                      </span>
                    ))}
                  </p>
                )}
                {unknownTopics.length > 0 && (
                  <p className="text-xs text-foreground0">
                    Owner didn&apos;t know: {unknownTopics.join(", ")}.
                  </p>
                )}
              </div>
            )}

            {finished && (
              <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                <p className="text-sm font-medium text-foreground">
                  Your Business Brain is saved
                </p>
                <p className="text-xs text-muted-foreground">
                  Everything you answered is now stored on this workspace, so the rest of
                  the app can work from it. Keep answering if you want to add more detail.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Link
                    href="/content"
                    className={cn(buttonVariants({ size: "sm" }))}
                  >
                    Go to dashboard
                  </Link>
                  <Link
                    href="/business-brain/products"
                    className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                  >
                    Add a product
                  </Link>
                </div>
              </div>
            )}

            <div className="border-t border-border pt-3">
              <Link
                href={finished ? "/business-brain/profile" : "/onboarding"}
                className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-full")}
              >
                {finished ? "Edit your business profile" : "Add details manually instead"}
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}