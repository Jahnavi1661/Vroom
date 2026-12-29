// Cancellation and payment rules for carpool bookings. Change these numbers to change the policy;
// the text shown to riders is generated from them, so the two can never disagree.
export const policy = {
  // Minutes a rider has to pay after the driver accepts (the seat is held meanwhile)
  paymentWindowMinutes: 30,
  // Rider cancels at least this many hours before departure: full refund
  freeCancellationHours: 2,
  // Refund when a rider cancels later than that. 100 means Vroom charges no cancellation fee.
  // Set a lower number only if Vroom decides to charge one.
  lateCancellationRefundPercent: 100,
  // Driver cancels a ride: every rider who paid is refunded in full
  driverCancellationRefundPercent: 100,
};

export function refundPercentFor(by, departureAt, now = new Date()) {
  if (by === "DRIVER") return policy.driverCancellationRefundPercent;
  const hoursLeft = (departureAt.getTime() - now.getTime()) / 3600000;
  return hoursLeft >= policy.freeCancellationHours ? 100 : policy.lateCancellationRefundPercent;
}

export function policyText() {
  const lines = [
    `Pay within ${policy.paymentWindowMinutes} minutes of the driver accepting, or the seat is released.`,
    `Cancel at least ${policy.freeCancellationHours} hours before departure for a full refund.`,
  ];
  lines.push(
    policy.lateCancellationRefundPercent === 100
      ? "Cancelling later is also refunded in full. Vroom charges no cancellation fee."
      : `Cancelling later refunds ${policy.lateCancellationRefundPercent}% of the fare.`
  );
  lines.push("If the driver cancels, you are refunded in full.");
  return lines;
}
