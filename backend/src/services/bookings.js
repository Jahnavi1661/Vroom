import { prisma } from "../db.js";
import { notify } from "./notifications.js";
import { refundPayment } from "./payments.js";
import { refundPercentFor } from "../config/policy.js";

const OPEN_BOOKING = ["PENDING_PAYMENT", "CONFIRMED"];

/**
 * Cancel a booking inside a transaction. Only the call that actually flips the status
 * releases the seats or starts a refund, so repeating a cancellation changes nothing.
 */
export async function cancelBookingInTx(tx, booking, { by, reason, refundPercent }) {
  const now = new Date();
  const flipped = await tx.booking.updateMany({
    where: { id: booking.id, status: { in: OPEN_BOOKING } },
    data: { status: "CANCELLED", cancelledAt: now, cancelledBy: by ?? null, cancellationReason: reason ?? null },
  });
  if (flipped.count === 0) return { changed: false, refundPaymentId: null };

  await tx.rideRequest.updateMany({
    where: { id: booking.requestId, status: { in: ["ACCEPTED", "CONFIRMED"] } },
    data: { status: by ? "CANCELLED" : "EXPIRED", cancelledAt: now },
  });
  await tx.postedRide.updateMany({
    where: { id: booking.postedRideId, seatsReserved: { gte: booking.seats } },
    data: { seatsReserved: { decrement: booking.seats } },
  });

  let refundPaymentId = null;
  const payment = await tx.payment.findUnique({ where: { bookingId: booking.id } });
  if (payment?.status === "PAID") {
    const refundAmount = Math.round((payment.amount * (refundPercent ?? 100)) / 100);
    if (refundAmount > 0) {
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: "REFUND_PENDING", refundAmount, refundRequestedAt: now },
      });
      refundPaymentId = payment.id;
    }
  }
  return { changed: true, refundPaymentId };
}

/**
 * Send a pending refund to the provider. Safe to call repeatedly: the first caller claims it.
 * Simulated payments refund instantly; real ones stay REFUND_PENDING until the provider confirms.
 */
export async function runRefund(paymentId) {
  const p = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!p || p.status !== "REFUND_PENDING" || p.refundId) return p;

  if (p.provider === "SIMULATED") {
    await prisma.payment.updateMany({
      where: { id: p.id, status: "REFUND_PENDING", refundId: null },
      data: { status: "REFUNDED", refundId: `sim_refund_${p.id}`, refundedAt: new Date() },
    });
    return prisma.payment.findUnique({ where: { id: p.id } });
  }

  // Claim first, so two concurrent callers cannot both refund
  const claim = await prisma.payment.updateMany({
    where: { id: p.id, status: "REFUND_PENDING", refundId: null },
    data: { refundId: "submitting" },
  });
  if (claim.count === 0) return p;
  try {
    const refund = await refundPayment(p.paymentId, p.refundAmount, { bookingId: p.bookingId ?? "" });
    await prisma.payment.update({
      where: { id: p.id },
      data: {
        refundId: refund.id,
        ...(refund.status === "processed" && { status: "REFUNDED", refundedAt: new Date() }),
      },
    });
  } catch (err) {
    console.error("refund failed, will retry", err);
    await prisma.payment.update({ where: { id: p.id }, data: { refundId: null } });
  }
  return prisma.payment.findUnique({ where: { id: p.id } });
}

// Retry refunds that never reached the provider (e.g. it was down at the time)
export async function retryPendingRefunds(where = {}) {
  const pending = await prisma.payment.findMany({
    where: { status: "REFUND_PENDING", refundId: null, ...where },
    select: { id: true },
    take: 20,
  });
  for (const p of pending) await runRefund(p.id);
}

/** Release seats held by bookings nobody paid for in time (or whose ride already left). */
export async function expireUnpaidBookings() {
  const now = new Date();
  const due = await prisma.booking.findMany({
    where: {
      status: "PENDING_PAYMENT",
      OR: [{ paymentDueAt: { lte: now } }, { postedRide: { departureAt: { lte: now } } }],
    },
    include: { postedRide: { include: { driver: true } } },
    take: 50,
  });
  for (const b of due) {
    const result = await prisma.$transaction((tx) =>
      cancelBookingInTx(tx, b, { by: null, reason: "Payment was not completed in time", refundPercent: 100 })
    );
    if (!result.changed) continue;
    await notify(b.riderId, "BOOKING_EXPIRED", "Seat released", "You did not pay in time, so the seat was released.", { bookingId: b.id });
    await notify(b.postedRide.driver.userId, "BOOKING_EXPIRED", "Rider did not pay", "A rider did not pay in time. Their seat is open again.", { bookingId: b.id });
  }
}

export { refundPercentFor };
