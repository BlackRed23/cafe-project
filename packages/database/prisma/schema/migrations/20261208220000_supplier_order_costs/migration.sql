ALTER TABLE "Supplier"
    ADD COLUMN "shippingFee" DECIMAL(14,0),
    ADD COLUMN "minimumOrderValue" DECIMAL(14,0),
    ADD COLUMN "freeShippingThreshold" DECIMAL(14,0),
    ADD CONSTRAINT "Supplier_order_costs_nonnegative" CHECK (
        "shippingFee" >= 0 AND "minimumOrderValue" >= 0 AND "freeShippingThreshold" >= 0
    );
