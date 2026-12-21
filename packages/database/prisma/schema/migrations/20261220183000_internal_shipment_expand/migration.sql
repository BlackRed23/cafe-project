-- CreateEnum
CREATE TYPE "DeliveryChannel" AS ENUM ('INTERNAL');

-- CreateEnum
CREATE TYPE "ShipmentStatus" AS ENUM (
    'PENDING_ASSIGN',
    'ASSIGNED',
    'PICKED_UP',
    'IN_TRANSIT',
    'DELIVERED',
    'DELIVERY_FAILED',
    'RETURNING',
    'RETURNED',
    'CANCELLED'
);

-- CreateTable
CREATE TABLE "Shipment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "channel" "DeliveryChannel" NOT NULL DEFAULT 'INTERNAL',
    "externalTrackingCode" TEXT,
    "status" "ShipmentStatus" NOT NULL DEFAULT 'PENDING_ASSIGN',
    "assignedCourierId" TEXT,
    "codAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "codCollectedAt" TIMESTAMP(3),
    "codSettledAt" TIMESTAMP(3),
    "pickupAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "failedReason" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentEvent" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "fromStatus" "ShipmentStatus" NOT NULL,
    "toStatus" "ShipmentStatus" NOT NULL,
    "actorId" TEXT NOT NULL,
    "reason" TEXT,
    "payload" JSONB NOT NULL,
    "requestId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Shipment_orderId_idx" ON "Shipment"("orderId");

-- CreateIndex
CREATE INDEX "Shipment_status_idx" ON "Shipment"("status");

-- CreateIndex
CREATE INDEX "Shipment_assignedCourierId_status_idx" ON "Shipment"("assignedCourierId", "status");

-- CreateIndex
CREATE INDEX "Shipment_externalTrackingCode_idx" ON "Shipment"("externalTrackingCode");

-- CreateIndex
CREATE INDEX "ShipmentEvent_shipmentId_createdAt_idx" ON "ShipmentEvent"("shipmentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentEvent_shipmentId_requestId_key" ON "ShipmentEvent"("shipmentId", "requestId");

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_assignedCourierId_fkey" FOREIGN KEY ("assignedCourierId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentEvent" ADD CONSTRAINT "ShipmentEvent_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
