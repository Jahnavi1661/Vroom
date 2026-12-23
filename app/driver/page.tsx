"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import StatusStepper from "@/components/StatusStepper";
import RouteIllustration from "@/components/RouteIllustration";
import BikeIllustration from "@/components/BikeIllustration";
import { apiRequest, getToken, getUser } from "@/lib/api";
import { getSocket } from "@/lib/socket";
import { Navigation, Power, Wallet } from "lucide-react";

type Status = "loading" | "signin" | "setup" | "offline" | "online" | "trip" | "summary";

type Request = {
  id: string;
  pickupAddress: string;
  dropAddress: string;
  distanceKm: number;
  fareEstimate: number;
  pickupDistanceKm: number;
  rider: { name: string };
};

type Ride = {
  id: string;
  status: "ACCEPTED" | "ARRIVED" | "STARTED" | "COMPLETED" | "CANCELLED";
  pickupAddress: string;
  dropAddress: string;
  pickupLat: number;
  pickupLng: number;
  dropLat: number;
  dropLng: number;
  fareEstimate: number;
  rider?: { name: string };
};

type Earnings = { today: { trips: number; net: number } };

const tripStages = ["To pickup", "Arrived", "On trip"];
const stageIndex: Record<string, number> = { ACCEPTED: 0, ARRIVED: 1, STARTED: 2 };
const nextAction: Record<string, { to: "ARRIVED" | "STARTED" | "COMPLETED"; label: string }> = {
  ACCEPTED: { to: "ARRIVED", label: "I've arrived at pickup" },
  ARRIVED: { to: "STARTED", label: "Start trip" },
  STARTED: { to: "COMPLETED", label: "Complete trip" },
};

// Used only when the browser cannot give us a GPS position (dev convenience)
const DEFAULT_LOCATION = { lat: 12.9784, lng: 77.6408 };

const vehicleTypes = [
  { value: "BIKE", label: "Bike" },
  { value: "SCOOTER", label: "Scooter" },
  { value: "PREMIUM_MOTO", label: "Sports Bike" },
  { value: "CAR", label: "Car" },
];

export default function DriverPage() {
  const [status, setStatus] = useState<Status>("loading");
  const [allRequests, setRequests] = useState<Request[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [ride, setRide] = useState<Ride | null>(null);
  const [lastFare, setLastFare] = useState(0);
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [vType, setVType] = useState("BIKE");
  const [vModel, setVModel] = useState("");
  const [vPlate, setVPlate] = useState("");

  const watching = status === "online" || status === "trip";
  const firstFix = useRef(true);

  const loadEarnings = useCallback(async () => {
    try {
      setEarnings(await apiRequest<Earnings>("/drivers/me/earnings"));
    } catch {
      /* header just shows zeros */
    }
  }, []);

  const loadRequests = useCallback(async () => {
    try {
      const result = await apiRequest<{ requests: Request[] }>("/drivers/me/requests");
      setRequests(result.requests);
    } catch {
      /* location may not be saved yet; next poll will retry */
    }
  }, []);

  // Initial load: who am I, am I set up, do I have a ride in progress
  useEffect(() => {
    const user = getUser();
    if (!getToken() || user?.role !== "DRIVER") {
      setStatus("signin");
      return;
    }
    (async () => {
      try {
        const me = await apiRequest<{ profile: { isAvailable: boolean; vehicle: unknown } }>("/drivers/me");
        if (!me.profile.vehicle) return setStatus("setup");
        loadEarnings();
        const { ride } = await apiRequest<{ ride: Ride | null }>("/rides/me/active");
        if (ride) {
          setRide(ride);
          setStatus("trip");
        } else {
          setStatus(me.profile.isAvailable ? "online" : "offline");
        }
      } catch {
        setStatus("setup"); // no driver profile yet
      }
    })();
  }, [loadEarnings]);

  // While online: stream GPS over the socket, listen for new requests
  useEffect(() => {
    const token = getToken();
    if (!watching || !token) return;
    const socket = getSocket(token);
    firstFix.current = true;

    const send = (lat: number, lng: number, heading?: number | null, speed?: number | null) =>
      socket.emit(
        "driver:location",
        { lat, lng, ...(heading != null && { heading }), ...(speed != null && { speed }) },
        () => {
          if (firstFix.current) {
            firstFix.current = false;
            loadRequests();
          }
        }
      );

    let watchId: number | null = null;
    if (navigator.geolocation) {
      watchId = navigator.geolocation.watchPosition(
        (p) => send(p.coords.latitude, p.coords.longitude, p.coords.heading, p.coords.speed),
        () => {
          setNotice("Location unavailable, using a default location in Bengaluru.");
          send(DEFAULT_LOCATION.lat, DEFAULT_LOCATION.lng);
        },
        { enableHighAccuracy: true, maximumAge: 5000 }
      );
    } else {
      send(DEFAULT_LOCATION.lat, DEFAULT_LOCATION.lng);
    }

    const onRequest = () => loadRequests();
    socket.on("driver:nearbyRequest", onRequest);
    const poll = setInterval(loadRequests, 10000); // safety net
    return () => {
      if (watchId != null) navigator.geolocation.clearWatch(watchId);
      socket.off("driver:nearbyRequest", onRequest);
      clearInterval(poll);
    };
  }, [watching, loadRequests]);

  // Rider cancelled while we were on the way
  useEffect(() => {
    const token = getToken();
    if (status !== "trip" || !token || !ride) return;
    const socket = getSocket(token);
    const onCancel = (d: { rideId: string }) => {
      if (d.rideId !== ride.id) return;
      setRide(null);
      setNotice("The rider cancelled this trip.");
      setStatus("online");
    };
    socket.emit("join:ride", ride.id);
    socket.on("ride:cancelled", onCancel);
    return () => {
      socket.off("ride:cancelled", onCancel);
    };
  }, [status, ride]);

  // Drop requests another driver already took
  useEffect(() => {
    if (status === "online") loadRequests();
  }, [status, loadRequests]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  const saveVehicle = () =>
    run(async () => {
      await apiRequest("/drivers/vehicle", {
        method: "POST",
        body: JSON.stringify({ type: vType, model: vModel, plateNumber: vPlate }),
      });
      setStatus("offline");
      loadEarnings();
    });

  const setAvailability = (isAvailable: boolean) =>
    run(async () => {
      await apiRequest("/drivers/me/availability", {
        method: "PATCH",
        body: JSON.stringify({ isAvailable }),
      });
      setNotice("");
      setRequests([]);
      setStatus(isAvailable ? "online" : "offline");
    });

  const accept = (id: string) =>
    run(async () => {
      try {
        const { ride } = await apiRequest<{ ride: Ride }>(`/rides/${id}/accept`, { method: "POST" });
        setRide(ride);
        setRequests([]);
        setNotice("");
        setStatus("trip");
      } catch (err) {
        loadRequests();
        throw err;
      }
    });

  const advance = () =>
    run(async () => {
      if (!ride) return;
      const { to } = nextAction[ride.status];
      const { ride: updated } = await apiRequest<{ ride: Ride }>(`/rides/${ride.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: to }),
      });
      if (to === "COMPLETED") {
        setLastFare(updated.fareEstimate);
        setStatus("summary");
        loadEarnings();
      }
      setRide(updated);
    });

  const cancelTrip = () =>
    run(async () => {
      if (!ride) return;
      await apiRequest(`/rides/${ride.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "CANCELLED", reason: "Cancelled by driver" }),
      });
      setRide(null);
      setStatus("online");
    });

  const requests = allRequests.filter((r) => !skipped.includes(r.id));
  const request = requests[0];
  const target =
    ride && (ride.status === "STARTED"
      ? { lat: ride.dropLat, lng: ride.dropLng, address: ride.dropAddress }
      : { lat: ride.pickupLat, lng: ride.pickupLng, address: ride.pickupAddress });

  return (
    <main className="min-h-screen">
      <Navbar />
      <div className="mx-auto max-w-md px-6 py-10">
        {/* Earnings header */}
        <div className="flex items-center justify-between rounded-2xl border border-cloudline bg-white p-4">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-violet-soft text-violet">
              <Wallet size={18} />
            </span>
            <div>
              <p className="text-xs text-graphite">Today's earnings</p>
              <p className="font-display text-lg font-semibold text-ink">
                ₹{earnings?.today.net ?? 0}
              </p>
            </div>
          </div>
          <div className="text-right text-xs text-graphite">
            <p className="font-medium text-ink">{earnings?.today.trips ?? 0}</p>
            trips today
          </div>
        </div>

        <div className="phone-frame mt-6 rounded-[28px] bg-white p-5">
          {status === "loading" && <p className="py-10 text-center text-sm text-graphite">Loading…</p>}

          {status === "signin" && (
            <div className="py-10 text-center">
              <p className="font-display text-lg font-semibold text-ink">Driver login needed</p>
              <p className="mt-1 text-sm text-graphite">Log in with a driver account to go online.</p>
              <Link
                href="/login"
                className="mt-6 inline-block rounded-full bg-ink px-6 py-3.5 text-sm font-medium text-cloud"
              >
                Log in
              </Link>
            </div>
          )}

          {/* VEHICLE SETUP */}
          {status === "setup" && (
            <div>
              <p className="font-display text-lg font-semibold text-ink">Add your vehicle</p>
              <p className="mt-1 text-sm text-graphite">You need one before going online.</p>
              <div className="mt-4 space-y-3">
                <select
                  value={vType}
                  onChange={(e) => setVType(e.target.value)}
                  className="w-full rounded-xl border border-cloudline bg-white px-3 py-2.5 text-sm text-ink"
                >
                  {vehicleTypes.map((v) => (
                    <option key={v.value} value={v.value}>{v.label}</option>
                  ))}
                </select>
                <input
                  value={vModel}
                  onChange={(e) => setVModel(e.target.value)}
                  placeholder="Model (e.g. Honda Activa)"
                  className="w-full rounded-xl border border-cloudline px-3 py-2.5 text-sm text-ink outline-none"
                />
                <input
                  value={vPlate}
                  onChange={(e) => setVPlate(e.target.value)}
                  placeholder="Plate number"
                  className="w-full rounded-xl border border-cloudline px-3 py-2.5 text-sm text-ink outline-none"
                />
              </div>
              <button
                onClick={saveVehicle}
                disabled={busy || vModel.trim().length < 2 || vPlate.trim().length < 4}
                className="mt-5 w-full rounded-full bg-ink py-3.5 text-sm font-medium text-cloud disabled:opacity-40"
              >
                {busy ? "Saving..." : "Save vehicle"}
              </button>
            </div>
          )}

          {/* OFFLINE */}
          {status === "offline" && (
            <div className="flex flex-col items-center py-10 text-center">
              <BikeIllustration variant="bike" className="h-16 w-28" />
              <p className="mt-4 font-display text-lg font-semibold text-ink">You're offline</p>
              <p className="mt-1 max-w-[220px] text-sm text-graphite">
                Go online to start receiving ride requests nearby.
              </p>
              <button
                onClick={() => setAvailability(true)}
                disabled={busy}
                className="mt-6 flex items-center gap-2 rounded-full bg-ink px-6 py-3.5 text-sm font-medium text-cloud transition hover:bg-ink/85 disabled:opacity-50"
              >
                <Power size={16} />
                Go online
              </button>
            </div>
          )}

          {/* ONLINE: waiting, or a request to answer */}
          {status === "online" && !request && (
            <div className="flex flex-col items-center py-10 text-center">
              <div className="relative flex h-24 w-24 items-center justify-center">
                <span className="absolute inset-0 animate-ping rounded-full bg-lime/40" />
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-lime text-ink">
                  <Power size={22} />
                </span>
              </div>
              <p className="mt-6 font-display text-lg font-semibold text-ink">You're online</p>
              <p className="mt-1 text-sm text-graphite">Listening for ride requests near you</p>
              <button
                onClick={() => setAvailability(false)}
                disabled={busy}
                className="mt-6 rounded-full border border-cloudline px-6 py-3 text-sm font-medium text-ink transition hover:border-violet/50 disabled:opacity-50"
              >
                Go offline
              </button>
            </div>
          )}

          {status === "online" && request && (
            <div>
              <p className="font-display text-lg font-semibold text-ink">
                New ride request{requests.length > 1 ? ` (${requests.length} nearby)` : ""}
              </p>
              <div className="mt-4 flex items-center justify-between rounded-2xl bg-violet-soft p-4">
                <div>
                  <p className="font-medium text-ink">{request.rider.name}</p>
                  <p className="text-xs text-graphite">{request.pickupDistanceKm} km to pickup</p>
                </div>
                <div className="text-right">
                  <p className="font-display font-semibold text-ink">₹{request.fareEstimate}</p>
                  <p className="text-xs text-graphite">{request.distanceKm} km trip</p>
                </div>
              </div>
              <div className="mt-4 space-y-2 text-sm">
                <p className="text-ink"><span className="text-graphite">Pickup · </span>{request.pickupAddress}</p>
                <p className="text-ink"><span className="text-graphite">Drop · </span>{request.dropAddress}</p>
              </div>
              <div className="mt-6 flex gap-3">
                <button
                  onClick={() => setSkipped((s) => [...s, request.id])}
                  className="flex-1 rounded-full border border-cloudline py-3 text-sm font-medium text-ink transition hover:border-violet/50"
                >
                  Skip
                </button>
                <button
                  onClick={() => accept(request.id)}
                  disabled={busy}
                  className="flex-1 rounded-full bg-ink py-3 text-sm font-medium text-cloud transition hover:bg-ink/85 disabled:opacity-50"
                >
                  {busy ? "Accepting..." : "Accept"}
                </button>
              </div>
            </div>
          )}

          {/* TRIP IN PROGRESS */}
          {status === "trip" && ride && target && (
            <div>
              <p className="font-display text-lg font-semibold text-ink">
                Trip with {ride.rider?.name ?? "rider"}
              </p>
              <div className="mt-4">
                <StatusStepper steps={tripStages} currentIndex={stageIndex[ride.status] ?? 0} />
              </div>
              <div className="mt-4 overflow-hidden rounded-2xl border border-cloudline">
                <RouteIllustration className="h-40 w-full" />
              </div>
              <p className="mt-4 text-sm text-ink">
                <span className="text-graphite">Heading to · </span>
                {target.address}
              </p>
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${target.lat},${target.lng}`}
                target="_blank"
                rel="noreferrer"
                className="mt-3 flex items-center justify-center gap-2 rounded-full border border-cloudline py-3 text-sm font-medium text-ink"
              >
                <Navigation size={15} /> Navigate
              </a>
              <button
                onClick={advance}
                disabled={busy}
                className="mt-3 w-full rounded-full bg-ink py-3.5 text-sm font-medium text-cloud transition hover:bg-ink/85 disabled:opacity-50"
              >
                {busy ? "Updating..." : `${nextAction[ride.status].label} · ₹${ride.fareEstimate}`}
              </button>
              {ride.status !== "STARTED" && (
                <button
                  onClick={cancelTrip}
                  disabled={busy}
                  className="mt-2 w-full rounded-full border border-cloudline py-3 text-sm text-graphite disabled:opacity-50"
                >
                  Cancel trip
                </button>
              )}
            </div>
          )}

          {/* SUMMARY */}
          {status === "summary" && (
            <div className="text-center">
              <p className="font-display text-lg font-semibold text-ink">Trip complete</p>
              <p className="mt-1 text-sm text-graphite">
                Fare ₹{lastFare} (your payout is shown after the 15% platform fee)
              </p>
              <button
                onClick={() => {
                  setRide(null);
                  setStatus("online");
                }}
                className="mt-6 w-full rounded-full bg-ink py-3.5 text-sm font-medium text-cloud transition hover:bg-ink/85"
              >
                Back online for the next ride
              </button>
            </div>
          )}
        </div>

        {notice && <p className="mt-4 rounded-xl bg-lime-soft p-3 text-sm text-ink">{notice}</p>}
        {error && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</p>}
      </div>
    </main>
  );
}
