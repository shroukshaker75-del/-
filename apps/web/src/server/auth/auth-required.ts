/** Tenant data always requires authentication, including local development. */
export function computeAuthRequired(_env: Record<string,string | undefined> = process.env): boolean { return true; }
