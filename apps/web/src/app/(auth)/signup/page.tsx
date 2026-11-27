import { Suspense } from "react";
import { getEnabledOAuthProviders } from "@/server/auth/auth";
import SignupForm from "../../../features/auth/components/signup-form";

export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupForm oauthProviders={getEnabledOAuthProviders()} />
    </Suspense>
  );
}
