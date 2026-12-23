import { Router } from "express";
import { randomUUID } from "crypto";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { wrap } from "../utils/wrap.js";
import { policy, policyText, refundPercentFor } from "../config/policy.js";
import {
  paymentsConfigured,
  simulatedAllowed,
  toPaise,
  splitAmount,
  createOrder,
  verifySignature,
  fetchPaymentMethod,
} from "../services/payments.js";
import { cancelBookingInTx, runRefund, expireUnpaidBookings, retryPendingRefunds } from "../services/bookings.js";
import { notify } from "../services/notifications.js";
import { emitToUser } from "../services/socket.js";
import { HttpError, sendHttpError } from "../services/carpool.js";

const router = Router();
const riderOnly = [requireAuth, requireRole("RIDER")];

router.get("/policy", (_req, res) => res.json({ ...policy, lines: policyText() }));

const bookingInclude = {
  payment: true,
  postedRide: { include: { driver: { include: { user: { select: { name: true } }, vehicle: true } } } },
};

async function loadOwn(req) {
  const booking = await prisma.booking.findUnique({ where: { id: req.params.id }, include: bookingInclude });
  // Same answer for missing and not yours, so ids cannot be probed
  if (!booking || booking.riderId !== req.user.id) throw new HttpError(404, "Booking not found");
  return booking;
}

const orderResponse = (p) => ({
  mode: p.provider, // RAZORPAY or SIMULATED (test, no real money)
  orderId: p.orderId,
  amount: p.amount,
  currency: "INR",
  ...(p.provider === "RAZORPAY" && { keyId: process.env.RAZORPAY_KEY_ID }),
});

// What a cancel would do right now, shown to the rider before they confirm
export function cancelPreview(booking) {
  const refundPercent = refundPercentFor("RIDER", booking.postedRide.departureAt);
  const paid = booking.payment?.status === "PAID";
  return { paid, refundPercent, refundAmount: paid ? Math.round((booking.amount * refundPercent) / 100) : 0 };
}

// Mark paid and confirm the booking. If the booking died before the money arrived, refund it.
async function confirmPaid(booking, payment, { paymentId, method }) {
  const outcome = await prisma.$transaction(async (tx) => {
    const paid = await tx.payment.updateMany({
      where: { id: payment.id, status: { in: ["PENDING", "FAILED"] } },
      data: { status: "PAID", paymentId, method, completedAt: new Date() },
    });
    if (paid.count === 0) return { already: true };

    const confirmed = await tx.booking.updateMany({
      where: { id: booking.id, status: "PENDING_PAYMENT" },
      data: { status: "CONFIRMED", confirmedAt: new Date() },
    });
    if (confirmed.count === 0) {
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: "REFUND_PENDING", refundAmount: payment.amount, refundRequestedAt: new Date() },
      });
      return { late: true };
    }
    await tx.rideRequest.updateMany({
      where: { id: booking.requestId, status: "ACCEPTED" },
      data: { status: "CONFIRMED" },
    });
    return { confirmed: true };
  });

  if (outcome.late) {
    await runRefund(payment.id);
    throw new HttpError(409, "This booking expired before your payment arrived. A full refund has been started.");
  }
  if (outcome.confirmed) {
    const ride = booking.postedRide;
    await notify(booking.riderId, "BOOKING_CONFIRMED", "Booking confirmed", `Your seat to ${ride.dropAddress} is confirmed.`, { bookingId: booking.id });
    await notify(ride.driver.userId, "BOOKING_CONFIRMED", "Booking confirmed", `A rider paid for ${booking.seats} seat(s) on your ride to ${ride.dropAddress}.`, { bookingId: booking.id });
    emitToUser(ride.driver.userId, "request:updated", { requestId: booking.requestId, status: "CONFIRMED" });
  }
}

// Step 1: get a payment order (real Razorpay, or a clearly-labelled test order)
router.post("/:id/pay/order", ...riderOnly, wrap(async (req, res) => {
  try {
    await expireUnpaidBookings();
    const b = await loadOwn(req);
    if (b.status !== "PENDING_PAYMENT") throw new HttpError(409, `This booking is ${b.status.toLowerCase().replace("_", " ")}`);
    if (b.payment?.status === "PAID") throw new HttpError(409, "Already paid");
    if (b.payment) return res.json(orderResponse(b.payment)); // retry reuses the same order

    const amount = toPaise(b.amount);
    let provider, orderId;
    if (paymentsConfigured()) {
      provider = "RAZORPAY";
      orderId = (await createOrder(amount, b.id)).id;
    } else if (simulatedAllowed()) {
      provider = "SIMULATED";
      orderId = `sim_${randomUUID()}`;
    } else {
      throw new HttpError(503, "Payments are not configured");
    }
    const { platformFee, driverPayout } = splitAmount(amount);
    try {
      const payment = await prisma.payment.create({
        data: { bookingId: b.id, provider, orderId, amount, platformFee, driverPayout },
      });
      res.status(201).json(orderResponse(payment));
    } catch (err) {
      if (err.code !== "P2002") throw err; // two clicks raced: use the order that won
      res.json(orderResponse(await prisma.payment.findUnique({ where: { bookingId: b.id } })));
    }
  } catch (err) {
    sendHttpError(res, err);
  }
}));

// Step 2a: verify a real Razorpay payment on the server
router.post("/:id/pay/verify", ...riderOnly, wrap(async (req, res) => {
  const parsed = z.object({ orderId: z.string().min(1), paymentId: z.string().min(1), signature: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { orderId, paymentId, signature } = parsed.data;
  try {
    const b = await loadOwn(req);
    if (!b.payment || b.payment.orderId !== orderId || b.payment.provider !== "RAZORPAY") {
      throw new HttpError(400, "Order does not belong to this booking");
    }
    if (b.payment.status === "PAID") return res.json({ booking: b });
    if (!verifySignature(orderId, paymentId, signature)) {
      await prisma.payment.updateMany({ where: { id: b.payment.id, status: "PENDING" }, data: { status: "FAILED" } });
      throw new HttpError(400, "Payment verification failed");
    }
    await confirmPaid(b, b.payment, { paymentId, method: await fetchPaymentMethod(paymentId) });
    res.json({ booking: await prisma.booking.findUnique({ where: { id: b.id }, include: bookingInclude }) });
  } catch (err) {
    sendHttpError(res, err);
  }
}));

// Step 2b: test payment. Only works when Razorpay is NOT configured; no money moves.
router.post("/:id/pay/simulate", ...riderOnly, wrap(async (req, res) => {
  try {
    if (!simulatedAllowed()) throw new HttpError(403, "Test payments are not available");
    await expireUnpaidBookings();
    const b = await loadOwn(req);
    if (b.status !== "PENDING_PAYMENT") throw new HttpError(409, `This booking is ${b.status.toLowerCase().replace("_", " ")}`);
    if (!b.payment || b.payment.provider !== "SIMULATED") throw new HttpError(400, "Start a test payment first");
    if (b.payment.status !== "PAID") {
      await confirmPaid(b, b.payment, { paymentId: `sim_pay_${randomUUID()}`, method: "simulated" });
    }
    res.json({ booking: await prisma.booking.findUnique({ where: { id: b.id }, include: bookingInclude }) });
  } catch (err) {
    sendHttpError(res, err);
  }
}));

// Rider cancels an unpaid or paid booking. Repeating the call changes nothing.
router.post("/:id/cancel", ...riderOnly, wrap(async (req, res) => {
  const parsed = z.object({ reason: z.string().trim().max(200).optional() }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const b = await loadOwn(req);
    if (b.status === "CANCELLED") return res.json({ booking: b, cancelPreview: cancelPreview(b) });
    if (!["PENDING_PAYMENT", "CONFIRMED"].includes(b.status)) throw new HttpError(409, `A ${b.status.toLowerCase().replace("_", " ")} booking cannot be cancelled`);
    if (b.postedRide.status !== "OPEN" || b.postedRide.departureAt <= new Date()) {
      throw new HttpError(409, "This ride has already departed");
    }

    const refundPercent = refundPercentFor("RIDER", b.postedRide.departureAt);
    const result = await prisma.$transaction((tx) =>
      cancelBookingInTx(tx, b, { by: "RIDER", reason: parsed.data.reason || null, refundPercent })
    );
    if (result.refundPaymentId) await runRefund(result.refundPaymentId);
    if (result.changed) {
      await notify(b.postedRide.driver.userId, "BOOKING_CANCELLED", "Rider cancelled", `A rider cancelled their ${b.seats} seat(s) on your ride to ${b.postedRide.dropAddress}.`, { bookingId: b.id });
      emitToUser(b.postedRide.driver.userId, "request:updated", { requestId: b.requestId, status: "CANCELLED" });
    }
    const updated = await prisma.booking.findUnique({ where: { id: b.id }, include: bookingInclude });
    res.json({ booking: updated, refundPercent });
  } catch (err) {
    sendHttpError(res, err);
  }
}));

router.get("/mine", ...riderOnly, wrap(async (req, res) => {
  await expireUnpaidBookings();
  await retryPendingRefunds({ booking: { riderId: req.user.id } });
  const bookings = await prisma.booking.findMany({
    where: { riderId: req.user.id },
    include: bookingInclude,
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  res.json({ bookings: bookings.map((b) => ({ ...b, cancelPreview: cancelPreview(b) })) });
}));

export default router;
