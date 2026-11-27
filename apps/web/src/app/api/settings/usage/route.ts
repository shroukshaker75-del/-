import { NextRequest, NextResponse } from 'next/server';
import { resolveOrgContext, OrgAccessError, orgErrorResponse } from '@/server/tenancy/org';
import { getPlanContext } from '@/server/ai/billing';
import { getCreditBalance } from '@/server/ai/credits';

/** Read-only entitlement context; no checkout, portal or commercial mutation. */
export async function GET(request: NextRequest) {
  try {
    const { organizationId } = await resolveOrgContext(request);
    const [context, credits] = await Promise.all([getPlanContext(organizationId), getCreditBalance(organizationId)]);
    return NextResponse.json({ tier: context.entitlements.tier, planName: context.entitlements.name, credits });
  } catch (error) {
    if (error instanceof OrgAccessError) return orgErrorResponse(error);
    return NextResponse.json({ error: 'USAGE_UNAVAILABLE' }, { status: 503 });
  }
}
