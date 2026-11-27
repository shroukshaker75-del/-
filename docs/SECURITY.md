# Security policies and verification

Authentication is mandatory. AUTH_REQUIRED=false and anonymous organization-listing switches do not disable it. NextAuth session identity is authoritative; organization IDs supplied by browser headers/body/cookie only select among memberships. Workspace switching validates membership and uses an HttpOnly SameSite cookie. Existing JWT/session revocation and token encryption are retained.

Browser and worker principals are separate. Worker credentials use constant-time comparison, require configured secrets of at least 32 characters and grant only allowlisted generation/trigger paths. Worker organization and brain references are checked. Privileged approval, scheduling and dispatch paths require a human session; missing machine configuration never grants access.

Resolved defects and authoritative implementations:

| Defect | Correction / source |
|---|---|
| Anonymous/global media ID fallback | Tenant-scoped handlers under apps/web/src/app/api/media/file and media/video/edit/preview; no substring-based global fallback |
| Cross-tenant approval pointers | features/approvals/server/service.ts validates entity ownership and scopes updates by organization |
| Spoofed reviewer/comment author | Human identity from session; assignment requires elevated membership; comments restricted to author or privileged member |
| Approval deletion erasing rejection | Approval DELETE preserves an auditable REJECTED record |
| Optional worker secret | domain/server/worker-auth.ts and tenancy/org.ts fail closed |
| Reset throttle deletion/race | server/auth/password-reset.ts retains request history, caps attempts and atomically locks/consumes codes and revokes sessions |
| Webhook SSRF/rebinding | domain/server/public-fetch.ts checks all DNS answers, pins socket, checks each redirect, rejects private destinations and cross-origin credential forwarding |
| Unbounded bodies/requests | server/http/body.ts bounds JSON/multipart streams and read time; publicFetch limits total duration, redirects and response bytes |
| Forwarded-IP spoofing | server/security/rate-limit.ts ignores untrusted proxy headers unless TRUST_PROXY=true |
| Authentication fail-open limits | AUTH bucket fails closed without working Redis; Credentials authorize is included |
| Chunked JWT CSRF gap | Middleware recognizes base and numbered session-cookie chunks |
| Public host/secret diagnostics | infra/health returns booleans only |
| Self-approved publication | db/publishing-approval.ts enforces signed human snapshots at final worker adapter boundary |
| Repeated refunds / wrong AI usage | Shared transactional refund and exact reservation association replace duplicate/inferred logic |

Human publication is a separate authorization from content status. The claim binds organization, human reviewer, target, exact content/caption/hashtags/CTA, destination identity and managed media bytes. Editing material inputs, rejection or reviewer removal invalidates it. Private per-call media copies prevent changed local files being read by the adapter after authorization. Existing queued APPROVED rows without a valid recorded human claim must be reviewed again. Machine actors and workflow flags cannot create that claim through supported routes. Keys are server-only.

Regressions: domain/src/server/security.test.ts; db/src/publishing-approval.test.ts (fake adapter and disposable DB); web/src/server/security/regressions.test.ts (cross-tenant pointer and reset concurrency); anonymous.test.ts in that directory; web/src/server/http/body.test.ts. The local HTTP smoke additionally checks real Next middleware and handlers. No real external publication was performed.

Remaining hardening: comprehensive authenticated two-tenant browser/API matrix; database composite tenant constraints; complete role policy for all historical mutation routes; sanitization of raw error messages in legacy handlers; stricter enforced CSP after browser coverage; provider/media/OAuth flows; Redis failure/recovery integration. Some non-AUTH rate presets retain historical fail-open behavior. Do not interpret the targeted fixes or static checks as a blanket security certification.

TRUST_PROXY=true is safe only behind a controlled proxy that strips and replaces client forwarding headers and prevents direct access. Otherwise leave it unset; clients share the unknown-IP bucket. Public web extraction now refuses private-network sites, large responses and cross-origin redirects; this deliberate restriction can reject formerly accepted sites. Uploaded/private media requires authenticated access and may need a separately reviewed provider delivery mechanism.

Secrets belong in ignored .env or deployment secret storage. Never log tokens, passwords, approval signing keys or full connection URLs. Preserve encryption keys and original license/media attribution. Default verification must use fixtures, fake adapters and disposable local infrastructure.
