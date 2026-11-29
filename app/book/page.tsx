
"use client";

import { useState } from "react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import VehicleSelector from "@/components/VehicleSelector";
import BikeIllustration from "@/components/BikeIllustration";
import { vehicleTypes, VehicleType } from "@/lib/mockData";
import { apiRequest } from "@/lib/api";
import { geocodeAddress } from "@/lib/geocode";
import { ArrowUpDown, ArrowLeft, MapPin } from "lucide-react";

type Stage = "search" | "vehicle" | "matching";

type Point = {
  lat: number;
  lng: number;
};

type FareOption = {
  type: string;
  fare: number;
  etaMins: number;
};

type Ride = {
  id: string;
  status: string;
  distanceKm: number;
  fareEstimate: number;
  vehicleType: string;
};

const apiTypes: Record<string, string> = {
  bike: "BIKE",
  scooter: "SCOOTER",
  premium: "PREMIUM_MOTO",
};

export default function BookPage() {
  const [stage, setStage] = useState<Stage>("search");
  const [pickup, setPickup] = useState("Indiranagar 100ft Road");
  const [drop, setDrop] = useState("Koramangala 5th Block");
  const [vehicleId, setVehicleId] = useState<VehicleType["id"] | null>(null);

  const [pickupPoint, setPickupPoint] = useState<Point | null>(null);
  const [dropPoint, setDropPoint] = useState<Point | null>(null);
  const [distanceKm, setDistanceKm] = useState(0);
  const [fareOptions, setFareOptions] = useState<FareOption[]>([]);
  const [ride, setRide] = useState<Ride | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const availableVehicles = vehicleTypes.map((vehicle) => {
    const option = fareOptions.find(
      (item) => item.type === apiTypes[vehicle.id]
    );

    return {
      ...vehicle,
      baseFare: option?.fare ?? 0,
      perKm: 0,
      etaMins: option?.etaMins ?? vehicle.etaMins,
    };
  });

  const vehicle =
    availableVehicles.find((item) => item.id === vehicleId) ?? null;

  const findRides = async () => {
    if (!pickup.trim() || !drop.trim()) {
      setError("Please enter both pickup and drop locations.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const [pickupCoords, dropCoords] = await Promise.all([
        geocodeAddress(`${pickup}, Bengaluru, India`),
        geocodeAddress(`${drop}, Bengaluru, India`),
      ]);

      const result = await apiRequest<{
        distanceKm: number;
        options: FareOption[];
      }>("/fare/estimate", {
        method: "POST",
        body: JSON.stringify({
          pickup: pickupCoords,
          drop: dropCoords,
        }),
      });

      setPickupPoint(pickupCoords);
      setDropPoint(dropCoords);
      setDistanceKm(result.distanceKm);
      setFareOptions(result.options);
      setVehicleId(null);
      setStage("vehicle");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Location search failed.");
    } finally {
      setLoading(false);
    }
  };

  const confirmRide = async () => {
    if (!vehicle || !pickupPoint || !dropPoint) return;

    setLoading(true);
    setError("");

    try {
      const result = await apiRequest<{ ride: Ride }>("/rides", {
        method: "POST",
        body: JSON.stringify({
          pickupAddress: pickup,
          dropAddress: drop,
          pickup: pickupPoint,
          drop: dropPoint,
          vehicleType: apiTypes[vehicle.id],
        }),
      });

      setRide(result.ride);
      setStage("matching");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ride creation failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen">
      <Navbar />

      <div className="mx-auto max-w-md px-6 py-10">
        <div className="phone-frame rounded-[28px] bg-white p-5">

          {stage === "search" && (
            <div>
              <p className="font-display text-xl font-semibold text-ink">
                Let's find<br />your ride
              </p>

              <div className="mt-5 rounded-2xl bg-lime-soft p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex-1">
                    <label className="text-xs text-graphite">Pickup</label>
                    <input
                      value={pickup}
                      onChange={(e) => setPickup(e.target.value)}
                      className="mt-0.5 w-full bg-transparent font-medium text-ink outline-none"
                    />
                  </div>

                  <button
                    aria-label="Swap pickup and drop"
                    onClick={() => {
                      setPickup(drop);
                      setDrop(pickup);
                    }}
                    className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-white text-ink"
                  >
                    <ArrowUpDown size={16} />
                  </button>
                </div>

                <div className="mt-3 border-t border-ink/10 pt-3">
                  <label className="text-xs text-graphite">Drop</label>
                  <input
                    value={drop}
                    onChange={(e) => setDrop(e.target.value)}
                    className="mt-0.5 w-full bg-transparent font-medium text-ink outline-none"
                  />
                </div>
              </div>

              <div className="mt-4 flex items-center gap-2 text-sm text-graphite">
                <MapPin size={15} />
                <span>Enter locations to calculate actual distance</span>
              </div>

              <button
                onClick={findRides}
                disabled={loading}
                className="mt-6 w-full rounded-full bg-ink py-3.5 text-sm font-medium text-cloud disabled:opacity-50"
              >
                {loading ? "Calculating fare..." : "Find rides"}
              </button>
            </div>
          )}

          {stage === "vehicle" && (
            <div>
              <div className="flex items-center gap-3">
                <button
                  aria-label="Back"
                  onClick={() => setStage("search")}
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-cloudline text-ink"
                >
                  <ArrowLeft size={16} />
                </button>

                <p className="font-display text-lg font-semibold text-ink">
                  Choose your ride
                </p>
              </div>

              <p className="mt-1 text-sm text-graphite">
                {pickup} → {drop}
              </p>

              <p className="mt-2 text-sm text-graphite">
                Actual calculated distance: {distanceKm.toFixed(2)} km
              </p>

              <div className="mt-5">
                <VehicleSelector
                  vehicles={availableVehicles}
                  km={0}
                  selected={vehicleId}
                  onSelect={setVehicleId}
                />
              </div>

              <button
                disabled={!vehicle || loading}
                onClick={confirmRide}
                className="mt-6 w-full rounded-full bg-ink py-3.5 text-sm font-medium text-cloud disabled:opacity-40"
              >
                {loading
                  ? "Booking..."
                  : vehicle
                    ? `Confirm ${vehicle.label} · ₹${vehicle.baseFare}`
                    : "Select a vehicle"}
              </button>
            </div>
          )}

          {stage === "matching" && ride && (
            <div className="flex flex-col items-center py-10 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-violet text-white">
                <BikeIllustration variant="bike" className="h-9 w-14" />
              </div>

              <p className="mt-6 font-display text-lg font-semibold text-ink">
                Ride request created!
              </p>

              <p className="mt-2 text-sm text-graphite">
                Your ride has been saved successfully.
              </p>

              <div className="mt-5 w-full rounded-2xl bg-lime-soft p-4 text-left text-sm">
                <p className="break-all">Ride ID: {ride.id}</p>
                <p className="mt-2">Status: {ride.status}</p>
                <p className="mt-2">Distance: {ride.distanceKm} km</p>
                <p className="mt-2">Fare: ₹{ride.fareEstimate}</p>
                <p className="mt-2">Vehicle: {ride.vehicleType}</p>
              </div>

              <p className="mt-4 text-sm text-graphite">
                Waiting for a registered driver to accept your request.
              </p>

              <Link
                href="/book"
                onClick={() => {
                  setStage("search");
                  setVehicleId(null);
                  setRide(null);
                  setFareOptions([]);
                  setDistanceKm(0);
                }}
                className="mt-6 inline-block w-full rounded-full bg-ink py-3.5 text-sm font-medium text-cloud"
              >
                Book another ride
              </Link>
            </div>
          )}

          {error && (
            <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-600">
              {error}
            </p>
          )}

        </div>
      </div>
    </main>
  );
}
