import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  BrainSnapshotSchema,
  buildCompletenessInput,
  calculateBusinessBrainCompleteness,
  InterviewEngine,
  InterviewExtractionError,
  InterviewFactsSchema,
  InterviewMessageSchema,
  toBrainSnapshot,
} from "@ai-marketing-os/domain";
import type { BrainSnapshot } from "@ai-marketing-os/domain";
import { getLLMGateway, hasLLMProviderConfigured } from "@ai-marketing-os/ai";
import type { LLMGateway } from "@ai-marketing-os/ai";
import type { InterviewFacts } from "@ai-marketing-os/domain";
import { prisma } from "@ai-marketing-os/db";
import { resolveOrgContext, orgErrorResponse, OrgAccessError } from "@/server/tenancy/org";
import {
  ensureBrainForInterview,
  persistInterviewFacts,
} from "@/features/onboarding/server/persist";
import { getMeteredGateway, isProviderBusyError, toSpendCapResponse } from "@/server/ai/ai-gateway";
import { gatewayToInterviewLLM } from "@/features/onboarding/server/llm";

// â”€â”€â”€ Request contract â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// The chat client is the source of truth for conversation history; the server
// is stateless apart from optional DB persistence in org mode. `start` returns
// a fresh question, `answer` processes the owner's latest reply.

const InterviewRequestSchema = z.object({
  action: z.enum(["start", "answer", "skip"]),
  answer: z.string().min(1).max(4000).optional(),
  messages: z.array(InterviewMessageSchema).max(200).default([]),
  facts: InterviewFactsSchema.optional(),
  brainSnapshot: BrainSnapshotSchema.optional(),
  askedTopics: z.array(z.string().max(200)).default([]),
  unknownTopics: z.array(z.string().max(200)).default([]),
  researchableTopics: z.array(z.string().max(200)).default([]),
  // Quick mode: ask this many missing topics per turn (fewer LLM calls for a
  // complete interview). Clamped to 1–5; defaults to 1 (one at a time).
  topicsPerTurn: z.number().int().min(1).max(5).optional(),
});

/**
 * Which workspace this interview belongs to.
 *
 * `organizationId: null` is demo mode (no workspace selected) and is the only
 * case that is not an error. The interview used to resolve the org through
 * `resolveOrganizationId`, which collapses *every* failure to `null` — so a
 * forbidden or unknown workspace silently degraded to demo mode and the user was
 * told their answers were saved when nothing had been written. A real denial
 * must stay a denial.
 */
type InterviewOrg =
  | { ok: true; organizationId: string | null }
  | { ok: false; response: Response };

async function resolveInterviewOrg(req: NextRequest): Promise<InterviewOrg> {
  try {
    return { ok: true, organizationId: (await resolveOrgContext(req)).organizationId };
  } catch (error) {
    if (!(error instanceof OrgAccessError)) throw error;
    if (error.code === "ORG_REQUIRED") return { ok: true, organizationId: null };
    return { ok: false, response: orgErrorResponse(error) };
  }
}

export async function POST(req: NextRequest) {
  let raw: unknown;
  try {
    raw = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = InterviewRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const {
    action,
    answer,
    messages,
    facts,
    brainSnapshot,
    askedTopics,
    unknownTopics,
    researchableTopics,
    topicsPerTurn,
  } = parsed.data;

  if (action === "answer" && !answer?.trim()) {
    return NextResponse.json(
      { error: "Missing 'answer' for action 'answer'" },
      { status: 400 },
    );
  }

  // 1. Resolve the tenant + server-side Business Brain (org mode).
  const target = await resolveInterviewOrg(req);
  if (!target.ok) return target.response;
  const organizationId = target.organizationId;
  let orgBrain: Awaited<ReturnType<typeof loadBrain>> | null = null;
  if (organizationId) {
    orgBrain = await loadBrain(organizationId);
  }

  // Client-supplied snapshot wins only when there is no DB brain (demo mode).
  const snapshot: BrainSnapshot | null = orgBrain?.snapshot ?? brainSnapshot ?? null;

  // A fresh load with no client facts falls back to the persisted interview
  // facts blob so a returning user's collected facts survive a reload.
  const hasClientFacts = facts && Object.keys(facts).length > 0;
  const resolvedFacts: InterviewFacts | undefined = hasClientFacts
    ? facts
    : (orgBrain?.record.interviewFacts as unknown as InterviewFacts | null | undefined) ??
      undefined;

  // 2. `skip` is persistence-only: it must work even when no LLM provider is
  // configured, so users can always leave the interview and finish later.
  // The reminder surfaces in /alerts + the overview banner until they resume.
  if (action === "skip") {
    const skipFacts = resolvedFacts ?? {};
    if (organizationId && orgBrain) {
      // Only ever update a brain that already exists. Skipping collects nothing,
      // so there is nothing to create a workspace's brain from — and marking it
      // complete would be a lie.
      await persistInterviewFacts({
        organizationId,
        brainId: orgBrain.record.id,
        facts: skipFacts,
        existingContactInfo: orgBrain.record.contactInfo,
        finished: false,
      });
      await prisma.businessBrain.update({
        where: { organizationId },
        data: { interviewSkippedAt: new Date() },
      });
    }
    return NextResponse.json({
      reply:
        "No problem! Your progress has been saved. Come back to the interview anytime — the AI strategist will continue where you left off.",
      topic: null,
      updatedFacts: skipFacts,
      askedTopics,
      unknownTopics,
      researchableTopics,
      completeness: calculateBusinessBrainCompleteness(
        buildCompletenessInput(snapshot, skipFacts),
      ),
      skipped: true,
    });
  }

  // 3. Graceful fallback when no LLM provider is configured.
  if (!hasLLMProviderConfigured()) {
    return NextResponse.json(
      {
        error:
          "No LLM provider is configured. Add OPENAI_API_KEY or ANTHROPIC_API_KEY to your environment to run the AI interview.",
        code: "LLM_NOT_CONFIGURED",
      },
      { status: 503 },
    );
  }

  let gateway: LLMGateway;
  try {
    // Metered gateway: every interview call is recorded in AiUsage. The merged
    // parse+reply call is a structured extraction task → lite tier; the
    // occasional next-question call stays on the full tier.
    gateway = organizationId
      ? getMeteredGateway({
          organizationId,
          feature: "interview",
          step: "chat",
          lite: true,
        })
      : getLLMGateway();
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "LLM gateway unavailable",
        code: "LLM_NOT_CONFIGURED",
      },
      { status: 503 },
    );
  }

  // 4. Run the interview engine (stateless; state round-trips via request body).
  const engine = new InterviewEngine({
    llm: gatewayToInterviewLLM(gateway),
    brain: snapshot,
    facts: resolvedFacts,
    askedTopics,
    unknownTopics,
    researchableTopics,
    topicsPerTurn,
  });

  try {
    let reply: string;
    let topic: string | null = null;

    if (action === "start") {
      const next = await engine.nextQuestion({ messages });
      reply = next.question;
      topic = next.topic;
    } else {
      const processed = await engine.processAnswer(answer as string, { messages });
      reply = processed.reply;
      topic = processed.topic;
    }

    // 5. Persist newly collected facts.
    //
    // The brain is created here if the interview is what is setting the
    // workspace up. It used to be gated on `if (organizationId && orgBrain)`,
    // which made the interview a dead end for a brainless workspace: the user
    // answered every question and the answers went nowhere, so the dashboard
    // answered BRAIN_MISSING and the "Complete your onboarding" nag returned —
    // the same loop as the form, through the other door.
    //
    // Resuming clears the skipped flag so the "resume interview" reminder
    // in /alerts + the overview banner goes away on its own.
    let onboardingCompleted = false;
    let interviewFinished = false;
    if (organizationId) {
      const brainId = await ensureBrainForInterview(organizationId, engine.getFacts());
      if (brainId) {
        // The engine reports "wrap-up" once every topic it wanted to cover has
        // been, which is the point the user is done setting the workspace up.
        // Only then is the workspace's onboarding actually complete.
        const finished = topic === "wrap-up";
        const previous = orgBrain?.record;
        await persistInterviewFacts({
          organizationId,
          brainId,
          facts: engine.getFacts(),
          existingContactInfo: previous?.contactInfo,
          finished,
        });
        if (!previous?.interviewSkippedAt) {
          await prisma.businessBrain.update({
            where: { organizationId },
            data: { interviewSkippedAt: null },
          });
        }
        // Two different questions, deliberately kept apart:
        //   onboardingCompleted — is this workspace set up? Sticky, already true
        //     for anyone who finished the form, and it must stay true.
        //   interviewFinished — did *this* turn wrap up? The client uses this
        //     one to decide whether to show the finish screen. Keying that off
        //     the sticky flag made a returning user's interview end instantly,
        //     before they had answered anything.
        onboardingCompleted = finished || Boolean(previous?.onboardingCompletedAt);
        interviewFinished = finished;
      }
    }

    return NextResponse.json({
      reply,
      topic,
      updatedFacts: engine.getFacts(),
      askedTopics: engine.getAskedTopics(),
      unknownTopics: engine.getUnknownTopics(),
      researchableTopics: engine.getResearchableTopics(),
      completeness: engine.progress(),
      brainSnapshot: snapshot,
      onboardingCompleted,
      interviewFinished,
    });
  } catch (error) {
    console.error("Interview API error:", error);
    if (error instanceof InterviewExtractionError) {
      // This page renders `data.error` verbatim, so keep the human-readable
      // message in `error` and only swap the text on transient busy states.
      // Policy refusal, not a provider fault — 429 with no retry flag.
      const spend = toSpendCapResponse(error);
      if (spend) return spend;
      if (isProviderBusyError(error)) {
        return NextResponse.json(
          {
            error:
              "The AI service is busy right now — please wait a moment and retry.",
            code: "LLM_EXTRACTION_FAILED",
            retryable: true,
          },
          { status: 503 },
        );
      }
      return NextResponse.json(
        // Friendly on the wire: the raw parser dump (unions, paths, Zod
        // internals) stays in the server log above, never in the chat. The
        // page renders `error` verbatim next to a Retry button.
        {
          error: "I couldn't quite understand that answer — could you say it in different words?",
          code: "LLM_EXTRACTION_FAILED",
        },
        { status: 502 },
      );
    }
    return NextResponse.json(
      { error: "An error occurred while running the interview" },
      { status: 500 },
    );
  }
}

/**
 * Loads a Business Brain with its relation ids so the deterministic completeness
 * score reflects everything the user already entered (onboarding form etc.).
 */
async function loadBrain(organizationId: string) {
  const brain = await prisma.businessBrain.findFirst({
    where: { organizationId },
    include: {
      products: { select: { id: true } },
      services: { select: { id: true } },
      audiences: true,
      brands: true,
      competitors: { select: { id: true } },
      marketingHistory: { select: { id: true } },
    },
  });
  return brain ? { record: brain, snapshot: toBrainSnapshot(brain) } : null;
}