# Known issues and verification limits

Status measured on 2026-11-27. Confirmed source defects are distinguished from environment blockers and unverified behavior.

| Priority | Classification | Issue / next action |
|---|---|---|
| P0 | BLOCKED environment | Windows standalone packaging fails symlink EPERM after compilation/types/page generation. Reproduce frozen build in suitable isolated Linux CI/container; do not remove standalone output or change global Windows security. |
| P0 | BLOCKED existing database upgrade | Historical migration ordering, duplicate GROWTH and missing objects require measured clone reconciliation. Fresh empty SQL works; existing database migrate deploy is not certified. |
| P1 | UNVERIFIED integration | No live Redis/Docker here. Login fail-closed rate limits and real worker/scheduler startup need a project-local Redis verification run. |
| P1 | CONFIRMED product gaps | Missing social OAuth/account management, publishing history/scheduler, analytics, competitors/trends and some profile/activity/capability APIs. See nine ownership records; do not fake successful responses. |
| P1 | CONFIRMED policy impact | Previously scheduled rows with only APPROVED status cannot publish until a human records exact destination review. Remote mutable/unmanaged media is refused for proof creation. |
| P1 | UNVERIFIED deployment | Authenticated private media URLs may be inaccessible to Instagram/provider-side retrieval. Agree a secure reviewed delivery transport before live certification. |
| P1 | UNVERIFIED authorization breadth | Corrected critical paths have regression coverage; full authenticated two-tenant role matrix and composite database consistency still need coverage. |
| P1 | CONFIRMED hardening debt | Some legacy routes return raw error text; non-AUTH rate presets retain fail-open behavior; CSP remains report-only. Normalize without hiding actionable validation errors. |
| P1 | UNVERIFIED tooling | FFmpeg/ffprobe/yt-dlp, browser render binaries, Remotion bundle and media-volume deployment have not completed an end-to-end fixture render here. |
| P1 | UNVERIFIED external services | AI, login OAuth, publishing OAuth, email, stock media and all real social publication were not called. No live account or production DB was accessed. |
| P2 | CONFIRMED incomplete refactor | Some large handlers/page views remain; feature moves and cohesive extracts improve ownership but are not a claim of full service decomposition. |
| P2 | CONFIRMED compatibility debt | Retired social adapters/domain schemas and historical commercial/CRM models remain to protect data/tests/evidence; prove consumers before further deletion. |
| P2 | CONFIRMED existing peer warning | NextAuth resolved 4.24.15 expects nodemailer ^7 while existing resolved nodemailer is 10.6.1. Dependency versions were preserved; validate real email/OAuth separately. |
| P2 | UNVERIFIED AI ceiling | Refund atomicity and exact reservation association are corrected; remaining direct worker/provider metering is not certified as a hard global spend cap. |

Literal navigation checks do not prove dynamically constructed hrefs or fetch URLs exist. Feature notices and disabled destinations expose known missing work; remaining client/API integration should be completed by feature owners. Retained workflow publish steps may now fail safely pending an explicit human-review pause design.

No tests were deleted to achieve a pass. The 599 original assertions remain; the measured total is now 621, with eight additional local HTTP smoke checks. Integration tests skip unless their exact disposable test database guard is satisfied. Test success does not certify live providers or deployment readiness.
