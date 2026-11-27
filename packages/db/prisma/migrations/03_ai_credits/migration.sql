-- AI credit wallet + ledger (credits migration).
-- Plan limits (workspaces/brands/social/seats) and AI consumption are now
-- separate: the subscription caps what a workspace may HAVE, the wallet caps
-- how much AI it may BURN. Applied via `prisma db push` in dev; kept here so
-- fresh databases created with `migrate deploy` get the same tables.
CREATE TABLE IF NOT EXISTS "AiCreditWallet" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL UNIQUE,
  "balance" INTEGER NOT NULL DEFAULT 0,
  "monthlyAllocation" INTEGER NOT NULL DEFAULT 0,
  "rolloverCredits" INTEGER NOT NULL DEFAULT 0,
  "periodStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "AiCreditWallet_organizationId_idx" ON "AiCreditWallet"("organizationId");

CREATE TABLE IF NOT EXISTS "AiCreditLedger" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "amount" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "feature" TEXT,
  "step" TEXT,
  "referenceId" TEXT,
  "providerRef" TEXT UNIQUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "AiCreditLedger_organizationId_createdAt_idx" ON "AiCreditLedger"("organizationId", "createdAt");
CREATE INDEX IF NOT EXISTS "AiCreditLedger_referenceId_idx" ON "AiCreditLedger"("referenceId");

-- AiUsage rows now carry the credits charged (0 when refunded/failed).
ALTER TABLE "AiUsage" ADD COLUMN IF NOT EXISTS "credits" INTEGER NOT NULL DEFAULT 0;
