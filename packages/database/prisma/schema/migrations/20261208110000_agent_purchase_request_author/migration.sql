ALTER TABLE "PurchaseRequest"
    ALTER COLUMN "requestedBy" DROP NOT NULL,
    ADD CONSTRAINT "PurchaseRequest_author_required"
        CHECK ("aiGenerated" OR "requestedBy" IS NOT NULL),
    ADD CONSTRAINT "PurchaseRequest_pending_has_no_approval"
        CHECK ("status" <> 'PENDING' OR ("approvedBy" IS NULL AND "approvedAt" IS NULL));
