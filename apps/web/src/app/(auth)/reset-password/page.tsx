import { Suspense } from "react";
import ResetForm from "../../../features/auth/components/reset-form";

/** Enter the emailed 6-digit code + a new password. */
export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetForm />
    </Suspense>
  );
}
