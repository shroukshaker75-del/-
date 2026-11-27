import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/server/auth/session';
import { resolveAccountState } from '@/server/tenancy/account-server';

export async function GET(request: NextRequest) {
  if (!await getCurrentUser()) return NextResponse.json({ error: 'AUTH_REQUIRED' }, { status: 401 });
  return NextResponse.json(await resolveAccountState(request.cookies.get('amos-active-org')?.value ?? null));
}
