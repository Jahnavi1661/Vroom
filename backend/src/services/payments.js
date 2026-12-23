import crypto from "crypto";
import Razorpay from "razorpay";
import { PLATFORM_FEE_RATE } from "../config/pricing.js";

let client;

export const paymentsConfigured = () =>
  Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);

// Created lazily so the server still starts when no keys are set
function razorpay() {
  client ??= new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });
  return client;
}

export const toPaise = (rupees) => Math.round(rupees * 100);

export function splitAmount(amountPaise) {
  const platformFee = Math.round(amountPaise * PLATFORM_FEE_RATE);
  return { platformFee, driverPayout: amountPaise - platformFee };
}

export function createOrder(amountPaise, rideId) {
  return razorpay().orders.create({
    amount: amountPaise,
    currency: "INR",
    receipt: `ride_${rideId}`.slice(0, 40),
    notes: { rideId },
  });
}

// Razorpay signs "orderId|paymentId" with the key secret
export function verifySignature(orderId, paymentId, signature) {
  const expected = crypto
    .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function fetchPaymentMethod(paymentId) {
  try {
    return (await razorpay().payments.fetch(paymentId)).method ?? null;
  } catch {
    return null;
  }
}

// Ask Razorpay to refund (part of) a captured payment. Returns the refund entity.
export function refundPayment(paymentId, amountPaise, notes = {}) {
  return razorpay().payments.refund(paymentId, { amount: amountPaise, speed: "normal", notes });
}

// Razorpay signs the raw webhook body with the webhook secret
export function verifyWebhook(rawBody, signature) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || !signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Test payments with no real money. Never allowed in production unless explicitly enabled.
export const simulatedAllowed = () =>
  !paymentsConfigured() && (process.env.NODE_ENV !== "production" || process.env.ALLOW_SIMULATED_PAYMENTS === "true");
