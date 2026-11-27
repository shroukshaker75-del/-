# Evidence-based legacy cleanup

No historical data models, enum values or migrations were deleted. No unsupported platform token backfill, queue flush or database cleanup was executed. [CHANGE-INVENTORY.json](CHANGE-INVENTORY.json) lists exact file actions; [FILE-MOVES.json](FILE-MOVES.json) distinguishes moved implementations from deletion. Next page paths often remain as wrappers after their implementation moves.

| Removed/replaced scope | Dependency analysis and reason |
|---|---|
| packages/domain/src/ads/index.ts | An unreferenced barrel with no package export subpath and no static/dynamic consumers. Domain root exports supporting Ads analytics directly; those engines and tests remain. No database/queue entrypoint depends on this barrel. |
| apps/web/src/app/(dashboard)/settings/plans/page.tsx | Excluded commercial plans framework page; its moved feature implementation was also removed. Existing UI navigation no longer targets it. Its old billing fetches had no route implementations in this export. No worker, queue, package export or database operation requires the page. Entitlements/usage display survives independently under workspace and settings. |
| Old use-plan client implementation | Replaced by features/workspace/hooks/use-usage.ts; settings consumers were migrated to the real /api/settings/usage contract. Missing billing checkout APIs are no longer a dependency for displaying usage. Existing Plan/Subscription reads and credit policies remain. |
| Ads management exports in former lib/ads-features.ts | Current features/strategy/server/ad-evidence.ts retains collectCampaignEvidence and its AdCampaign/AdCampaignDaily reads. Unused management/analysis wrapper exports had no API, worker, package-export, framework or test consumers. Underlying domain analytics/tests and supporting database models remain; strategy/evidence imports resolve. |
| Commercial operations in former lib/billing.ts | Current server/ai/billing.ts retains getPlanContext and entitlement resolution. Unused checkout/catalog/subscription-management wrappers have no active consumers after plans UI retirement. No payment webhook or commercial API entrypoint existed here. Domain credit and entitlement contracts remain because in-scope generation depends on them. |
| Unused web credit helpers | Removed unused top-up/sync/check/link/grant wrappers after consumer search. Active balance, reservation, refund and exact usage association remain; worker/web refunds share db/credits.ts. Plan allocation and historical wallet/ledger data remain. |
| Duplicate video dispatch handlers | Replaced by features/publishing/server/dispatch.ts, called by both original API paths. Queue names, video/reel identifier contracts and route-specific behavior remain; explicit human review is an intentional security requirement. |

The dependency review used static/dynamic import search, framework path inspection, package manifests/exports, API consumers, database references, worker/queue registrations and retained tests. Source boundary/import checks pass. This supports the limited removals above; it is not proof that every remaining export is used at runtime.

## Deliberately retained

- Ads/CRM evidence collectors, Revenue/ConversionEvent/FunnelFact data, campaign metrics, domain learning/recommendations, and related tests: active strategy/reporting dependencies or historical contracts.
- Plan, Subscription and domain billing/credit policies: usage safeguards and historical compatibility, despite removal of commercial product UI.
- TikTok/X/Snapchat/Threads adapter source, token refresh compatibility and tests: not registered for new publication; historical payloads/data are retained. Login OAuth providers, including Twitter credentials, are a separate capability and remain.
- Missing publishing/analytics/intelligence/workflow interfaces: their useful domain/worker implementations remain mandatory product work.
- Landing/funnel/admin models and supporting metrics: no active builder/admin product was recreated, and no persisted model was dropped without approval.
- Original migration files, attribution, third-party/media credits and user .vscode files.

## Navigation/config cleanup

Removed landing-host rewrites and anonymous tenant fallback; default post-login destinations resolve to existing content UI and recovery routes remain public. Broken static navigation becomes an explicitly unavailable destination or points to an existing relevant control. Feature notices explain missing interfaces. Literal links pass a route check; dynamic navigation and all fetch consumers still need feature-owner integration tests.

The root environment example removes anonymous/master-admin/landing and retired publishing-only settings; it preserves active provider/media/login OAuth settings. Worker/web/Prisma use one root file. No secret file, system environment, Git identity or remote configuration was changed.
