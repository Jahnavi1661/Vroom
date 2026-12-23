
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import VehicleSelector from "@/components/VehicleSelector";
import BikeIllustration from "@/components/BikeIllustration";
import DriverCard from "@/components/DriverCard";
import StatusStepper from "@/components/StatusStepper";
import { vehicleTypes, VehicleType } from "@/lib/mockData";
import { apiRequest, getToken } from "@/lib/api";
import { getSocket } from "@/lib/socket";
import { geocodeAddress } from "@/lib/geocode";
import { ArrowUpDown, ArrowLeft, MapPin, Star } from "lucide-react";

type RazorpayResponse = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (r: { error?: { description?: string } }) => void) => void;
    };
  }
}

function loadCheckoutScript() {
  return new Promise<boolean>((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

type Stage = "search" | "vehicle" | "matching";

const ACTIVE = ["REQUESTED", "ACCEPTED", "ARRIVED", "STARTED"];
const steps = ["Driver on the way", "Driver arrived", "On trip"];
const stepIndex: Record<string, number> = { ACCEPTED: 0, ARRIVED: 1, STARTED: 2 };
const cancelReasons = ["Changed my plans", "Driver is taking too long", "Wrong pickup location", "Other"];

function distanceKmBetween(a: Point, b: Point) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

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
  pickupLat: number;
  pickupLng: number;
  pickupAddress: string;
  dropAddress: string;
  rating?: number | null;
  payment?: { status: string } | null;
  tipAmount?: number | null;
  cancellationReason?: string | null;
  cancelledBy?: string | null;
  driver?: {
    user: { name: string };
    vehicle: { model: string; plateNumber: string } | null;
  } | null;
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

  const [driverPos, setDriverPos] = useState<Point | null>(null);
  const [cancelReason, setCancelReason] = useState(cancelReasons[0]);
  const [stars, setStars] = useState(0);
  const [tip, setTip] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [rated, setRated] = useState(false);
  const [paid, setPaid] = useState(false);
  const [signedIn, setSignedIn] = useState(true);
  const preferred = useRef<VehicleType["id"] | null>(null);
  const rideId = ride?.id;
  const rideActive = !!ride && ACTIVE.includes(ride.status);
  const prevStatus = useRef<string | undefined>(undefined);

  const refreshRide = useCallback(async (id: string) => {
    try {
      const result = await apiRequest<{ ride: Ride }>(`/rides/${id}`);
      setRide(result.ride);
    } catch {
      /* keep the last known state */
    }
  }, []);

  // Home page cards link here with ?vehicle=bike|scooter|premium
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("pickup")) setPickup(q.get("pickup")!);
    if (q.get("drop")) setDrop(q.get("drop")!);
    const v = q.get("vehicle");
    if (v === "bike" || v === "scooter" || v === "premium") preferred.current = v;
  }, []);

  // Resume an in-progress ride after a page refresh
  useEffect(() => {
    if (!getToken()) {
      setSignedIn(false);
      return;
    }
    apiRequest<{ ride: Ride | null }>("/rides/me/active")
      .then(({ ride }) => {
        if (ride) {
          setRide(ride);
          setStage("matching");
        }
      })
      .catch(() => {});
  }, []);

  // Live updates over the socket, with a slow poll as a safety net
  useEffect(() => {
    const token = getToken();
    if (!rideId || !rideActive || !token) return;
    const socket = getSocket(token);
    const join = () => socket.emit("join:ride", rideId);
    const onChange = () => refreshRide(rideId);
    const onLocation = (d: { rideId: string; lat: number; lng: number }) => {
      if (d.rideId === rideId) setDriverPos({ lat: d.lat, lng: d.lng });
    };

    join();
    socket.on("connect", join); // re-join after a reconnect
    socket.on("ride:status", onChange);
    socket.on("ride:driverAssigned", onChange);
    socket.on("ride:cancelled", onChange);
    socket.on("ride:location", onLocation);
    const poll = setInterval(onChange, 15000);

    return () => {
      socket.off("connect", join);
      socket.off("ride:status", onChange);
      socket.off("ride:driverAssigned", onChange);
      socket.off("ride:cancelled", onChange);
      socket.off("ride:location", onLocation);
      clearInterval(poll);
    };
  }, [rideId, rideActive, refreshRide]);

  // Forget the driver position once the ride is over
  useEffect(() => {
    if (prevStatus.current !== ride?.status && ride && !ACTIVE.includes(ride.status)) {
      setDriverPos(null);
    }
    prevStatus.current = ride?.status;
  }, [ride]);

  const cancelRide = async () => {
    if (!ride) return;
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<{ ride: Ride }>(`/rides/${ride.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "CANCELLED", reason: cancelReason }),
      });
      setRide(result.ride);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel the ride.");
      refreshRide(ride.id);
    } finally {
      setLoading(false);
    }
  };

  // Check whether a completed ride was already paid (e.g. after a refresh)
  useEffect(() => {
    if (ride?.status !== "COMPLETED") return;
    apiRequest<{ payment: { status: string } | null }>(`/rides/${ride.id}/payment`)
      .then(({ payment }) => setPaid(payment?.status === "PAID"))
      .catch(() => {});
  }, [ride?.id, ride?.status]);

  const payNow = async () => {
    if (!ride) return;
    setLoading(true);
    setError("");
    try {
      if (!(await loadCheckoutScript()) || !window.Razorpay) {
        throw new Error("Could not load the payment window. Check your connection.");
      }
      const order = await apiRequest<{ orderId: string; amount: number; currency: string; keyId: string }>(
        `/rides/${ride.id}/pay/order`,
        { method: "POST" }
      );
      const rideId = ride.id;
      const checkout = new window.Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amount,
        currency: order.currency,
        name: "Vroom",
        description: `Ride ${rideId.slice(0, 8)}`,
        theme: { color: "#7C6FF0" },
        handler: async (r: RazorpayResponse) => {
          try {
            await apiRequest(`/rides/${rideId}/pay/verify`, {
              method: "POST",
              body: JSON.stringify({
                orderId: r.razorpay_order_id,
                paymentId: r.razorpay_payment_id,
                signature: r.razorpay_signature,
              }),
            });
            setPaid(true);
          } catch (err) {
            setError(err instanceof Error ? err.message : "Payment could not be verified.");
          } finally {
            setLoading(false);
          }
        },
        modal: { ondismiss: () => setLoading(false) },
      });
      checkout.on("payment.failed", (resp) => {
        setError(resp.error?.description ?? "Payment failed. Please try again.");
        setLoading(false);
      });
      checkout.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start payment.");
      setLoading(false);
    }
  };

  const submitRating = async () => {
    if (!ride || stars < 1) return;
    setLoading(true);
    setError("");
    try {
      await apiRequest(`/rides/${ride.id}/rate`, {
        method: "POST",
        body: JSON.stringify({ rating: stars, ...(feedback.trim() && { feedback: feedback.trim() }) }),
      });
      if (tip > 0) {
        await apiRequest(`/rides/${ride.id}/tip`, {
          method: "POST",
          body: JSON.stringify({ amount: tip }),
        });
      }
      setRated(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit your rating.");
    } finally {
      setLoading(false);
    }
  };

  const resetBooking = () => {
    setStage("search");
    setVehicleId(null);
    setRide(null);
    setFareOptions([]);
    setDistanceKm(0);
    setDriverPos(null);
    setStars(0);
    setTip(0);
    setFeedback("");
    setRated(false);
    setPaid(false);
    setError("");
  };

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
      setVehicleId(preferred.current);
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
            <div className="py-4">
              {/* Waiting for a driver */}
              {ride.status === "REQUESTED" && (
                <div className="flex flex-col items-center text-center">
                  <div className="relative flex h-24 w-24 items-center justify-center">
                    <span className="absolute inset-0 animate-ping rounded-full bg-lime/40" />
                    <span className="flex h-16 w-16 items-center justify-center rounded-full bg-violet text-white">
                      <BikeIllustration variant="bike" className="h-9 w-14" />
                    </span>
                  </div>
                  <p className="mt-6 font-display text-lg font-semibold text-ink">
                    Finding you a driver…
                  </p>
                  <p className="mt-1 text-sm text-graphite">
                    {ride.pickupAddress} → {ride.dropAddress}
                  </p>
                </div>
              )}

              {/* Driver assigned, on the way or on trip */}
              {ride.status in stepIndex && ride.status !== "REQUESTED" && (
                <div>
                  <p className="font-display text-lg font-semibold text-ink">
                    {ride.status === "ACCEPTED" && "Your driver is on the way"}
                    {ride.status === "ARRIVED" && "Your driver has arrived"}
                    {ride.status === "STARTED" && "Enjoy your ride"}
                  </p>
                  <div className="mt-4">
                    <StatusStepper steps={steps} currentIndex={stepIndex[ride.status]} />
                  </div>
                  {ride.driver && (
                    <div className="mt-5">
                      <DriverCard
                        name={ride.driver.user.name}
                        vehicle={ride.driver.vehicle?.model ?? "Bike"}
                        plate={ride.driver.vehicle?.plateNumber ?? ""}
                        etaLabel={
                          driverPos && ride.status === "ACCEPTED"
                            ? `${distanceKmBetween(driverPos, { lat: ride.pickupLat, lng: ride.pickupLng }).toFixed(1)} km away`
                            : ""
                        }
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Ride details */}
              {ACTIVE.includes(ride.status) && (
                <div className="mt-5 rounded-2xl bg-lime-soft p-4 text-left text-sm">
                  <p>{ride.pickupAddress} → {ride.dropAddress}</p>
                  <p className="mt-2 text-graphite">
                    {ride.distanceKm} km · ₹{ride.fareEstimate}
                  </p>
                </div>
              )}

              {/* Cancel (not once the trip has started) */}
              {["REQUESTED", "ACCEPTED", "ARRIVED"].includes(ride.status) && (
                <div className="mt-5">
                  <select
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    className="w-full rounded-xl border border-cloudline bg-white px-3 py-2.5 text-sm text-ink"
                  >
                    {cancelReasons.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                  <button
                    onClick={cancelRide}
                    disabled={loading}
                    className="mt-3 w-full rounded-full border border-cloudline py-3 text-sm font-medium text-ink disabled:opacity-50"
                  >
                    {loading ? "Cancelling..." : "Cancel ride"}
                  </button>
                </div>
              )}

              {/* Completed: rate + tip */}
              {ride.status === "COMPLETED" && (
                <div className="text-center">
                  <p className="font-display text-lg font-semibold text-ink">You've arrived</p>
                  <p className="mt-1 text-sm text-graphite">Total fare ₹{ride.fareEstimate}</p>

                  {paid ? (
                    <p className="mt-4 rounded-xl bg-lime-soft p-3 text-sm text-ink">Paid ✓ Thank you!</p>
                  ) : (
                    <button
                      onClick={payNow}
                      disabled={loading}
                      className="mt-4 w-full rounded-full bg-violet py-3.5 text-sm font-medium text-white disabled:opacity-50"
                    >
                      {loading ? "Opening payment..." : `Pay ₹${ride.fareEstimate}`}
                    </button>
                  )}

                  {rated || ride.rating ? (
                    <p className="mt-6 text-sm text-graphite">Thanks for your feedback!</p>
                  ) : (
                    <div className="mt-6">
                      <p className="text-sm text-ink">How was your ride?</p>
                      <div className="mt-2 flex justify-center gap-1">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button key={n} aria-label={`${n} stars`} onClick={() => setStars(n)}>
                            <Star
                              size={28}
                              className={n <= stars ? "fill-ink text-ink" : "text-cloudline"}
                            />
                          </button>
                        ))}
                      </div>
                      <textarea
                        value={feedback}
                        onChange={(e) => setFeedback(e.target.value)}
                        maxLength={500}
                        placeholder="Anything to add? (optional)"
                        className="mt-3 w-full rounded-xl border border-cloudline p-3 text-sm text-ink outline-none"
                      />
                      <div className="mt-3 flex justify-center gap-2">
                        {[0, 10, 20, 50].map((t) => (
                          <button
                            key={t}
                            onClick={() => setTip(t)}
                            className={`rounded-full border px-3 py-1.5 text-xs ${
                              tip === t ? "border-violet bg-violet-soft text-ink" : "border-cloudline text-graphite"
                            }`}
                          >
                            {t === 0 ? "No tip" : `₹${t} tip`}
                          </button>
                        ))}
                      </div>
                      <button
                        onClick={submitRating}
                        disabled={stars < 1 || loading}
                        className="mt-4 w-full rounded-full bg-ink py-3.5 text-sm font-medium text-cloud disabled:opacity-40"
                      >
                        {loading ? "Submitting..." : "Submit"}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Cancelled */}
              {ride.status === "CANCELLED" && (
                <div className="text-center">
                  <p className="font-display text-lg font-semibold text-ink">Ride cancelled</p>
                  <p className="mt-1 text-sm text-graphite">
                    {ride.cancelledBy === "DRIVER" ? "Your driver cancelled" : "You cancelled"}
                    {ride.cancellationReason ? ` · ${ride.cancellationReason}` : ""}
                  </p>
                </div>
              )}

              {!ACTIVE.includes(ride.status) && (
                <button
                  onClick={resetBooking}
                  className="mt-6 w-full rounded-full bg-ink py-3.5 text-sm font-medium text-cloud"
                >
                  Book another ride
                </button>
              )}
            </div>
          )}

          {!signedIn && (
            <p className="mt-4 rounded-xl bg-lime-soft p-3 text-sm text-ink">
              Please <Link href="/login" className="underline">log in</Link> as a rider to book.
            </p>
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
