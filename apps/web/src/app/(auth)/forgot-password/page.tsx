import { Suspense } from "react";
import ForgotForm from "../../../features/auth/components/forgot-form";

/** Request a 6-digit reset code. Client form does the work; this stays thin. */
export default function ForgotPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ForgotForm />
    </Suspense>
  );
}
