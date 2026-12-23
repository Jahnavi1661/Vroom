"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import { apiRequest, getToken } from "@/lib/api";
import { geocodeAddress } from "@/lib/geocode";
import { getSocket } from "@/lib/socket";
import {
  PostedRide,
  RideRequest,
  SearchResult,
  formatDeparture,
  requestBadge,
  todayInput,
  toIso,
  vehicleLabel,
} from "@/lib/carpool";
import { MapPin, Star, Users } from "lucide-react";

type Place = { id: string; kind: string; name: string; address: string };
type MyRequest = RideRequest & { postedRide: PostedRide };

const field = "w-full rounded-xl border border-cloudline bg-white px-3 py-2.5 text-sm text-ink outline-none";

export default function FindRidePage() {
  const [tab, setTab] = useState<"search" | "requests">("search");
  const [signedIn, setSignedIn] = useState(true);

  const [pickup, setPickup] = useState("");
  const [drop, setDrop] = useState("");
  const [date, setDate] = useState(todayInput());
  const [timeFrom, setTimeFrom] = useState("");
  const [timeTo, setTimeTo] = useState("");
  const [seats, setSeats] = useState(1);
  const [vehicleType, setVehicleType] = useState("");
  const [places, setPlaces] = useState<Place[]>([]);

  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searchPoints, setSearchPoints] = useState<{ pickup: Place2; drop: Place2 } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [openId, setOpenId] = useState<string | null>(null);
  const [reqSeats, setReqSeats] = useState(1);
  const [reqNote, setReqNote] = useState("");
  const [notice, setNotice] = useState("");

  const [requests, setRequests] = useState<MyRequest[]>([]);

  type Place2 = { address: string; lat: number; lng: number };

  const loadRequests = useCallback(async () => {
    try {
      setRequests((await apiRequest<{ requests: MyRequest[] }>("/ride-requests/mine")).requests);
    } catch {
      /* shown as empty */
    }
  }, []);

  useEffect(() => {
    if (!getToken()) return setSignedIn(false);
    const q = new URLSearchParams(window.location.search);
    if (q.get("pickup")) setPickup(q.get("pickup")!);
    if (q.get("drop")) setDrop(q.get("drop")!);
    apiRequest<{ places: Place[] }>("/users/me/places").then((r) => setPlaces(r.places)).catch(() => {});
    loadRequests();

    const socket = getSocket(getToken()!);
    socket.on("request:updated", loadRequests);
    return () => {
      socket.off("request:updated", loadRequests);
    };
  }, [loadRequests]);

  const search = async () => {
    if (!pickup.trim() || !drop.trim()) return setError("Enter both pickup and destination.");
    if ((timeFrom && !timeTo) || (!timeFrom && timeTo)) return setError("Set both ends of the time range, or neither.");
    setLoading(true);
    setError("");
    setNotice("");
    setOpenId(null);
    try {
      const [p, d] = await Promise.all([
        geocodeAddress(`${pickup}, Bengaluru, India`),
        geocodeAddress(`${drop}, Bengaluru, India`),
      ]);
      const params = new URLSearchParams({
        pickupLat: String(p.lat),
        pickupLng: String(p.lng),
        dropLat: String(d.lat),
        dropLng: String(d.lng),
        seats: String(seats),
      });
      // Whole day unless a time range is given
      params.set("from", toIso(date, timeFrom || "00:00"));
      params.set("to", toIso(date, timeTo || "23:59"));
      if (vehicleType) params.set("vehicleType", vehicleType);
      const data = await apiRequest<{ rides: SearchResult[] }>(`/posted-rides/search?${params}`);
      setResults(data.rides);
      setSearchPoints({ pickup: { address: pickup, ...p }, drop: { address: drop, ...d } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed.");
    } finally {
      setLoading(false);
    }
  };

  const sendRequest = async (ride: SearchResult) => {
    if (!searchPoints) return;
    setLoading(true);
    setError("");
    try {
      await apiRequest("/ride-requests", {
        method: "POST",
        body: JSON.stringify({
          postedRideId: ride.id,
          seats: reqSeats,
          pickup: searchPoints.pickup,
          drop: searchPoints.drop,
          ...(reqNote.trim() && { note: reqNote.trim() }),
        }),
      });
      setNotice("Request sent. The driver will accept or reject it, and nothing is charged yet.");
      setOpenId(null);
      setReqNote("");
      setResults((rs) => rs?.map((r) => (r.id === ride.id ? { ...r, myRequestStatus: "PENDING" } : r)) ?? null);
      loadRequests();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the request.");
    } finally {
      setLoading(false);
    }
  };

  const withdraw = async (r: MyRequest) => {
    const warn =
      r.status === "ACCEPTED"
        ? "The driver already accepted this request. Cancel it and release your seat(s)?"
        : "Withdraw this request?";
    if (!window.confirm(warn)) return;
    setError("");
    try {
      await apiRequest(`/ride-requests/${r.id}/withdraw`, { method: "POST" });
      loadRequests();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel.");
    }
  };

  const upcoming = requests.filter((r) => ["PENDING", "ACCEPTED"].includes(r.status));
  const history = requests.filter((r) => !["PENDING", "ACCEPTED"].includes(r.status));

  const renderReq = (r: MyRequest) => (
    <div key={r.id} className="rounded-2xl border border-cloudline bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-graphite">{formatDeparture(r.postedRide.departureAt)}</p>
          <p className="mt-1 text-sm font-medium text-ink">{r.postedRide.pickupAddress}</p>
          <p className="text-sm text-graphite">→ {r.postedRide.dropAddress}</p>
        </div>
        <div className="text-right">
          <p className="font-display font-semibold text-ink">₹{r.totalFare}</p>
          <span className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium ${requestBadge[r.status]}`}>
            {r.status === "PENDING" ? "Pending" : r.status}
          </span>
        </div>
      </div>
      <p className="mt-2 text-xs text-graphite">
        {r.seats} seat{r.seats > 1 ? "s" : ""} · {r.postedRide.driver.name} ·{" "}
        {r.postedRide.driver.vehicle?.model ?? vehicleLabel[r.postedRide.vehicleType]}
      </p>
      {r.status === "ACCEPTED" && (
        <p className="mt-2 rounded-xl bg-lime-soft p-2.5 text-xs text-ink">
          Accepted. The driver has reserved your seat(s). Payment and final confirmation arrive in a later update.
          {r.postedRide.pickupInstructions && <> Pickup: {r.postedRide.pickupInstructions}</>}
        </p>
      )}
      {r.status === "REJECTED" && (
        <p className="mt-2 text-xs text-graphite">The driver did not accept this request. Try another ride.</p>
      )}
      {r.status === "EXPIRED" && (
        <p className="mt-2 text-xs text-graphite">The ride departed before the driver replied.</p>
      )}
      {r.status === "CANCELLED" && r.postedRide.status === "CANCELLED" && (
        <p className="mt-2 text-xs text-graphite">
          The driver cancelled this ride{r.postedRide.cancellationReason ? `: ${r.postedRide.cancellationReason}` : ""}.
        </p>
      )}
      {["PENDING", "ACCEPTED"].includes(r.status) && (
        <button
          onClick={() => withdraw(r)}
          className="mt-3 rounded-full border border-cloudline px-4 py-2 text-xs font-medium text-ink hover:border-violet/50"
        >
          {r.status === "PENDING" ? "Cancel request" : "Cancel booking"}
        </button>
      )}
    </div>
  );

  return (
    <main className="min-h-screen bg-cloud">
      <Navbar />
      <div className="mx-auto max-w-2xl px-6 py-10">
        <h1 className="font-display text-2xl font-semibold text-ink">Find a carpool</h1>
        <p className="mt-1 text-sm text-graphite">
          Browse rides drivers have posted along your route, then request a seat.
        </p>

        {!signedIn && (
          <p className="mt-4 rounded-xl bg-lime-soft p-3 text-sm text-ink">
            Please <Link href="/login" className="underline">log in</Link> as a rider to search.
          </p>
        )}

        <div className="mt-5 flex gap-2">
          {(["search", "requests"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium ${
                tab === t ? "bg-ink text-white" : "bg-white text-graphite hover:text-ink"
              }`}
            >
              {t === "search" ? "Search" : `My requests${upcoming.length ? ` (${upcoming.length})` : ""}`}
            </button>
          ))}
        </div>

        {tab === "search" && (
          <>
            <div className="mt-4 rounded-3xl border border-cloudline bg-white p-5">
              {places.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-2 text-xs">
                  <span className="text-graphite">Saved:</span>
                  {places.map((p) => (
                    <span key={p.id} className="flex gap-1">
                      <button onClick={() => setPickup(p.address)} className="rounded-full bg-cloud px-2.5 py-1 text-ink">
                        {p.name} → from
                      </button>
                      <button onClick={() => setDrop(p.address)} className="rounded-full bg-cloud px-2.5 py-1 text-ink">
                        to
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <input value={pickup} onChange={(e) => setPickup(e.target.value)} placeholder="Pickup (e.g. Indiranagar)" className={field} />
                <input value={drop} onChange={(e) => setDrop(e.target.value)} placeholder="Destination (e.g. Whitefield)" className={field} />
                <input type="date" min={todayInput()} value={date} onChange={(e) => setDate(e.target.value)} className={field} />
                <div className="flex items-center gap-2">
                  <input type="time" value={timeFrom} onChange={(e) => setTimeFrom(e.target.value)} className={field} aria-label="Earliest departure" />
                  <span className="text-xs text-graphite">to</span>
                  <input type="time" value={timeTo} onChange={(e) => setTimeTo(e.target.value)} className={field} aria-label="Latest departure" />
                </div>
                <select value={seats} onChange={(e) => setSeats(Number(e.target.value))} className={field}>
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>{n} seat{n > 1 ? "s" : ""}</option>
                  ))}
                </select>
                <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value)} className={field}>
                  <option value="">Any vehicle</option>
                  {Object.entries(vehicleLabel).map(([v, l]) => (
                    <option key={v} value={v}>{l}</option>
                  ))}
                </select>
              </div>
              <button
                onClick={search}
                disabled={loading}
                className="mt-4 w-full rounded-full bg-ink py-3 text-sm font-medium text-cloud disabled:opacity-50"
              >
                {loading && !openId ? "Searching..." : "Search rides"}
              </button>
            </div>

            {notice && <p className="mt-4 rounded-xl bg-lime-soft p-3 text-sm text-ink">{notice}</p>}

            <div className="mt-5 space-y-3">
              {results?.length === 0 && (
                <p className="rounded-2xl bg-white p-5 text-center text-sm text-graphite">
                  No rides match that route and time. Try a wider time range or another date.
                </p>
              )}
              {results?.map((r) => (
                <div key={r.id} className="rounded-2xl border border-cloudline bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium text-violet">{formatDeparture(r.departureAt)}</p>
                      <p className="mt-1 text-sm font-medium text-ink">{r.pickupAddress}</p>
                      <p className="text-sm text-graphite">→ {r.dropAddress}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-display font-semibold text-ink">₹{r.pricePerSeat}</p>
                      <p className="text-xs text-graphite">per seat</p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-graphite">
                    <span className="font-medium text-ink">{r.driver.name}</span>
                    {r.driver.rating != null ? (
                      <span className="flex items-center gap-1">
                        <Star size={12} className="fill-ink text-ink" />
                        {r.driver.rating} ({r.driver.ratingCount})
                      </span>
                    ) : (
                      <span>No ratings yet</span>
                    )}
                    <span>{r.driver.completedRides ?? 0} rides completed</span>
                    <span>
                      {vehicleLabel[r.vehicleType]}
                      {r.driver.vehicle ? ` · ${r.driver.vehicle.model}` : ""}
                    </span>
                    <span className="flex items-center gap-1">
                      <Users size={12} />
                      {r.seatsAvailable} of {r.totalSeats} seats left
                    </span>
                  </div>

                  <p className="mt-2 flex items-center gap-1 text-xs text-graphite">
                    <MapPin size={12} />
                    {r.match.requiresWalk
                      ? `Runs ${r.match.pickupOffRouteKm} km from your pickup. Meet at the driver's pickup point (${r.match.walkToPickupKm} km away).`
                      : "Passes right by your pickup"}
                    {r.match.dropOffRouteKm > 0.3 && ` · ${r.match.dropOffRouteKm} km from your destination`}
                  </p>
                  {r.pickupInstructions && <p className="mt-1 text-xs text-graphite">Pickup: {r.pickupInstructions}</p>}
                  {r.notes && <p className="mt-1 text-xs italic text-graphite">“{r.notes}”</p>}

                  {r.myRequestStatus ? (
                    <p className="mt-3 text-xs font-medium text-ink">
                      You requested this ride ·{" "}
                      <span className={`rounded-full px-2 py-0.5 ${requestBadge[r.myRequestStatus]}`}>{r.myRequestStatus}</span>
                    </p>
                  ) : openId === r.id ? (
                    <div className="mt-3 rounded-xl bg-cloud p-3">
                      <label className="text-xs text-graphite">Seats</label>
                      <select
                        value={reqSeats}
                        onChange={(e) => setReqSeats(Number(e.target.value))}
                        className={`${field} mt-1`}
                      >
                        {Array.from({ length: r.seatsAvailable }, (_, i) => i + 1).map((n) => (
                          <option key={n} value={n}>{n}</option>
                        ))}
                      </select>
                      <textarea
                        value={reqNote}
                        onChange={(e) => setReqNote(e.target.value)}
                        maxLength={200}
                        placeholder="Note for the driver (optional)"
                        className={`${field} mt-2`}
                      />
                      <div className="mt-3 flex justify-between text-sm text-ink">
                        <span>{reqSeats} × ₹{r.pricePerSeat}</span>
                        <span className="font-semibold">Total ₹{reqSeats * r.pricePerSeat}</span>
                      </div>
                      <p className="mt-1 text-xs text-graphite">
                        Sending a request does not book the ride or charge you. The driver decides first.
                      </p>
                      <div className="mt-3 flex gap-2">
                        <button onClick={() => setOpenId(null)} className="flex-1 rounded-full border border-cloudline bg-white py-2.5 text-sm">
                          Close
                        </button>
                        <button
                          onClick={() => sendRequest(r)}
                          disabled={loading}
                          className="flex-1 rounded-full bg-ink py-2.5 text-sm font-medium text-cloud disabled:opacity-50"
                        >
                          {loading ? "Sending..." : "Send request"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        setOpenId(r.id);
                        setReqSeats(Math.min(seats, r.seatsAvailable));
                      }}
                      className="mt-3 rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-cloud"
                    >
                      Request seat{seats > 1 ? "s" : ""}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}

        {tab === "requests" && (
          <div className="mt-4 space-y-3">
            {requests.length === 0 && (
              <p className="rounded-2xl bg-white p-5 text-center text-sm text-graphite">
                No requests yet. Search for a ride and request a seat.
              </p>
            )}
            {upcoming.map(renderReq)}
            {history.length > 0 && <p className="pt-2 text-xs font-medium text-graphite">History</p>}
            {history.map(renderReq)}
          </div>
        )}

        {error && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</p>}
      </div>
    </main>
  );
}
