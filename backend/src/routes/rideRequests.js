import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { wrap } from "../utils/wrap.js";
import { haversineKm } from "../utils/distance.js";
import { emitToUser } from "../services/socket.js";
import {
  expireStaleRequests,
  rideInclude,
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
  postedRideId: z.string().min(1),
  seats: z.number().int().min(1).max(8),
  pickup: place.optional(),
  drop: place.optional(),
  note: z.string().trim().max(200).optional(),
});

const riderOnly = [requireAuth, requireRole("RIDER")];
const driverOnly = [requireAuth, requireRole("DRIVER")];

// Rider asks for seats. Nothing is confirmed and no money moves.
router.post("/", ...riderOnly, wrap(async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const d = parsed.data;

  try {
    await expireStaleRequests();
    const { request, driverUserId } = await prisma.$transaction(
      async (tx) => {
        const ride = await tx.postedRide.findUnique({ where: { id: d.postedRideId }, include: { driver: true } });
        if (!ride) throw new HttpError(404, "Ride not found");
        if (ride.driver.userId === req.user.id) throw new HttpError(400, "You cannot request your own ride");
        if (ride.status !== "OPEN" || ride.departureAt <= new Date()) {
          throw new HttpError(409, "This ride is no longer accepting requests");
        }
        if (seatsAvailable(ride) < d.seats) {
          throw new HttpError(409, `Only ${seatsAvailable(ride)} seat(s) left`);
        }
        // A withdrawn / rejected / expired request does not block a new one
        const active = await tx.rideRequest.findFirst({
          where: { postedRideId: ride.id, riderId: req.user.id, status: { in: ["PENDING", "ACCEPTED"] } },
        });
        if (active) throw new HttpError(409, "You already have an active request for this ride", { requestId: active.id });

        const request = await tx.rideRequest.create({
          data: {
            postedRideId: ride.id,
            riderId: req.user.id,
            seats: d.seats,
            totalFare: ride.pricePerSeat * d.seats,
            note: d.note || null,
            ...(d.pickup && { pickupAddress: d.pickup.address, pickupLat: d.pickup.lat, pickupLng: d.pickup.lng }),
            ...(d.drop && { dropAddress: d.drop.address, dropLat: d.drop.lat, dropLng: d.drop.lng }),
            ...(d.pickup && {
              walkToPickupKm: Math.round(haversineKm(d.pickup.lat, d.pickup.lng, ride.pickupLat, ride.pickupLng) * 100) / 100,
            }),
          },
        });
        return { request, driverUserId: ride.driver.userId };
      },
      { isolationLevel: "Serializable" }
    );

    emitToUser(driverUserId, "request:new", { requestId: request.id, postedRideId: request.postedRideId });
    res.status(201).json({ request });
  } catch (err) {
    sendHttpError(res, err);
  }
}));

// Rider's own requests with ride and driver details
router.get("/mine", ...riderOnly, wrap(async (req, res) => {
  await expireStaleRequests();
  const requests = await prisma.rideRequest.findMany({
    where: { riderId: req.user.id },
    include: { postedRide: { include: rideInclude } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  res.json({ requests: requests.map(({ postedRide, ...r }) => ({ ...r, postedRide: presentRide(postedRide) })) });
}));

async function loadForDriver(tx, req) {
  const request = await tx.rideRequest.findUnique({
    where: { id: req.params.id },
    include: { postedRide: { include: { driver: true } } },
  });
  // Same answer for "missing" and "someone else's", so ids cannot be probed
  if (!request || request.postedRide.driver.userId !== req.user.id) throw new HttpError(404, "Request not found");
  return request;
}

// Accept: validate and reserve seats in one transaction so two requests cannot overbook
router.post("/:id/accept", ...driverOnly, wrap(async (req, res) => {
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const request = await loadForDriver(tx, req);
      const ride = request.postedRide;
      if (request.status === "ACCEPTED") return { request, already: true };
      if (request.status !== "PENDING") throw new HttpError(409, `This request is ${request.status.toLowerCase()}`);
      if (ride.status !== "OPEN") throw new HttpError(409, "This ride is no longer open");
      if (ride.departureAt <= new Date()) throw new HttpError(409, "This ride has already departed");

      // The seat check and the increment are ONE statement, so it cannot race
      const reserved = await tx.postedRide.updateMany({
        where: { id: ride.id, status: "OPEN", seatsReserved: { lte: ride.totalSeats - request.seats } },
        data: { seatsReserved: { increment: request.seats } },
      });
      if (reserved.count === 0) throw new HttpError(409, "Not enough seats left for this request");

      const flipped = await tx.rideRequest.updateMany({
        where: { id: request.id, status: "PENDING" },
        data: { status: "ACCEPTED", decidedAt: new Date() },
      });
      if (flipped.count === 0) throw new HttpError(409, "Request was changed, please reload"); // rolls the seats back
      return { request: { ...request, status: "ACCEPTED" }, already: false };
    });

    if (!outcome.already) {
      emitToUser(outcome.request.riderId, "request:updated", { requestId: outcome.request.id, status: "ACCEPTED" });
    }
    res.json({ request: outcome.request });
  } catch (err) {
    sendHttpError(res, err);
  }
}));

router.post("/:id/reject", ...driverOnly, wrap(async (req, res) => {
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const request = await loadForDriver(tx, req);
      if (request.status === "REJECTED") return { request, already: true };
      if (request.status !== "PENDING") throw new HttpError(409, `This request is ${request.status.toLowerCase()}`);
      const flipped = await tx.rideRequest.updateMany({
        where: { id: request.id, status: "PENDING" },
        data: { status: "REJECTED", decidedAt: new Date() },
      });
      if (flipped.count === 0) throw new HttpError(409, "Request was changed, please reload");
      return { request: { ...request, status: "REJECTED" }, already: false };
    });
    if (!outcome.already) {
      emitToUser(outcome.request.riderId, "request:updated", { requestId: outcome.request.id, status: "REJECTED" });
    }
    res.json({ request: outcome.request });
  } catch (err) {
    sendHttpError(res, err);
  }
}));

// Rider withdraws a pending request, or cancels an accepted one (which frees the seats)
router.post("/:id/withdraw", ...riderOnly, wrap(async (req, res) => {
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const request = await tx.rideRequest.findUnique({
        where: { id: req.params.id },
        include: { postedRide: { include: { driver: true } } },
      });
      if (!request || request.riderId !== req.user.id) throw new HttpError(404, "Request not found");
      if (request.status === "CANCELLED") return { request, already: true };
      if (!["PENDING", "ACCEPTED"].includes(request.status)) {
        throw new HttpError(409, `A ${request.status.toLowerCase()} request cannot be cancelled`);
      }
      const wasAccepted = request.status === "ACCEPTED";
      const flipped = await tx.rideRequest.updateMany({
        where: { id: request.id, status: request.status },
        data: { status: "CANCELLED", cancelledAt: new Date() },
      });
      if (flipped.count === 0) throw new HttpError(409, "Request was changed, please reload");
      // Seats are released exactly once: only the call that flipped the status gets here
      if (wasAccepted) {
        await tx.postedRide.updateMany({
          where: { id: request.postedRideId, seatsReserved: { gte: request.seats } },
          data: { seatsReserved: { decrement: request.seats } },
        });
      }
      return { request: { ...request, status: "CANCELLED" }, already: false };
    });
    if (!outcome.already) {
      emitToUser(outcome.request.postedRide.driver.userId, "request:updated", {
        requestId: outcome.request.id,
        status: "CANCELLED",
      });
    }
    const { postedRide, ...request } = outcome.request;
    res.json({ request });
  } catch (err) {
    sendHttpError(res, err);
  }
}));

export default router;
