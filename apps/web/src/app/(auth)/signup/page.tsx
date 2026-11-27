import { Suspense } from "react";
import { getEnabledOAuthProviders } from "@/lib/auth";
import SignupForm from "./signup-form";

export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupForm oauthProviders={getEnabledOAuthProviders()} />
    </Suspense>
  );
}
