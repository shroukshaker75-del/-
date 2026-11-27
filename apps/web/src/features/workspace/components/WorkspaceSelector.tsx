'use client';
import { useAccounts } from '@/features/workspace/hooks/use-accounts';

export function WorkspaceSelector() {
  const { current, organizations, loading, error, switchOrg } = useAccounts();
  if (loading) return <span>Loading workspace…</span>;
  if (error) return <span role="alert">{error}</span>;
  return <label>Workspace <select value={current?.id ?? ''} onChange={event => void switchOrg(event.target.value)}>
    {organizations.map(org => <option key={org.id} value={org.id}>{org.businessName || org.name}</option>)}
  </select></label>;
}
