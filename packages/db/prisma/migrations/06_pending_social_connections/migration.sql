-- CreateTable
CREATE TABLE "PendingSocialConnection" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "businessBrainId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdBy" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingSocialConnection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PendingSocialConnection_organizationId_idx" ON "PendingSocialConnection"("organizationId");

-- CreateIndex
CREATE INDEX "PendingSocialConnection_expiresAt_idx" ON "PendingSocialConnection"("expiresAt");

-- AddForeignKey
ALTER TABLE "PendingSocialConnection" ADD CONSTRAINT "PendingSocialConnection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PendingSocialConnection" ADD CONSTRAINT "PendingSocialConnection_businessBrainId_fkey" FOREIGN KEY ("businessBrainId") REFERENCES "BusinessBrain"("id") ON DELETE CASCADE ON UPDATE CASCADE;
