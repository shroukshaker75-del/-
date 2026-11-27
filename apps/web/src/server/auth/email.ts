/**
 * Outbound email for auth flows (password-reset codes).
 *
 * Provider order:
 *   1. Resend HTTP API when RESEND_API_KEY is set (no extra dependency).
 *   2. SMTP via nodemailer when SMTP_HOST is set.
 *   3. Dev fallback: log the code to the server console and report
 *      `delivered: false`. The forgot-password route additionally returns the
 *      code as `devCode` outside production so the flow is testable without
 *      an email provider. Production never includes the code in a response.
 */

export interface ResetEmail {
  to: string;
  code: string;
  expiresMinutes: number;
}

export interface SendResult {
  delivered: boolean;
  /** Which path handled it: resend | smtp | console. */
  via: "resend" | "smtp" | "console";
  error?: string;
}

function resetHtml(to: string, code: string, expiresMinutes: number): string {
  return `<div style="font-family:sans-serif;max-width:480px;margin:0 auto">
<h2>Reset your password</h2>
<p>Hi${to ? ` ${to}` : ""} — use this code to reset your AI Marketing OS password:</p>
<p style="font-size:32px;font-weight:bold;letter-spacing:8px;text-align:center;background:#f4f4f5;border-radius:8px;padding:16px">${code}</p>
<p>It expires in ${expiresMinutes} minutes. If you didn't ask for this, ignore this email.</p>
</div>`;
}

export async function sendPasswordResetEmail({
  to,
  code,
  expiresMinutes,
}: ResetEmail): Promise<SendResult> {
  const from =
    process.env.EMAIL_FROM?.trim() || "AI Marketing OS <no-reply@localhost>";
  const _subject = `Your password reset code: ${code}`;

  // 1. Resend
  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to,
          subject: "Your password reset code",
          html: resetHtml(to, code, expiresMinutes),
        }),
      });
      if (res.ok) return { delivered: true, via: "resend" };
      const body = await res.text().catch(() => "");
      console.error("[email] resend failed:", res.status, body.slice(0, 300));
      return { delivered: false, via: "resend", error: `resend:${res.status}` };
    } catch (error) {
      console.error(
        "[email] resend error:",
        error instanceof Error ? error.message : String(error),
      );
      return { delivered: false, via: "resend", error: "resend-error" };
    }
  }

  // 2. SMTP
  const smtpHost = process.env.SMTP_HOST?.trim();
  if (smtpHost) {
    try {
      const { default: nodemailer } = await import("nodemailer");
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: Number(process.env.SMTP_PORT?.trim() || "587"),
        secure: process.env.SMTP_SECURE?.trim().toLowerCase() === "true",
        auth:
          process.env.SMTP_USER?.trim() || process.env.SMTP_PASS?.trim()
            ? {
                user: process.env.SMTP_USER?.trim(),
                pass: process.env.SMTP_PASS?.trim(),
              }
            : undefined,
      });
      await transporter.sendMail({
        from,
        to,
        subject: "Your password reset code",
        text: `Your password reset code is ${code}. It expires in ${expiresMinutes} minutes.`,
        html: resetHtml(to, code, expiresMinutes),
      });
      return { delivered: true, via: "smtp" };
    } catch (error) {
      console.error(
        "[email] smtp error:",
        error instanceof Error ? error.message : String(error),
      );
      return { delivered: false, via: "smtp", error: "smtp-error" };
    }
  }

  // 3. Dev fallback — never silently drop: log loudly so the code is findable.
  console.warn(
    `[email] no provider configured (RESEND_API_KEY / SMTP_HOST) — reset code for ${to}: ${code} (expires in ${expiresMinutes}m)`,
  );
  return { delivered: false, via: "console" };
}
