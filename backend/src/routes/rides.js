import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { wrap } from "../utils/wrap.js";
import { tripDistanceKm } from "../utils/distance.js";
import { estimateFare } from "../config/pricing.js";
import { emitRideUpdate, emitToUser, notifyNearbyDrivers } from "../services/socket.js";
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
  reason: z.string().trim().min(2).max(200).optional(),
});

const ACTIVE = ["REQUESTED", "ACCEPTED", "ARRIVED", "STARTED"];

const rideStatus = z.enum(["REQUESTED", "ACCEPTED", "ARRIVED", "STARTED", "COMPLETED", "CANCELLED"]);

const historyQuery = z.object({
  // One status or a comma-separated list, e.g. status=REQUESTED,ACCEPTED
  status: z
    .string()
    .transform((v) => v.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(rideStatus).min(1))
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

const rateSchema = z.object({
  rating: z.number().int().min(1).max(5),
  feedback: z.string().trim().max(500).optional(),
});

const tipSchema = z.object({ amount: z.number().int().min(1).max(1000) });

const rideInclude = {
  driver: { include: { user: { select: { name: true } }, vehicle: true } },
  rider: { select: { name: true } },
};

// Rides that belong to the logged-in user, whichever role they have
async function myRidesWhere(user) {
  if (user.role === "RIDER") return { riderId: user.id };
  const profile = await prisma.driverProfile.findUnique({ where: { userId: user.id } });
  return { driverId: profile?.id ?? "none" };
}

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

  notifyNearbyDrivers(ride).catch((e) => console.error("notify failed", e));
  res.status(201).json({ ride });
}));

// Paginated ride history for the logged-in rider or driver
router.get("/me/history", requireAuth, wrap(async (req, res) => {
  const parsed = historyQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { status, page, limit } = parsed.data;

  const where = { ...(await myRidesWhere(req.user)), ...(status && { status: { in: status } }) };
  const [total, rides] = await Promise.all([
    prisma.ride.count({ where }),
    prisma.ride.findMany({
      where,
      include: rideInclude,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  res.json({ rides, page, limit, total, totalPages: Math.ceil(total / limit) });
}));

// The current in-progress ride, or null
router.get("/me/active", requireAuth, wrap(async (req, res) => {
  const ride = await prisma.ride.findFirst({
    where: { ...(await myRidesWhere(req.user)), status: { in: ACTIVE } },
    include: rideInclude,
    orderBy: { createdAt: "desc" },
  });
  res.json({ ride });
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
  const { status, reason } = parsed.data;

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
    data: {
      status,
      ...(status === "COMPLETED" && { completedAt: new Date() }),
      ...(status === "CANCELLED" && { cancelledBy: req.user.role, cancellationReason: reason ?? null }),
    },
  });
  if (result.count === 0) {
    return res.status(409).json({ error: "Ride was changed by someone else, try again" });
  }

  const updated = await prisma.ride.findUnique({ where: { id: ride.id }, include: rideInclude });
  const timestamp = new Date().toISOString();
  emitRideUpdate(ride.id, "ride:status", { rideId: ride.id, status, timestamp });
  if (status === "CANCELLED") {
    const payload = { rideId: ride.id, reason: reason ?? null, cancelledBy: req.user.role };
    emitRideUpdate(ride.id, "ride:cancelled", payload);
    emitToUser(ride.riderId, "ride:cancelled", payload);
  }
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
  const driver = {
    id: profile.id,
    name: updated.driver.user.name,
    vehicle: updated.driver.vehicle,
    location: profile.lat != null ? { lat: profile.lat, lng: profile.lng } : null,
  };
  const timestamp = new Date().toISOString();
  // The rider may not have joined the ride room yet, so notify them directly too
  for (const send of [(e, p) => emitRideUpdate(ride.id, e, p), (e, p) => emitToUser(ride.riderId, e, p)]) {
    send("ride:driverAssigned", { rideId: ride.id, driver });
    send("ride:status", { rideId: ride.id, status: "ACCEPTED", timestamp });
  }
  res.json({ ride: updated });
}));

// Rider rates the driver after a completed ride (once)
router.post("/:id/rate", requireAuth, requireRole("RIDER"), wrap(async (req, res) => {
  const parsed = rateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const ride = await prisma.ride.findUnique({ where: { id: req.params.id } });
  if (!ride || ride.riderId !== req.user.id) return res.status(404).json({ error: "Ride not found" });
  if (ride.status !== "COMPLETED") return res.status(400).json({ error: "Only completed rides can be rated" });

  const result = await prisma.ride.updateMany({
    where: { id: ride.id, rating: null },
    data: { rating: parsed.data.rating, feedback: parsed.data.feedback ?? null },
  });
  if (result.count === 0) return res.status(409).json({ error: "Ride already rated" });

  const updated = await prisma.ride.findUnique({ where: { id: ride.id }, include: rideInclude });
  res.json({ ride: updated });
}));

// Rider tips the driver after a completed ride (once)
router.post("/:id/tip", requireAuth, requireRole("RIDER"), wrap(async (req, res) => {
  const parsed = tipSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const ride = await prisma.ride.findUnique({ where: { id: req.params.id } });
  if (!ride || ride.riderId !== req.user.id) return res.status(404).json({ error: "Ride not found" });
  if (ride.status !== "COMPLETED") return res.status(400).json({ error: "Only completed rides can be tipped" });

  const result = await prisma.ride.updateMany({
    where: { id: ride.id, tipAmount: null },
    data: { tipAmount: parsed.data.amount },
  });
  if (result.count === 0) return res.status(409).json({ error: "Ride already tipped" });

  const updated = await prisma.ride.findUnique({ where: { id: ride.id }, include: rideInclude });
  res.json({ ride: updated });
}));

export default router;