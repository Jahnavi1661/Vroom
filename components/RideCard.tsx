import { Star } from "lucide-react";

export type HistoryRide = {
  id: string;
  status: string;
  pickupAddress: string;
  dropAddress: string;
  distanceKm: number;
  fareEstimate: number;
  vehicleType: string;
  createdAt: string;
  rating?: number | null;
  feedback?: string | null;
  tipAmount?: number | null;
  cancellationReason?: string | null;
  cancelledBy?: string | null;
  rider?: { name: string } | null;
  driver?: { user: { name: string } } | null;
};

const badge: Record<string, string> = {
  COMPLETED: "bg-lime-soft text-ink",
  CANCELLED: "bg-red-50 text-red-600",
};

const vehicleLabel: Record<string, string> = {
  BIKE: "Bike",
  SCOOTER: "Scooter",
  PREMIUM_MOTO: "Sports Bike",
};

export default function RideCard({ ride, viewerIsRider }: { ride: HistoryRide; viewerIsRider: boolean }) {
  const other = viewerIsRider ? ride.driver?.user.name : ride.rider?.name;
  const date = new Date(ride.createdAt).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

  return (
    <div className="rounded-2xl border border-cloudline bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-graphite">
            {date} · {vehicleLabel[ride.vehicleType] ?? ride.vehicleType}
          </p>
          <p className="mt-1 text-sm font-medium text-ink">{ride.pickupAddress}</p>
          <p className="text-sm text-graphite">→ {ride.dropAddress}</p>
        </div>
        <div className="text-right">
          <p className="font-display font-semibold text-ink">₹{ride.fareEstimate}</p>
          <span
            className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              badge[ride.status] ?? "bg-violet-soft text-ink"
            }`}
          >
            {ride.status === "STARTED" ? "ON TRIP" : ride.status}
          </span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-graphite">
        <span>{ride.distanceKm} km</span>
        {other && <span>{viewerIsRider ? "Driver" : "Rider"}: {other}</span>}
        {ride.rating != null && (
          <span className="flex items-center gap-1 text-ink">
            <Star size={12} className="fill-ink text-ink" />
            {ride.rating}
          </span>
        )}
        {!!ride.tipAmount && <span>Tip ₹{ride.tipAmount}</span>}
      </div>

      {ride.feedback && <p className="mt-2 text-xs italic text-graphite">“{ride.feedback}”</p>}
      {ride.status === "CANCELLED" && (
        <p className="mt-2 text-xs text-graphite">
          Cancelled by {ride.cancelledBy === "DRIVER" ? "driver" : "rider"}
          {ride.cancellationReason ? ` · ${ride.cancellationReason}` : ""}
        </p>
      )}
    </div>
  );
}
