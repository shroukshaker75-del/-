-- Add GROWTH to PlanTier (schema drift measured 2026-10-05: the live
-- database predates the GROWTH value that schema.prisma already declares).
-- Plain ADD VALUE is transaction-safe on Postgres (no table rewrite) and
-- cannot be run inside a transaction block issue-free on older servers, so
-- this statement stands alone in its own migration.
ALTER TYPE "PlanTier" ADD VALUE 'GROWTH';
