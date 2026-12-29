import { prisma } from "../db.js";
import { verifyWebhook } from "../services/payments.js";
import { notify } from "../services/notifications.js";

// Razorpay confirms refunds here. Mounted with a raw body parser so the signature can be checked.
export async function razorpayWebhook(req, res) {
  const raw = req.body; // Buffer
  if (!verifyWebhook(raw, req.headers["x-razorpay-signature"])) {
    return res.status(400).json({ error: "Invalid signature" });
  }
  let event;
  try {
    event = JSON.parse(raw.toString("utf8"));
  } catch {
    return res.status(400).json({ error: "Invalid JSON" });
  }

  try {
    const refund = event.payload?.refund?.entity;
    if (refund?.id && (event.event === "refund.processed" || event.event === "refund.failed")) {
      const payment = await prisma.payment.findFirst({
        where: { refundId: refund.id },
        include: { booking: true },
      });
      if (payment && payment.status === "REFUND_PENDING") {
        if (event.event === "refund.processed") {
          await prisma.payment.updateMany({
            where: { id: payment.id, status: "REFUND_PENDING" },
            data: { status: "REFUNDED", refundedAt: new Date() },
          });
          if (payment.booking) {
            await notify(payment.booking.riderId, "REFUND_PROCESSED", "Refund processed", `₹${(payment.refundAmount / 100).toFixed(2)} was refunded.`, { bookingId: payment.bookingId });
          }
        } else {
          // Let the next retry resubmit it
          await prisma.payment.updateMany({ where: { id: payment.id, status: "REFUND_PENDING" }, data: { refundId: null } });
        }
      }
    }
    res.json({ ok: true });
  } catch (err) {
    console.error("webhook error", err);
    res.status(500).json({ error: "Webhook failed" }); // Razorpay will retry
  }
}
