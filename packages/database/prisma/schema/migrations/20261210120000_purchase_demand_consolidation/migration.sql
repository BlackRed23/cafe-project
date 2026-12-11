ALTER TYPE "PurchaseRequestStatus" ADD VALUE 'MERGED';
ALTER TABLE "PurchaseDemandAggregation" ADD COLUMN "mergedRequestId" TEXT;
CREATE UNIQUE INDEX "PurchaseDemandAggregation_mergedRequestId_key" ON "PurchaseDemandAggregation"("mergedRequestId");
ALTER TABLE "PurchaseDemandAggregation" ADD CONSTRAINT "PurchaseDemandAggregation_mergedRequestId_fkey" FOREIGN KEY ("mergedRequestId") REFERENCES "PurchaseRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseRequestItem" ADD COLUMN "mergedIntoItemId" TEXT, ADD COLUMN "aggregationUnit" TEXT, ADD COLUMN "aggregationConversionToBase" DECIMAL(14,3);
CREATE INDEX "PurchaseRequestItem_mergedIntoItemId_idx" ON "PurchaseRequestItem"("mergedIntoItemId");
ALTER TABLE "PurchaseRequestItem" ADD CONSTRAINT "PurchaseRequestItem_mergedIntoItemId_fkey" FOREIGN KEY ("mergedIntoItemId") REFERENCES "PurchaseRequestItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
