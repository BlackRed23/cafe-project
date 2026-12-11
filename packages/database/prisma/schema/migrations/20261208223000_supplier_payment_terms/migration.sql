ALTER TABLE "Supplier" ADD COLUMN "paymentTerms" VARCHAR(500);
ALTER TABLE "Supplier" ADD COLUMN "neverFreeShipping" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_no_conflicting_shipping_policy"
    CHECK (NOT "neverFreeShipping" OR "freeShippingThreshold" IS NULL);
