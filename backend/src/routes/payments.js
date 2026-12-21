import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { wrap } from "../utils/wrap.js";
import {
  paymentsConfigured,
  toPaise,
  splitAmount,
  createOrder,
  verifySignature,
  fetchPaymentMethod,
} from "../services/payments.js";

const router = Router();
const riderOnly = [requireAuth, requireRole("RIDER")];

const verifySchema = z.object({
  orderId: z.string().min(1),
  paymentId: z.string().min(1),
  signature: z.string().min(1),
});

async function ownCompletedRide(req, res) {
  const ride = await prisma.ride.findUnique({ where: { id: req.params.id }, include: { payment: true } });
  if (!ride || ride.riderId !== req.user.id) {
    res.status(404).json({ error: "Ride not found" });
    return null;
  }
  if (ride.status !== "COMPLETED") {
    res.status(400).json({ error: "You can pay once the ride is completed" });
    return null;
  }
  return ride;
}

// Step 1: rider asks for a Razorpay order for a completed ride
router.post("/:id/pay/order", ...riderOnly, wrap(async (req, res) => {
  if (!paymentsConfigured()) return res.status(503).json({ error: "Payments are not configured" });
  const ride = await ownCompletedRide(req, res);
  if (!ride) return;
  if (ride.payment?.status === "PAID") return res.status(409).json({ error: "Ride already paid" });

  // Reuse the existing pending order so a retry never creates a second charge
  if (ride.payment) {
    return res.json({
      orderId: ride.payment.orderId,
      amount: ride.payment.amount,
      currency: "INR",
      keyId: process.env.RAZORPAY_KEY_ID,
    });
  }

  const amount = toPaise(ride.fareEstimate);
  const order = await createOrder(amount, ride.id);
  const { platformFee, driverPayout } = splitAmount(amount);
  try {
    await prisma.payment.create({
      data: { rideId: ride.id, orderId: order.id, amount, platformFee, driverPayout },
    });
  } catch (err) {
    // Two requests raced: the other one saved its order first, so use that
    if (err.code !== "P2002") throw err;
    const existing = await prisma.payment.findUnique({ where: { rideId: ride.id } });
    return res.json({
      orderId: existing.orderId,
      amount: existing.amount,
      currency: "INR",
      keyId: process.env.RAZORPAY_KEY_ID,
    });
  }
  res.status(201).json({ orderId: order.id, amount, currency: "INR", keyId: process.env.RAZORPAY_KEY_ID });
}));

// Step 2: after Razorpay Checkout succeeds, the frontend sends the signed result
router.post("/:id/pay/verify", ...riderOnly, wrap(async (req, res) => {
  if (!paymentsConfigured()) return res.status(503).json({ error: "Payments are not configured" });
  const parsed = verifySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { orderId, paymentId, signature } = parsed.data;

  const ride = await ownCompletedRide(req, res);
  if (!ride) return;
  if (!ride.payment || ride.payment.orderId !== orderId) {
    return res.status(400).json({ error: "Order does not belong to this ride" });
  }
  if (ride.payment.status === "PAID") return res.json({ payment: ride.payment });

  if (!verifySignature(orderId, paymentId, signature)) {
    await prisma.payment.updateMany({ where: { id: ride.payment.id, status: "PENDING" }, data: { status: "FAILED" } });
    return res.status(400).json({ error: "Payment verification failed" });
  }

  const method = await fetchPaymentMethod(paymentId);
  // Only one request can flip it from unpaid to PAID
  const result = await prisma.payment.updateMany({
    where: { id: ride.payment.id, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "PAID", paymentId, method, completedAt: new Date() },
  });
  if (result.count > 0) {
    await prisma.ride.update({ where: { id: ride.id }, data: { payoutStatus: "PENDING" } });
  }
  const payment = await prisma.payment.findUnique({ where: { rideId: ride.id } });
  res.json({ payment });
}));

// Current payment state for a ride (rider or assigned driver)
router.get("/:id/payment", requireAuth, wrap(async (req, res) => {
  const ride = await prisma.ride.findUnique({
    where: { id: req.params.id },
    include: { payment: true, driver: true },
  });
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  if (ride.riderId !== req.user.id && ride.driver?.userId !== req.user.id) {
    return res.status(403).json({ error: "Forbidden" });
  }
  res.json({ payment: ride.payment });
}));

export default router;
