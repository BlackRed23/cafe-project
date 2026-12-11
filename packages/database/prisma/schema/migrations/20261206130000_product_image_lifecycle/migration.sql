ALTER TABLE "Product" ADD COLUMN "imagePublicId" TEXT;
CREATE INDEX "Product_imagePublicId_idx" ON "Product"("imagePublicId");

CREATE TABLE "ProductImageCleanup" (
    "publicId" TEXT NOT NULL,
    "availableAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductImageCleanup_pkey" PRIMARY KEY ("publicId")
);

CREATE INDEX "ProductImageCleanup_availableAt_idx" ON "ProductImageCleanup"("availableAt");
