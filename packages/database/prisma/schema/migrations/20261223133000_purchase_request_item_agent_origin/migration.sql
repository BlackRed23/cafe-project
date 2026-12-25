ALTER TABLE "PurchaseRequestItem" ADD COLUMN "sourceAuditId" TEXT, ADD COLUMN "actionGraphId" TEXT;
CREATE INDEX "PurchaseRequestItem_sourceAuditId_idx" ON "PurchaseRequestItem"("sourceAuditId");
ALTER TABLE "PurchaseRequestItem" ADD CONSTRAINT "PurchaseRequestItem_sourceAuditId_fkey" FOREIGN KEY ("sourceAuditId") REFERENCES "AgentLog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
