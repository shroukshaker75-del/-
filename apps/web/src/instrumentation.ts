/** Node-only boot checks. Environment loading belongs to next.config.ts. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { validateServerEnvironment } = await import("@ai-marketing-os/domain/server");
    const { bootOAuthOrigin } = await import("./server/auth/oauth-boot");
    validateServerEnvironment();
    bootOAuthOrigin();
  }
}
