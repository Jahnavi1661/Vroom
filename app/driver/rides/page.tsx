"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import { apiRequest, getToken, getUser } from "@/lib/api";
import { geocodeAddress } from "@/lib/geocode";
import { getSocket } from "@/lib/socket";
import {
  PostedRide,
  RideRequest,
  formatDeparture,
  defaultDeparture,
  MIN_LEAD_MINUTES,
  requestBadge,
  todayInput,
  toIso,
  vehicleLabel,
} from "@/lib/carpool";
import { MessageCircle, Users } from "lucide-react";

type MyRide = PostedRide & { requests: RideRequest[] };

const field = "w-full rounded-xl border border-cloudline bg-white px-3 py-2.5 text-sm text-ink outline-none";
const SEAT_CAP: Record<string, number> = { BIKE: 1, SCOOTER: 1, PREMIUM_MOTO: 1, CAR: 4 };

export default function DriverRidesPage() {
  const [signedIn, setSignedIn] = useState(true);
  const [vehicleType, setVehicleType] = useState<string | null>(null);
  const [rides, setRides] = useState<MyRide[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  // post form
  const [showForm, setShowForm] = useState(false);
  const [pickup, setPickup] = useState("");
  const [drop, setDrop] = useState("");
  const [date, setDate] = useState(() => defaultDeparture().date);
  const [time, setTime] = useState(() => defaultDeparture().time);
  const [seats, setSeats] = useState(1);
  const [price, setPrice] = useState(50);
  const [rideType, setRideType] = useState<"SCHEDULED" | "IMMEDIATE">("SCHEDULED");
  const [notes, setNotes] = useState("");
  const [instructions, setInstructions] = useState("");

  // per-ride panels
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [eDate, setEDate] = useState("");
  const [eTime, setETime] = useState("");
  const [eSeats, setESeats] = useState(1);
  const [ePrice, setEPrice] = useState(0);
  const [eNotes, setENotes] = useState("");
  const [eInstr, setEInstr] = useState("");

  const load = useCallback(async () => {
    try {
      setRides((await apiRequest<{ rides: MyRide[] }>("/posted-rides/mine")).rides);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your rides.");
    }
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token || getUser()?.role !== "DRIVER") return setSignedIn(false);
    const q = new URLSearchParams(window.location.search);
    if (q.get("pickup")) setPickup(q.get("pickup")!);
    if (q.get("drop")) setDrop(q.get("drop")!);
    if (q.get("pickup") || q.get("drop")) setShowForm(true);

    apiRequest<{ profile: { vehicle: { type: string } | null } }>("/drivers/me")
      .then((r) => setVehicleType(r.profile.vehicle?.type ?? null))
      .catch(() => setVehicleType(null));
    load();

    const socket = getSocket(token);
    socket.on("request:new", load);
    socket.on("request:updated", load);
    return () => {
      socket.off("request:new", load);
      socket.off("request:updated", load);
    };
  }, [load]);

  const cap = vehicleType ? SEAT_CAP[vehicleType] : 1;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const post = () =>
    run(async () => {
      if (!pickup.trim() || !drop.trim()) throw new Error("Enter pickup and destination.");
      if (!date || !time) throw new Error("Choose a departure date and time.");
      const departure = new Date(`${date}T${time}`);
      if (Number.isNaN(departure.getTime())) throw new Error("That departure date or time is not valid.");
      if (departure.getTime() < Date.now() + MIN_LEAD_MINUTES * 60 * 1000) {
        throw new Error(`Departure must be at least ${MIN_LEAD_MINUTES} minutes from now. Pick a later time.`);
      }
      if (!Number.isInteger(price) || price < 0) throw new Error("Price per seat must be a whole number of rupees (0 or more).");
      const [p, d] = await Promise.all([
        geocodeAddress(`${pickup}, Bengaluru, India`),
        geocodeAddress(`${drop}, Bengaluru, India`),
      ]);
      await apiRequest("/posted-rides", {
        method: "POST",
        body: JSON.stringify({
          pickup: { address: pickup.trim(), ...p },
          drop: { address: drop.trim(), ...d },
          departureAt: toIso(date, time),
          totalSeats: seats,
          pricePerSeat: price,
          rideType,
          ...(notes.trim() && { notes: notes.trim() }),
          ...(instructions.trim() && { pickupInstructions: instructions.trim() }),
        }),
      });
      setNotice("Ride posted. Riders can now find it, even while you are offline.");
      setShowForm(false);
      setNotes("");
      setInstructions("");
      await load();
    });

  const decide = (id: string, action: "accept" | "reject") =>
    run(async () => {
      await apiRequest(`/ride-requests/${id}/${action}`, { method: "POST" });
      await load();
    });

  const cancel = (ride: MyRide) =>
    run(async () => {
      await apiRequest(`/posted-rides/${ride.id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: cancelReason }),
      });
      setCancelId(null);
      setCancelReason("");
      await load();
    });

  const startEdit = (r: MyRide) => {
    const d = new Date(r.departureAt);
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    const iso = d.toISOString();
    setEditId(r.id);
    setEDate(iso.slice(0, 10));
    setETime(iso.slice(11, 16));
    setESeats(r.totalSeats);
    setEPrice(r.pricePerSeat);
    setENotes(r.notes ?? "");
    setEInstr(r.pickupInstructions ?? "");
  };

  const saveEdit = (r: MyRide) =>
    run(async () => {
      const locked = r.seatsReserved > 0; // time and price are locked once riders are accepted
      await apiRequest(`/posted-rides/${r.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          totalSeats: eSeats,
          notes: eNotes.trim() || null,
          pickupInstructions: eInstr.trim() || null,
          ...(!locked && { departureAt: toIso(eDate, eTime), pricePerSeat: ePrice }),
        }),
      });
      setEditId(null);
      await load();
    });

  const now = Date.now();
  const isUpcoming = (r: MyRide) => r.status === "OPEN" && new Date(r.departureAt).getTime() > now;
  const upcoming = rides.filter(isUpcoming).sort((a, b) => +new Date(a.departureAt) - +new Date(b.departureAt));
  const past = rides.filter((r) => !isUpcoming(r));

  const renderRide = (r: MyRide) => {
    const pending = r.requests.filter((q) => q.status === "PENDING");
    const open = isUpcoming(r);
    return (
      <div key={r.id} className="rounded-2xl border border-cloudline bg-white p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-violet">{formatDeparture(r.departureAt)}</p>
            <p className="mt-1 text-sm font-medium text-ink">{r.pickupAddress}</p>
            <p className="text-sm text-graphite">→ {r.dropAddress}</p>
          </div>
          <div className="text-right">
            <p className="font-display font-semibold text-ink">₹{r.pricePerSeat}<span className="text-xs font-normal text-graphite"> /seat</span></p>
            <span className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              r.status === "OPEN" ? (open ? "bg-lime-soft text-ink" : "bg-cloud text-graphite") : r.status === "CANCELLED" ? "bg-red-50 text-red-600" : "bg-cloud text-graphite"
            }`}>
              {r.status === "OPEN" && !open ? "DEPARTED" : r.status}
            </span>
          </div>
        </div>
        <p className="mt-2 flex items-center gap-3 text-xs text-graphite">
          <span className="flex items-center gap-1"><Users size={12} />{r.requests.filter((q) => q.status === "CONFIRMED").reduce((n, q) => n + q.seats, 0)} paid · {r.seatsReserved} held · {r.seatsAvailable} left of {r.totalSeats}</span>
          <span>{vehicleLabel[r.vehicleType]}</span>
          <span>{r.rideType === "IMMEDIATE" ? "Immediate" : "Scheduled"}</span>
        </p>
        {r.status === "CANCELLED" && r.cancellationReason && (
          <p className="mt-2 text-xs text-graphite">Cancelled: {r.cancellationReason}</p>
        )}

        {r.requests.length > 0 && (
          <div className="mt-3 space-y-2 border-t border-cloudline pt-3">
            <p className="text-xs font-medium text-ink">
              Requests{pending.length ? ` · ${pending.length} waiting` : ""}
            </p>
            {r.requests.map((q) => (
              <div key={q.id} className="flex items-center justify-between gap-2 rounded-xl bg-cloud p-3 text-sm">
                <div>
                  <p className="font-medium text-ink">{q.rider?.name ?? "Rider"} · {q.seats} seat{q.seats > 1 ? "s" : ""}</p>
                  <p className="text-xs text-graphite">₹{q.totalFare}{q.note ? ` · “${q.note}”` : ""}</p>
                  {q.booking && (q.status === "ACCEPTED" || q.status === "CONFIRMED") && (
                    <Link href={`/messages?booking=${q.booking.id}`} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-violet">
                      <MessageCircle size={12} /> Message
                    </Link>
                  )}
                </div>
                {q.status === "PENDING" && open ? (
                  <div className="flex gap-2">
                    <button onClick={() => decide(q.id, "reject")} disabled={busy} className="rounded-full border border-cloudline bg-white px-3 py-1.5 text-xs font-medium text-ink disabled:opacity-50">
                      Reject
                    </button>
                    <button onClick={() => decide(q.id, "accept")} disabled={busy} className="rounded-full bg-ink px-3 py-1.5 text-xs font-medium text-cloud disabled:opacity-50">
                      Accept
                    </button>
                  </div>
                ) : (
                  <div className="text-right">
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${requestBadge[q.status]}`}>
                      {q.status === "ACCEPTED" ? "Awaiting payment" : q.status === "CONFIRMED" ? "Paid ✓" : q.status}
                    </span>
                    {q.booking?.payment?.status === "REFUND_PENDING" && <p className="mt-1 text-[11px] text-graphite">Refund pending</p>}
                    {q.booking?.payment?.status === "REFUNDED" && <p className="mt-1 text-[11px] text-graphite">Refunded</p>}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {r.requests.filter((q) => q.status === "CONFIRMED").length >= 2 && r.status !== "CANCELLED" && (
          <Link
            href={`/messages?group=${r.id}`}
            className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-cloudline px-4 py-2 text-xs font-medium text-ink"
          >
            <Users size={14} /> Group chat with paid riders
          </Link>
        )}

        {open && editId !== r.id && cancelId !== r.id && (
          <div className="mt-3 flex gap-2">
            <button onClick={() => startEdit(r)} className="rounded-full border border-cloudline px-4 py-2 text-xs font-medium text-ink">Edit</button>
            <button onClick={() => setCancelId(r.id)} className="rounded-full border border-red-200 px-4 py-2 text-xs font-medium text-red-600">Cancel ride</button>
          </div>
        )}

        {cancelId === r.id && (
          <div className="mt-3 rounded-xl bg-red-50 p-3">
            <p className="text-sm font-medium text-ink">Cancel this ride?</p>
            {r.requests.some((q) => q.status === "CONFIRMED") && (
              <p className="mt-1 text-xs font-medium text-red-600">Warning: riders have already paid for this ride.</p>
            )}
            <p className="mt-1 text-xs text-graphite">
              {r.requests.filter((q) => ["PENDING", "ACCEPTED", "CONFIRMED"].includes(q.status)).length > 0
                ? `${r.requests.filter((q) => q.status === "CONFIRMED").length} paid, ${r.requests.filter((q) => q.status === "ACCEPTED").length} awaiting payment and ${pending.length} pending rider(s) will be told. Paid riders are refunded in full.`
                : "No riders have requested this ride yet."}
            </p>
            <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Reason (required)" className={`${field} mt-2`} />
            <div className="mt-2 flex gap-2">
              <button onClick={() => setCancelId(null)} className="flex-1 rounded-full border border-cloudline bg-white py-2 text-sm">Keep ride</button>
              <button onClick={() => cancel(r)} disabled={busy || cancelReason.trim().length < 2} className="flex-1 rounded-full bg-red-600 py-2 text-sm font-medium text-white disabled:opacity-40">
                Confirm cancel
              </button>
            </div>
          </div>
        )}

        {editId === r.id && (
          <div className="mt-3 rounded-xl bg-cloud p-3">
            {r.seatsReserved > 0 && (
              <p className="mb-2 text-xs text-graphite">Riders are already accepted, so time and price are locked.</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <input type="date" min={todayInput()} value={eDate} onChange={(e) => setEDate(e.target.value)} disabled={r.seatsReserved > 0} className={field} />
              <input type="time" value={eTime} onChange={(e) => setETime(e.target.value)} disabled={r.seatsReserved > 0} className={field} />
              <select value={eSeats} onChange={(e) => setESeats(Number(e.target.value))} className={field}>
                {Array.from({ length: cap }, (_, i) => i + 1).filter((n) => n >= r.seatsReserved).map((n) => (
                  <option key={n} value={n}>{n} seat{n > 1 ? "s" : ""}</option>
                ))}
              </select>
              <input type="number" min={0} value={ePrice} onChange={(e) => setEPrice(Number(e.target.value))} disabled={r.seatsReserved > 0} className={field} />
            </div>
            <input value={eNotes} onChange={(e) => setENotes(e.target.value)} placeholder="Notes for riders" className={`${field} mt-2`} />
            <input value={eInstr} onChange={(e) => setEInstr(e.target.value)} placeholder="Pickup instructions" className={`${field} mt-2`} />
            <div className="mt-2 flex gap-2">
              <button onClick={() => setEditId(null)} className="flex-1 rounded-full border border-cloudline bg-white py-2 text-sm">Close</button>
              <button onClick={() => saveEdit(r)} disabled={busy} className="flex-1 rounded-full bg-ink py-2 text-sm font-medium text-cloud disabled:opacity-50">Save</button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <main className="min-h-screen bg-cloud">
      <Navbar />
      <div className="mx-auto max-w-2xl px-6 py-10">
        <div className="flex items-center justify-between">
          <h1 className="font-display text-2xl font-semibold text-ink">My rides</h1>
          <button
            onClick={() => {
              // A form left open since morning would still hold a stale time, so refresh it on opening
              if (!showForm) {
                const d = defaultDeparture();
                setDate(d.date);
                setTime(d.time);
              }
              setShowForm((s) => !s);
            }}
            className="rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-cloud">
            {showForm ? "Close" : "Post a ride"}
          </button>
        </div>
        <p className="mt-1 text-sm text-graphite">
          Post a trip in advance. You do not need to be online, and riders can request seats until it departs.
        </p>

        {!signedIn && (
          <p className="mt-4 rounded-xl bg-lime-soft p-3 text-sm text-ink">
            Please <Link href="/login" className="underline">log in</Link> with a driver account.
          </p>
        )}
        {signedIn && vehicleType === null && (
          <p className="mt-4 rounded-xl bg-lime-soft p-3 text-sm text-ink">
            Add your vehicle on the <Link href="/driver" className="underline">dashboard</Link> before posting a ride.
          </p>
        )}

        {showForm && (
          <div className="mt-4 rounded-3xl border border-cloudline bg-white p-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <input value={pickup} onChange={(e) => setPickup(e.target.value)} placeholder="Pickup (e.g. Indiranagar)" className={field} />
              <input value={drop} onChange={(e) => setDrop(e.target.value)} placeholder="Destination (e.g. Whitefield)" className={field} />
              <input type="date" min={todayInput()} value={date} onChange={(e) => setDate(e.target.value)} className={field} />
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={field} />
              <div>
                <label className="text-xs text-graphite">Seats ({vehicleType ? vehicleLabel[vehicleType] : "vehicle"}: up to {cap})</label>
                <select value={seats} onChange={(e) => setSeats(Number(e.target.value))} className={`${field} mt-1`}>
                  {Array.from({ length: cap }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-graphite">Price per seat (₹)</label>
                <input type="number" min={0} value={price} onChange={(e) => setPrice(Number(e.target.value))} className={`${field} mt-1`} />
              </div>
              <select value={rideType} onChange={(e) => setRideType(e.target.value as "SCHEDULED" | "IMMEDIATE")} className={field}>
                <option value="SCHEDULED">Scheduled ride</option>
                <option value="IMMEDIATE">Immediate (leaving within 2 hours, must be active)</option>
              </select>
            </div>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} placeholder="Notes for riders (optional)" className={`${field} mt-3`} />
            <input value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={300} placeholder="Pickup point / meeting instructions (optional)" className={`${field} mt-3`} />
            <button onClick={post} disabled={busy || !vehicleType} className="mt-4 w-full rounded-full bg-ink py-3 text-sm font-medium text-cloud disabled:opacity-40">
              {busy ? "Posting..." : "Post ride"}
            </button>
          </div>
        )}

        {notice && <p className="mt-4 rounded-xl bg-lime-soft p-3 text-sm text-ink">{notice}</p>}
        {error && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</p>}

        <div className="mt-6 space-y-3">
          <p className="text-sm font-medium text-ink">Upcoming</p>
          {upcoming.length === 0 && <p className="rounded-2xl bg-white p-5 text-center text-sm text-graphite">No upcoming rides. Post one above.</p>}
          {upcoming.map(renderRide)}
          {past.length > 0 && <p className="pt-3 text-sm font-medium text-ink">Past and cancelled</p>}
          {past.map(renderRide)}
        </div>
      </div>
    </main>
  );
}
