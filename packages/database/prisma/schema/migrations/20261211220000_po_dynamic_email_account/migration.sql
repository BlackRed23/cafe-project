-- CreateEnum
CREATE TYPE "PurchaseOrderEmailProvider" AS ENUM ('GMAIL');

-- CreateEnum
CREATE TYPE "PurchaseOrderEmailAuthMethod" AS ENUM ('APP_PASSWORD');

-- CreateEnum
CREATE TYPE "PurchaseOrderEmailAccountStatus" AS ENUM ('UNCONFIGURED', 'ACTIVE', 'INACTIVE');

-- CreateTable
CREATE TABLE "PurchaseOrderEmailAccount" (
    "id" TEXT NOT NULL,
    "provider" "PurchaseOrderEmailProvider" NOT NULL,
    "email" TEXT NOT NULL,
    "smtpHost" TEXT NOT NULL,
    "smtpPort" INTEGER NOT NULL,
    "smtpSecurity" TEXT NOT NULL DEFAULT 'STARTTLS',
    "authMethod" "PurchaseOrderEmailAuthMethod" NOT NULL,
    "encryptedCredential" TEXT NOT NULL,
    "credentialNonce" TEXT NOT NULL,
    "credentialAuthTag" TEXT NOT NULL,
    "encryptionKeyVersion" INTEGER NOT NULL DEFAULT 1,
    "status" "PurchaseOrderEmailAccountStatus" NOT NULL DEFAULT 'INACTIVE',
    "configurationVersion" INTEGER NOT NULL DEFAULT 1,
    "verifiedAt" TIMESTAMP(3) NOT NULL,
    "activatedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseOrderEmailAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseOrderEmailAccountAudit" (
    "id" TEXT NOT NULL,
    "accountId" TEXT,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "previousEmail" TEXT,
    "newEmail" TEXT,
    "configurationVersion" INTEGER,
    "verificationStatus" TEXT NOT NULL,
    "activationStatus" TEXT NOT NULL,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseOrderEmailAccountAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PurchaseOrderEmailAccount_status_idx" ON "PurchaseOrderEmailAccount"("status");

-- CreateIndex
CREATE INDEX "PurchaseOrderEmailAccount_email_idx" ON "PurchaseOrderEmailAccount"("email");

-- Enforce at most one ACTIVE Purchase Order email account at the database level
CREATE UNIQUE INDEX "PurchaseOrderEmailAccount_single_active_idx"
    ON "PurchaseOrderEmailAccount"("status")
    WHERE "status" = 'ACTIVE';

-- CreateIndex
CREATE INDEX "PurchaseOrderEmailAccountAudit_createdAt_idx" ON "PurchaseOrderEmailAccountAudit"("createdAt");

-- CreateIndex
CREATE INDEX "PurchaseOrderEmailAccountAudit_accountId_idx" ON "PurchaseOrderEmailAccountAudit"("accountId");

-- AddForeignKey
ALTER TABLE "PurchaseOrderEmailAccountAudit" ADD CONSTRAINT "PurchaseOrderEmailAccountAudit_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "PurchaseOrderEmailAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
