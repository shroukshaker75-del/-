import { readJson } from "@/server/http/body";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@ai-marketing-os/db";
import { CalendarEntrySchema } from "@ai-marketing-os/domain";
import { resolveOrganizationId } from "@/server/tenancy/org";

// PATCH /api/content-calendar/:id — edit a DRAFT calendar's entries.
// Body: { entries: CalendarEntry[] }
// Loose validation on purpose: full-month share checks apply at generation
// time, but manual edits (move a post, rewrite a hook, delete a day, add a
// campaign push) must not be blocked by them. We only enforce:
//  - entries is an array (empty allowed — user may clear a month)
//  - each entry matches CalendarEntrySchema (date/platform/pillar/format/hook/why)
//  - each date belongs to the calendar's month
// Only DRAFT calendars are editable — APPROVED is the audited plan future
// generation reads. Generate a new month (new DRAFT) to change an approved plan.
const PatchSchema = z.object({
  entries: z.array(CalendarEntrySchema).max(62),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await readJson(req);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = PatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const calendar = await prisma.contentCalendar.findFirst({
    where: { id, organizationId },
    select: { id: true, month: true, status: true },
  });
  if (!calendar) {
    return NextResponse.json({ error: "Calendar not found" }, { status: 404 });
  }
  if (calendar.status !== "DRAFT") {
    return NextResponse.json(
      {
        error: "NOT_EDITABLE",
        message: `Only a DRAFT calendar can be edited (this one is ${calendar.status}). Generate the month again to get a fresh editable draft.`,
      },
      { status: 409 },
    );
  }

  const prefix = `${calendar.month}-`;
  const outOfMonth = parsed.data.entries.filter((e) => !e.date.startsWith(prefix));
  if (outOfMonth.length > 0) {
    return NextResponse.json(
      {
        error: "Validation failed",
        message: `These dates are not in ${calendar.month}: ${outOfMonth.map((e) => e.date).join(", ")}`,
      },
      { status: 400 },
    );
  }

  const updated = await prisma.contentCalendar.update({
    where: { id: calendar.id },
    data: { entries: parsed.data.entries as unknown as object },
    select: { id: true, month: true, status: true, entries: true, updatedAt: true },
  });
  return NextResponse.json({ calendar: updated }, { status: 200 });
}

// DELETE /api/content-calendar/:id — remove a calendar.
// DRAFT + SUPERSEDED can be deleted outright. APPROVED is protected: it is the
// plan other features read, so deleting it would silently unmoor generation.
// Approve a replacement first (the old one becomes SUPERSEDED, then deletable).
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const organizationId = await resolveOrganizationId(req);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Organization required (x-organization-id header or organizationId in body)" },
      { status: 403 },
    );
  }

  const calendar = await prisma.contentCalendar.findFirst({
    where: { id, organizationId },
    select: { id: true, status: true },
  });
  if (!calendar) {
    return NextResponse.json({ error: "Calendar not found" }, { status: 404 });
  }
  if (calendar.status === "APPROVED") {
    return NextResponse.json(
      {
        error: "NOT_DELETABLE",
        message: "This calendar is APPROVED and other features read it. Approve a replacement for the month first, then delete this one once it is SUPERSEDED.",
      },
      { status: 409 },
    );
  }

  await prisma.contentCalendar.delete({ where: { id: calendar.id } });
  return NextResponse.json({ deleted: calendar.id }, { status: 200 });
}
