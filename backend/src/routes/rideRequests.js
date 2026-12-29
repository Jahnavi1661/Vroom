import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { wrap } from "../utils/wrap.js";
import { haversineKm } from "../utils/distance.js";
import { emitToUser } from "../services/socket.js";
import { notify } from "../services/notifications.js";
import { policy } from "../config/policy.js";
import { cancelBookingInTx, runRefund, retryPendingRefunds } from "../services/bookings.js";
import { cancelPreview } from "./bookings.js";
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
          where: { postedRideId: ride.id, riderId: req.user.id, status: { in: ["PENDING", "ACCEPTED", "CONFIRMED"] } },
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
    await notify(driverUserId, "REQUEST_NEW", "New seat request", `A rider requested ${request.seats} seat(s) on your ride.`, { requestId: request.id, postedRideId: request.postedRideId });
    res.status(201).json({ request });
  } catch (err) {
    sendHttpError(res, err);
  }
}));

// Rider's own requests with ride and driver details
router.get("/mine", ...riderOnly, wrap(async (req, res) => {
  await expireStaleRequests();
  await retryPendingRefunds({ booking: { riderId: req.user.id } });
  const requests = await prisma.rideRequest.findMany({
    where: { riderId: req.user.id },
    include: { postedRide: { include: rideInclude }, booking: { include: { payment: true } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  res.json({
    requests: requests.map(({ postedRide, booking, ...r }) => ({
      ...r,
      postedRide: presentRide(postedRide),
      booking: booking && { ...booking, cancelPreview: cancelPreview({ ...booking, postedRide }) },
    })),
  });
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
      if (["ACCEPTED", "CONFIRMED"].includes(request.status)) return { request, already: true };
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

      // The seats are held for the rider until they pay or the window closes
      const dueAt = new Date(Math.min(Date.now() + policy.paymentWindowMinutes * 60000, ride.departureAt.getTime()));
      const booking = await tx.booking.create({
        data: {
          requestId: request.id,
          postedRideId: ride.id,
          riderId: request.riderId,
          seats: request.seats,
          amount: request.totalFare,
          paymentDueAt: dueAt,
        },
      });
      return { request: { ...request, status: "ACCEPTED" }, booking, ride, already: false };
    });

    if (!outcome.already) {
      emitToUser(outcome.request.riderId, "request:updated", { requestId: outcome.request.id, status: "ACCEPTED" });
      await notify(
        outcome.request.riderId,
        "REQUEST_ACCEPTED",
        "Request accepted",
        `The driver accepted your request to ${outcome.ride.dropAddress}. Pay ₹${outcome.booking.amount} within ${policy.paymentWindowMinutes} minutes to confirm your seat.`,
        { requestId: outcome.request.id, bookingId: outcome.booking.id }
      );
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
      await notify(outcome.request.riderId, "REQUEST_REJECTED", "Request not accepted", `The driver could not take your request to ${outcome.request.postedRide.dropAddress}. You can search for another ride.`, { requestId: outcome.request.id });
    }
    res.json({ request: outcome.request });
  } catch (err) {
    sendHttpError(res, err);
  }
}));

// Rider withdraws a pending request, or cancels an accepted-but-unpaid one (which frees the seats).
// Paid bookings are cancelled through /bookings/:id/cancel so the refund policy applies.
router.post("/:id/withdraw", ...riderOnly, wrap(async (req, res) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 200) || null : null;
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const request = await tx.rideRequest.findUnique({
        where: { id: req.params.id },
        include: { postedRide: { include: { driver: true } }, booking: true },
      });
      if (!request || request.riderId !== req.user.id) throw new HttpError(404, "Request not found");
      if (request.status === "CANCELLED") return { request, already: true };
      if (request.status === "CONFIRMED") {
        throw new HttpError(409, "This booking is paid. Cancel the booking to get a refund.", { bookingId: request.booking?.id });
      }
      if (!["PENDING", "ACCEPTED"].includes(request.status)) {
        throw new HttpError(409, `A ${request.status.toLowerCase()} request cannot be cancelled`);
      }
      if (request.status === "PENDING") {
        const flipped = await tx.rideRequest.updateMany({
          where: { id: request.id, status: "PENDING" },
          data: { status: "CANCELLED", cancelledAt: new Date() },
        });
        if (flipped.count === 0) throw new HttpError(409, "Request was changed, please reload");
        return { request: { ...request, status: "CANCELLED" }, already: false };
      }
      // ACCEPTED: the booking holds the seats; release them through the shared path
      if (!request.booking) throw new HttpError(409, "Booking not found for this request");
      const r = await cancelBookingInTx(tx, request.booking, { by: "RIDER", reason, refundPercent: 100 });
      return { request: { ...request, status: "CANCELLED" }, already: !r.changed, refundPaymentId: r.refundPaymentId };
    });
    if (outcome.refundPaymentId) await runRefund(outcome.refundPaymentId);
    if (!outcome.already) {
      const driverUserId = outcome.request.postedRide.driver.userId;
      emitToUser(driverUserId, "request:updated", { requestId: outcome.request.id, status: "CANCELLED" });
      await notify(driverUserId, "REQUEST_CANCELLED", "Request cancelled", "A rider withdrew their request.", { requestId: outcome.request.id });
    }
    const { postedRide, booking, ...request } = outcome.request;
    res.json({ request });
  } catch (err) {
    sendHttpError(res, err);
  }
}));

export default router;
