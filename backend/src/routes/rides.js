import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { wrap } from "../utils/wrap.js";
import { tripDistanceKm } from "../utils/distance.js";
import { estimateFare } from "../config/pricing.js";
import { canTransition, allowedByRole } from "../services/rideStatus.js";

const router = Router();

const point = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

const createSchema = z.object({
  pickupAddress: z.string().min(2),
  dropAddress: z.string().min(2),
  pickup: point,
  drop: point,
  vehicleType: z.enum(["BIKE", "SCOOTER", "PREMIUM_MOTO"]),
});

const statusSchema = z.object({
  status: z.enum(["ARRIVED", "STARTED", "COMPLETED", "CANCELLED"]),
});

const rideInclude = {
  driver: { include: { user: { select: { name: true } }, vehicle: true } },
};

const isParticipant = (ride, user) =>
  ride.riderId === user.id || ride.driver?.userId === user.id;

// Rider creates a ride
router.post("/", requireAuth, requireRole("RIDER"), wrap(async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { pickupAddress, dropAddress, pickup, drop, vehicleType } = parsed.data;

  const active = await prisma.ride.findFirst({
    where: { riderId: req.user.id, status: { in: ["REQUESTED", "ACCEPTED", "ARRIVED", "STARTED"] } },
  });
  if (active) {
    return res.status(409).json({ error: "You already have an active ride", rideId: active.id });
  }

  // Fare is calculated on the server, never taken from the client
  const distanceKm = tripDistanceKm(pickup, drop);
  const ride = await prisma.ride.create({
    data: {
      riderId: req.user.id,
      pickupAddress,
      dropAddress,
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      dropLat: drop.lat,
      dropLng: drop.lng,
      distanceKm,
      vehicleType,
      fareEstimate: estimateFare(vehicleType, distanceKm),
    },
  });

  res.status(201).json({ ride });
}));

// Read a ride (only the rider or the assigned driver)
router.get("/:id", requireAuth, wrap(async (req, res) => {
  const ride = await prisma.ride.findUnique({ where: { id: req.params.id }, include: rideInclude });
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  if (!isParticipant(ride, req.user)) return res.status(403).json({ error: "Forbidden" });
  res.json({ ride });
}));

// Change status through the state machine
router.patch("/:id/status", requireAuth, wrap(async (req, res) => {
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { status } = parsed.data;

  const ride = await prisma.ride.findUnique({ where: { id: req.params.id }, include: rideInclude });
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  if (!isParticipant(ride, req.user)) return res.status(403).json({ error: "Forbidden" });

  if (!allowedByRole[req.user.role]?.includes(status)) {
    return res.status(403).json({ error: `${req.user.role} cannot set status ${status}` });
  }
  if (!canTransition(ride.status, status)) {
    return res.status(400).json({ error: `Cannot change ride from ${ride.status} to ${status}` });
  }

  // Only update if the status is still what we just read
  const result = await prisma.ride.updateMany({
    where: { id: ride.id, status: ride.status },
    data: { status },
  });
  if (result.count === 0) {
    return res.status(409).json({ error: "Ride was changed by someone else, try again" });
  }

  const updated = await prisma.ride.findUnique({ where: { id: ride.id }, include: rideInclude });
  res.json({ ride: updated });
}));

// Driver accepts a ride (atomic: only one driver can win)
router.post("/:id/accept", requireAuth, requireRole("DRIVER"), wrap(async (req, res) => {
  const profile = await prisma.driverProfile.findUnique({
    where: { userId: req.user.id },
    include: { vehicle: true },
  });
  if (!profile?.vehicle) return res.status(400).json({ error: "Add your vehicle first" });
  if (!profile.isAvailable) return res.status(400).json({ error: "Go online first" });

  const ride = await prisma.ride.findUnique({ where: { id: req.params.id } });
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  if (ride.vehicleType !== profile.vehicle.type) {
    return res.status(403).json({ error: "Your vehicle type does not match this ride" });
  }

  const busy = await prisma.ride.findFirst({
    where: { driverId: profile.id, status: { in: ["ACCEPTED", "ARRIVED", "STARTED"] } },
  });
  if (busy) return res.status(409).json({ error: "You already have an active ride" });

  // The check and the update happen in ONE database statement
  const result = await prisma.ride.updateMany({
    where: { id: ride.id, status: "REQUESTED", driverId: null },
    data: { status: "ACCEPTED", driverId: profile.id },
  });
  if (result.count === 0) return res.status(409).json({ error: "Ride no longer available" });

  const updated = await prisma.ride.findUnique({ where: { id: ride.id }, include: rideInclude });
  res.json({ ride: updated });
}));

export default router;