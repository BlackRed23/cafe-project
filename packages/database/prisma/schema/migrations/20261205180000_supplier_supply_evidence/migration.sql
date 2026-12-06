-- Additive sourcing evidence. No existing catalog or purchase rows changed.
CREATE TABLE "SupplierSupplyEvidence" (
    "id" TEXT NOT NULL,
    "mappingId" TEXT NOT NULL,
    "itemType" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "mappingUpdatedAt" TIMESTAMP(3) NOT NULL,
    "kind" TEXT NOT NULL,
    "minimumShelfLifeDays" INTEGER,
    "availablePacks" INTEGER,
    "deliveryAt" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "evidenceReference" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SupplierSupplyEvidence_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SupplierSupplyEvidence_item_type" CHECK ("itemType" IN ('INGREDIENT','PRODUCT')),
    CONSTRAINT "SupplierSupplyEvidence_lifetime" CHECK ("minimumShelfLifeDays" IS NULL OR "minimumShelfLifeDays" BETWEEN 1 AND 3650),
    CONSTRAINT "SupplierSupplyEvidence_shape" CHECK (
        ("kind" = 'POLICY' AND "minimumShelfLifeDays" IS NOT NULL AND "availablePacks" IS NULL AND "deliveryAt" IS NULL AND "validUntil" IS NULL)
        OR
        ("kind" = 'CONFIRMATION' AND "availablePacks" BETWEEN 0 AND 1000000000 AND "availablePacks" IS NOT NULL
          AND "validUntil" IS NOT NULL AND "validUntil" > "recordedAt"
          AND (("availablePacks" = 0 AND "deliveryAt" IS NULL) OR
               ("availablePacks" > 0 AND "deliveryAt" IS NOT NULL AND "deliveryAt" >= "recordedAt")))
    ),
    CONSTRAINT "SupplierSupplyEvidence_reference" CHECK (length(trim("evidenceReference")) BETWEEN 1 AND 500)
);
CREATE INDEX "SupplierSupplyEvidence_mappingId_itemType_kind_recordedAt_idx"
ON "SupplierSupplyEvidence"("mappingId", "itemType", "kind", "recordedAt");
