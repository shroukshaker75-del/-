# Database and migration safety

Prisma/PostgreSQL remain unchanged technologies. There are 100 models; exact model locations and direct query call sites are indexed in [SOURCE-INVENTORY.json](SOURCE-INVENTORY.json). The current schema preserves all historical models and enum values, including Ads, CRM, billing and unsupported social platforms. Absence of a management UI is not permission to delete historical data or supporting evidence.

Safe source corrections made:

- AudienceSegment.businessBrain has a required FK. Its incompatible onDelete:SetNull is now Restrict; deletion of the referenced brain is refused while this required relationship exists.
- The explicit Organization.slug index duplicated its unique index and was removed from the schema. No user database index was dropped.
- Shared publishing authorization and refunds use existing tables, so no approval or wallet column was added.

Prisma validation passes without the former referential-action warning. A fresh schema was created only in a new owned disposable local PostgreSQL 17 cluster at 127.0.0.1:55439. Both the integration fixture database and a separate fresh-install database were created during this task. No pre-existing or production database was used.

## Fresh empty database

The canonical fresh-install SQL is `packages/db/prisma/baseline/schema.sql`, generated from the corrected Prisma schema. All original migration files are preserved byte-for-byte. `pnpm db:init` refuses a nonempty public schema and restricts destinations to loopback port 25432/database ai_marketing (Compose) or the designated disposable fresh-install database on port 55439. It additionally requires CONFIRM_EMPTY_LOCAL_DATABASE=yes. It never drops a table, resets a schema or resolves historical migrations automatically.

The SQL was executed on the designated empty local database; Prisma migrate diff from that database to schema.prisma reported **No difference detected**. Running the bootstrap a second time must fail the nonempty check. This bootstrap creates the current schema, not a repaired historical migration ledger. Do not subsequently treat migrate deploy as safe on that database without the coordinated baseline process below.

## Existing databases: blocked pending reconciliation

Historical migration order is inconsistent: an earlier migration modifies PlanTier before its creation in the later initial migration; GROWTH is also included in initial enum creation and a separate ADD VALUE. Some schema objects are absent from the available migration history. Reordering or editing applied migrations would invalidate checksums and is unsafe. No historical file was rewritten, no schema reset was executed and no existing migration was marked applied.

The database owner must:

1. Obtain explicit authorization for a nonproduction clone and immutable backup; record actual _prisma_migrations rows, enum contents and schema drift. Do not infer deployed state from source history.
2. Compare clone state with current schema and the generated baseline. List data-preserving forward corrections, including the FK and redundant index; inspect row counts and orphan/mismatched tenant references first.
3. Choose one documented baseline/reconciliation strategy with the team. Prepare forward-only SQL and exact ledger-resolution commands for that measured state. Do not blindly apply a newly generated empty baseline on existing tables.
4. Rehearse on the clone, prove data counts/relations and token decryption, run application regressions, then separately approve execution on the intended database. Record rollback/restore procedures before any destructive correction.

## Tenant consistency, cascades and cleanup backlog

OrganizationId and BusinessBrainId are repeated on many rows. Individual FKs do not prove all related rows belong to the same tenant. The corrected media, approval, publishing and schedule subject paths check ownership in application code. A comprehensive composite-FK rollout requires orphan analysis and migration coordination; it is not claimed complete. Test at least two organizations for each new query/mutation.

Broad Organization/BusinessBrain cascades remain for compatibility. Inventory dependent row counts and audit/data retention before deleting an organization. No extra cascade was introduced. Shared polymorphic ApprovalRequest.entityId cannot be protected by a simple model FK, so supported submissions validate owned entities and signed publishing claims recheck them at execution.

Keep SocialAccount token encryption and versioned historical plaintext-read compatibility. Do not rotate TOKEN_ENCRYPTION_KEY without a reviewed re-encryption procedure. Keep wallet/ledger and Plan/Subscription entitlement reads even though commercial checkout was removed. Keep Ads/CRM evidence, Revenue, ConversionEvent, FunnelFact and related learning dependencies until feature owners prove they are unused in reports and strategy. No table, column or enum deletion is proposed for automatic execution.
