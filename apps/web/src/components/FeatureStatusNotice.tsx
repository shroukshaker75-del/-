'use client';
import { usePathname } from 'next/navigation';

/** Explicit gaps, not substitute data or successful placeholder APIs. */
export function FeatureStatusNotice() {
  const path = usePathname();
  const message = path.startsWith('/business-brain/') && !path.startsWith('/business-brain/products') && !path.startsWith('/business-brain/services') && !path.startsWith('/business-brain/completeness')
    ? 'Some business-profile editing APIs are incomplete. The business interview can save profile context; these forms may not save yet.'
    : path.startsWith('/agents') ? 'Agent usage reporting and social-account connection interfaces remain incomplete. Generated content requires human approval before publication.'
    : path.startsWith('/automations') ? 'Some workflow capabilities and connection interfaces remain incomplete. Autopilot creates drafts for human review; it does not approve or publish them.'
    : path === '/content' ? 'Social-account connection, campaign and persona interfaces remain incomplete. Review the final content and destinations before approving scheduling.'
    : path.startsWith('/strategy') ? 'Strategy generation is available with configured AI. Persona editing and public sharing interfaces remain incomplete.'
    : path.startsWith('/media/video') ? 'Rendering requires local media tools and configured providers. Account connection remains incomplete; publication requires explicit human approval.'
    : path.startsWith('/approvals') ? 'Approval actions are available; the activity-feed API remains incomplete.' : null;
  return message ? <aside role="status" className="mx-6 mt-4 rounded border border-border p-3 text-sm text-muted-foreground">{message}</aside> : null;
}
