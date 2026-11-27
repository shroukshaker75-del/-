import { Suspense } from "react";
import { getEnabledOAuthProviders } from "@/server/auth/auth";
import LoginForm from "../../../features/auth/components/login-form";

/**
 * Server component: decides which OAuth providers to offer, then renders the form.
 *
 * The provider check has to happen here rather than in the client form because
 * `authOptions` is server-only (it reaches the Prisma adapter). Rendering the
 * buttons based on a server-side list is also the only way to guarantee a
 * provider button never appears when that provider cannot actually work.
 */
export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm oauthProviders={getEnabledOAuthProviders()} />
    </Suspense>
  );
}
