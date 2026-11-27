/** Account shape returned by GET /api/account (shared by server + client). */

export interface AccountUser {
  id: string;
  name?: string | null;
  email?: string | null;
  image?: string | null;
  /** Account-wide role. Drives the admin link; absent for older callers. */
  role?: string;
}

export interface AccountOrg {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  businessName: string | null;
  brainId: string | null;
  onboardingComplete: boolean;
  role?: string | null;
  current: boolean;
}

export interface AccountState {
  user: AccountUser | null;
  /** True when no authenticated session — dev mode shows every workspace. */
  devMode: boolean;
  organizations: AccountOrg[];
  current: AccountOrg | null;
}