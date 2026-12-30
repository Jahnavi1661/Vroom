export type Seat = "PENDING" | "ACCEPTED" | "CONFIRMED" | "REJECTED" | "CANCELLED" | "EXPIRED";

export type PaymentState = "PENDING" | "PAID" | "FAILED" | "REFUND_PENDING" | "REFUNDED";

export type Booking = {
  id: string;
  status: "PENDING_PAYMENT" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  amount: number;
  paymentDueAt: string;
  cancelledBy?: string | null;
  cancellationReason?: string | null;
  payment?: { status: PaymentState; provider: string; refundAmount?: number | null } | null;
  cancelPreview?: { paid: boolean; refundPercent: number; refundAmount: number };
};

export type PostedRide = {
  id: string;
  status: "OPEN" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  rideType: "IMMEDIATE" | "SCHEDULED";
  pickupAddress: string;
  dropAddress: string;
  pickupLat: number;
  pickupLng: number;
  dropLat: number;
  dropLng: number;
  distanceKm: number;
  departureAt: string;
  vehicleType: string;
  totalSeats: number;
  seatsReserved: number;
  seatsAvailable: number;
  pricePerSeat: number;
  notes?: string | null;
  pickupInstructions?: string | null;
  cancellationReason?: string | null;
  driver: {
    id: string;
    name: string;
    rating?: number | null;
    ratingCount?: number;
    completedRides?: number;
    vehicle: { type: string; model: string; plateNumber: string } | null;
  };
};

export type SearchResult = PostedRide & {
  match: { pickupOffRouteKm: number; dropOffRouteKm: number; walkToPickupKm: number; requiresWalk: boolean };
  totalFare: number;
  myRequestStatus: Seat | null;
};

export type RideRequest = {
  id: string;
  postedRideId: string;
  seats: number;
  status: Seat;
  totalFare: number;
  note?: string | null;
  createdAt: string;
  rider?: { name: string };
  booking?: Booking | null;
};

export const vehicleLabel: Record<string, string> = {
  BIKE: "Bike",
  SCOOTER: "Scooter",
  PREMIUM_MOTO: "Sports Bike",
  CAR: "Car",
};

export const requestBadge: Record<Seat, string> = {
  PENDING: "bg-violet-soft text-ink",
  ACCEPTED: "bg-lime-soft text-ink",
  CONFIRMED: "bg-lime text-ink",
  REJECTED: "bg-red-50 text-red-600",
  CANCELLED: "bg-cloud text-graphite",
  EXPIRED: "bg-cloud text-graphite",
};

export const formatDeparture = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

// "2026-12-24" + "09:30" in the user's own timezone -> ISO string
export const toIso = (date: string, time: string) => new Date(`${date}T${time}`).toISOString();

export const todayInput = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};

const pad = (n: number) => String(n).padStart(2, "0");

// A departure that is valid right away: the next quarter hour at least 30 minutes from now,
// in the user's own timezone. It can fall on tomorrow, so the date is returned too.
export function defaultDeparture() {
  const d = new Date(Date.now() + 30 * 60 * 1000);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

// Posted rides must leave at least this long from now (the server enforces the same rule)
export const MIN_LEAD_MINUTES = 10;
