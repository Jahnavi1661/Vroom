import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { wrap } from "../utils/wrap.js";
import { tripDistanceKm } from "../utils/distance.js";
import { matchRoute } from "../utils/geo.js";
import { maxSeats } from "../config/vehicles.js";
import { emitToUser } from "../services/socket.js";
import { notify } from "../services/notifications.js";
import { cancelBookingInTx, runRefund, retryPendingRefunds } from "../services/bookings.js";
import {
  expireStaleRequests,
  rideInclude,
  driverSummaries,
  presentRide,
  seatsAvailable,
  HttpError,
  sendHttpError,
} from "../services/carpool.js";

const router = Router();

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);
const place = z.object({ address: z.string().trim().min(2).max(200), lat, lng });

const createSchema = z.object({
  pickup: place,
  drop: place,
  departureAt: z.coerce.date(),
  totalSeats: z.number().int().min(1).max(8),
  pricePerSeat: z.number().int().min(0).max(5000),
  rideType: z.enum(["IMMEDIATE", "SCHEDULED"]).default("SCHEDULED"),
  notes: z.string().trim().max(300).optional(),
  pickupInstructions: z.string().trim().max(300).optional(),
});

const editSchema = z
  .object({
    departureAt: z.coerce.date(),
    totalSeats: z.number().int().min(1).max(8),
    pricePerSeat: z.number().int().min(0).max(5000),
    notes: z.string().trim().max(300).nullable(),
    pickupInstructions: z.string().trim().max(300).nullable(),
  })
  .partial();

const searchSchema = z.object({
  pickupLat: z.coerce.number().min(-90).max(90),
  pickupLng: z.coerce.number().min(-180).max(180),
  dropLat: z.coerce.number().min(-90).max(90),
  dropLng: z.coerce.number().min(-180).max(180),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  seats: z.coerce.number().int().min(1).max(8).default(1),
  vehicleType: z.enum(["BIKE", "SCOOTER", "PREMIUM_MOTO", "CAR"]).optional(),
});

const MIN_LEAD_MS = 10 * 60 * 1000; // a posted ride must leave at least 10 minutes from now

// Driver posts a ride in advance (works even while offline)
router.post("/", requireAuth, requireRole("DRIVER"), wrap(async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const d = parsed.data;

  const profile = await prisma.driverProfile.findUnique({
    where: { userId: req.user.id },
    include: { vehicle: true },
  });
  if (!profile?.vehicle) return res.status(400).json({ error: "Add your vehicle first" });

  const cap = maxSeats[profile.vehicle.type];
  if (d.totalSeats > cap) {
    return res.status(400).json({ error: `A ${profile.vehicle.type.toLowerCase().replace("_", " ")} can offer at most ${cap} seat(s)` });
  }
  if (d.departureAt.getTime() < Date.now() + MIN_LEAD_MS) {
    return res.status(400).json({ error: "Departure must be at least 10 minutes from now" });
  }
  if (d.rideType === "IMMEDIATE") {
    if (!profile.isAvailable) return res.status(400).json({ error: "Go active before posting an immediate ride" });
    if (d.departureAt.getTime() > Date.now() + 2 * 60 * 60 * 1000) {
      return res.status(400).json({ error: "Immediate rides must leave within 2 hours" });
    }
  }

  const ride = await prisma.postedRide.create({
    data: {
      driverId: profile.id,
      rideType: d.rideType,
      pickupAddress: d.pickup.address,
      dropAddress: d.drop.address,
      pickupLat: d.pickup.lat,
      pickupLng: d.pickup.lng,
      dropLat: d.drop.lat,
      dropLng: d.drop.lng,
      distanceKm: tripDistanceKm(d.pickup, d.drop),
      departureAt: d.departureAt,
      vehicleType: profile.vehicle.type,
      totalSeats: d.totalSeats,
      pricePerSeat: d.pricePerSeat,
      notes: d.notes || null,
      pickupInstructions: d.pickupInstructions || null,
    },
    include: rideInclude,
  });
  res.status(201).json({ ride: presentRide(ride) });
}));

// Rides this driver posted, newest departure first, with each rider request
router.get("/mine", requireAuth, requireRole("DRIVER"), wrap(async (req, res) => {
  await expireStaleRequests();
  const profile = await prisma.driverProfile.findUnique({ where: { userId: req.user.id } });
  if (!profile) return res.json({ rides: [] });
  await retryPendingRefunds({ booking: { postedRide: { driverId: profile.id } } });

  const rides = await prisma.postedRide.findMany({
    where: { driverId: profile.id },
    include: {
      ...rideInclude,
      requests: {
        include: {
          rider: { select: { name: true, photoUrl: true } },
          booking: { select: { id: true, status: true, paymentDueAt: true, payment: { select: { status: true, provider: true } } } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { departureAt: "desc" },
    take: 100,
  });
  res.json({ rides: rides.map((r) => ({ ...presentRide(r), requests: r.requests })) });
}));

// Rider searches for rides along their route
router.get("/search", requireAuth, wrap(async (req, res) => {
  const parsed = searchSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const q = parsed.data;
  const riderPickup = { lat: q.pickupLat, lng: q.pickupLng };
  const riderDrop = { lat: q.dropLat, lng: q.dropLng };

  await expireStaleRequests();
  const now = new Date();
  const from = q.from && q.from > now ? q.from : now;

  const candidates = await prisma.postedRide.findMany({
    where: {
      status: "OPEN",
      departureAt: { gt: now, gte: from, ...(q.to && { lte: q.to }) },
      ...(q.vehicleType && { vehicleType: q.vehicleType }),
      driver: { userId: { not: req.user.id } },
    },
    include: rideInclude,
    orderBy: { departureAt: "asc" },
    take: 200,
  });

  const mine = await prisma.rideRequest.findMany({
    where: { riderId: req.user.id, postedRideId: { in: candidates.map((c) => c.id) }, status: { in: ["PENDING", "ACCEPTED", "CONFIRMED"] } },
    select: { postedRideId: true, status: true },
  });
  const myStatus = new Map(mine.map((m) => [m.postedRideId, m.status]));

  const targetTime = q.from && q.to ? (q.from.getTime() + q.to.getTime()) / 2 : q.from?.getTime();
  const matched = [];
  for (const ride of candidates) {
    if (seatsAvailable(ride) < q.seats) continue; // full, or not enough seats left
    const match = matchRoute(ride, riderPickup, riderDrop);
    if (!match) continue;
    // Lower is better: closer to the route, closer to the wanted time
    const minutesOff = targetTime ? Math.abs(ride.departureAt.getTime() - targetTime) / 60000 : 0;
    const score = match.pickupOffRouteKm + match.dropOffRouteKm + minutesOff / 30;
    matched.push({ ride, match, score });
  }
  matched.sort((a, b) => a.score - b.score);

  const summaries = await driverSummaries([...new Set(matched.map((m) => m.ride.driverId))]);
  res.json({
    rides: matched.map(({ ride, match, score }) => ({
      ...presentRide(ride, summaries),
      match: { ...match, score: Math.round(score * 100) / 100 },
      totalFare: ride.pricePerSeat * q.seats,
      myRequestStatus: myStatus.get(ride.id) ?? null,
    })),
  });
}));

router.get("/:id", requireAuth, wrap(async (req, res) => {
  const ride = await prisma.postedRide.findUnique({ where: { id: req.params.id }, include: rideInclude });
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  const summaries = await driverSummaries([ride.driverId]);
  res.json({ ride: presentRide(ride, summaries) });
}));

// Edit before it becomes unsafe: once seats are reserved, time and price are locked
router.patch("/:id", requireAuth, requireRole("DRIVER"), wrap(async (req, res) => {
  const parsed = editSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const changes = parsed.data;
  if (Object.keys(changes).length === 0) return res.status(400).json({ error: "Nothing to update" });

  const ride = await prisma.postedRide.findUnique({ where: { id: req.params.id }, include: { driver: true } });
  if (!ride || ride.driver.userId !== req.user.id) return res.status(404).json({ error: "Ride not found" });
  if (ride.status !== "OPEN" || ride.departureAt <= new Date()) {
    return res.status(409).json({ error: "This ride can no longer be edited" });
  }
  if (ride.seatsReserved > 0 && (changes.departureAt || changes.pricePerSeat !== undefined)) {
    return res.status(409).json({ error: "Riders have already been accepted, so time and price cannot change. Cancel the ride instead." });
  }
  if (changes.departureAt && changes.departureAt.getTime() < Date.now() + MIN_LEAD_MS) {
    return res.status(400).json({ error: "Departure must be at least 10 minutes from now" });
  }
  if (changes.totalSeats !== undefined) {
    const cap = maxSeats[ride.vehicleType];
    if (changes.totalSeats > cap) return res.status(400).json({ error: `At most ${cap} seat(s) for this vehicle` });
    if (changes.totalSeats < ride.seatsReserved) {
      return res.status(409).json({ error: `${ride.seatsReserved} seat(s) are already reserved` });
    }
  }

  const result = await prisma.postedRide.updateMany({
    where: { id: ride.id, status: "OPEN", ...(changes.totalSeats !== undefined && { seatsReserved: { lte: changes.totalSeats } }) },
    data: changes,
  });
  if (result.count === 0) return res.status(409).json({ error: "Ride changed, please reload" });

  const updated = await prisma.postedRide.findUnique({ where: { id: ride.id }, include: rideInclude });
  res.json({ ride: presentRide(updated) });
}));

// Driver cancels a posted ride. Repeating the call changes nothing.
router.post("/:id/cancel", requireAuth, requireRole("DRIVER"), wrap(async (req, res) => {
  const parsed = z.object({ reason: z.string().trim().min(2).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Please give a reason" });

  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const ride = await tx.postedRide.findUnique({ where: { id: req.params.id }, include: { driver: true } });
      if (!ride || ride.driver.userId !== req.user.id) throw new HttpError(404, "Ride not found");
      if (ride.status === "CANCELLED") return { ride, affected: [], refunds: [], already: true };
      if (ride.status !== "OPEN") throw new HttpError(409, `A ${ride.status.toLowerCase().replace("_", " ")} ride cannot be cancelled`);

      const flipped = await tx.postedRide.updateMany({
        where: { id: ride.id, status: "OPEN" },
        data: { status: "CANCELLED", cancellationReason: parsed.data.reason, cancelledAt: new Date(), seatsReserved: 0 },
      });
      if (flipped.count === 0) throw new HttpError(409, "Ride changed, please reload");

      // Every open booking is cancelled with a full refund for anyone who paid
      const bookings = await tx.booking.findMany({
        where: { postedRideId: ride.id, status: { in: ["PENDING_PAYMENT", "CONFIRMED"] } },
      });
      const refunds = [];
      const affected = [];
      for (const b of bookings) {
        const r = await cancelBookingInTx(tx, b, { by: "DRIVER", reason: parsed.data.reason, refundPercent: 100 });
        if (r.refundPaymentId) refunds.push(r.refundPaymentId);
        affected.push({ id: b.requestId, riderId: b.riderId, paid: !!r.refundPaymentId });
      }

      // Pending requests have no booking yet. History is kept: marked CANCELLED, never deleted.
      const pending = await tx.rideRequest.findMany({
        where: { postedRideId: ride.id, status: "PENDING" },
        select: { id: true, riderId: true },
      });
      await tx.rideRequest.updateMany({
        where: { postedRideId: ride.id, status: "PENDING" },
        data: { status: "CANCELLED", cancelledAt: new Date() },
      });
      for (const p of pending) affected.push({ id: p.id, riderId: p.riderId, paid: false });
      return { ride, affected, refunds, already: false };
    });

    for (const id of outcome.refunds) await runRefund(id);
    for (const r of outcome.affected) {
      emitToUser(r.riderId, "request:updated", { requestId: r.id, status: "CANCELLED", reason: "Driver cancelled the ride" });
      await notify(
        r.riderId,
        "RIDE_CANCELLED",
        "Ride cancelled by the driver",
        `The driver cancelled the ride to ${outcome.ride.dropAddress}: ${parsed.data.reason}.${r.paid ? " Your payment is being refunded in full." : ""}`,
        { requestId: r.id }
      );
    }
    const ride = await prisma.postedRide.findUnique({ where: { id: req.params.id }, include: rideInclude });
    res.json({ ride: presentRide(ride), affectedRequests: outcome.affected.length, refundsStarted: outcome.refunds?.length ?? 0 });
  } catch (err) {
    sendHttpError(res, err);
  }
}));

export default router;
