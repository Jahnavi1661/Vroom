-- AlterTable
ALTER TABLE "Ride" ADD COLUMN "completedAt" TIMESTAMP(3),
ADD COLUMN "rating" INTEGER,
ADD COLUMN "feedback" TEXT,
ADD COLUMN "tipAmount" INTEGER,
ADD COLUMN "cancellationReason" TEXT,
ADD COLUMN "cancelledBy" "Role";

-- CreateIndex
CREATE INDEX "Ride_status_vehicleType_idx" ON "Ride"("status", "vehicleType");

-- CreateIndex
CREATE INDEX "Ride_createdAt_idx" ON "Ride"("createdAt");

-- CreateIndex
CREATE INDEX "Ride_riderId_status_idx" ON "Ride"("riderId", "status");

-- CreateIndex
CREATE INDEX "Ride_driverId_status_idx" ON "Ride"("driverId", "status");

-- CreateIndex
CREATE INDEX "DriverProfile_isAvailable_lat_lng_idx" ON "DriverProfile"("isAvailable", "lat", "lng");
