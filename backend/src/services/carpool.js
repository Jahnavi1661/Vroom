import { prisma } from "../db.js";
import { expireUnpaidBookings } from "./bookings.js";

export const seatsAvailable = (ride) => ride.totalSeats - ride.seatsReserved;

// Requests nobody answered before departure can no longer be accepted
export async function expireStaleRequests() {
  await prisma.rideRequest.updateMany({
    where: { status: "PENDING", postedRide: { departureAt: { lte: new Date() } } },
    data: { status: "EXPIRED" },
  });
  await expireUnpaidBookings();
}

export const rideInclude = {
  driver: { include: { user: { select: { name: true, photoUrl: true } }, vehicle: true } },
};

// Rating and completed-ride count per driver (from on-demand ride ratings)
export async function driverSummaries(driverIds) {
  if (driverIds.length === 0) return new Map();
  const [ratings, completed] = await Promise.all([
    prisma.ride.groupBy({
      by: ["driverId"],
      where: { driverId: { in: driverIds }, rating: { not: null } },
      _avg: { rating: true },
      _count: { rating: true },
    }),
    prisma.ride.groupBy({
      by: ["driverId"],
      where: { driverId: { in: driverIds }, status: "COMPLETED" },
      _count: true,
    }),
  ]);
  const out = new Map();
  for (const id of driverIds) {
    const r = ratings.find((x) => x.driverId === id);
    out.set(id, {
      rating: r ? Math.round(r._avg.rating * 10) / 10 : null,
      ratingCount: r?._count.rating ?? 0,
      completedRides: completed.find((x) => x.driverId === id)?._count ?? 0,
    });
  }
  return out;
}

// Shape sent to clients: hides internals, adds derived fields
export function presentRide(ride, summaries) {
  const { driver, ...rest } = ride;
  return {
    ...rest,
    seatsAvailable: seatsAvailable(ride),
    driver: {
      id: driver.id,
      name: driver.user.name,
      photoUrl: driver.user.photoUrl,
      verified: false, // no verification process exists yet
      vehicle: driver.vehicle && {
        type: driver.vehicle.type,
        model: driver.vehicle.model,
        plateNumber: driver.vehicle.plateNumber,
      },
      ...(summaries?.get(driver.id) ?? {}),
    },
  };
}

// Used to abort a transaction with a specific HTTP answer
export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const sendHttpError = (res, err) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
  if (err?.code === "P2034") return res.status(409).json({ error: "Busy, please try again" });
  throw err;
};
