import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/server/auth/session';
import { prisma } from '@ai-marketing-os/db';
import { readJson } from '@/server/http/body';

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'AUTH_REQUIRED' }, { status: 401 });
  const result = z.object({ organizationId: z.string().min(1).max(128) }).safeParse(await readJson(request).catch(() => null));
  if (!result.success) return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400 });
  const { organizationId } = result.data;
  if (!await prisma.userOrganization.findUnique({ where: { userId_organizationId: { userId: user.id, organizationId } } })) return NextResponse.json({ error: 'ORG_FORBIDDEN' }, { status: 403 });
  const response = NextResponse.json({ ok: true, organizationId });
  response.cookies.set('amos-active-org', organizationId, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  return response;
}
