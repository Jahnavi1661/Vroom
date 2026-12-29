"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiRequest } from "@/lib/api";
import { SavedPlace } from "./SavedPlaces";

type Route = {
  id?: string;
  name?: string | null;
  routeKey: string;
  tripCount: number;
  pickupAddress: string;
  dropAddress: string;
  pickupLat: number;
  pickupLng: number;
  dropLat: number;
  dropLng: number;
};

export default function FrequentRoutes({ role, places }: { role: "RIDER" | "DRIVER"; places: SavedPlace[] }) {
  const [saved, setSaved] = useState<Route[]>([]);
  const [frequent, setFrequent] = useState<Route[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await apiRequest<{ saved: Route[]; frequent: Route[] }>("/users/me/routes");
      setSaved(r.saved);
      setFrequent(r.frequent);
    } catch {
      /* empty */
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (pickup: { address: string; lat: number; lng: number }, drop: { address: string; lat: number; lng: number }, name?: string) => {
    setError("");
    try {
      await apiRequest("/users/me/routes", { method: "POST", body: JSON.stringify({ name, pickup, drop }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the route.");
    }
  };

  const remove = async (r: Route) => {
    if (!r.id || !window.confirm("Remove this saved route?")) return;
    await apiRequest(`/users/me/routes/${r.id}`, { method: "DELETE" }).catch(() => {});
    load();
  };

  const home = places.find((p) => p.kind === "HOME");
  const office = places.find((p) => p.kind === "OFFICE");
  const q = (r: Route) => `pickup=${encodeURIComponent(r.pickupAddress)}&drop=${encodeURIComponent(r.dropAddress)}`;
  const action = role === "RIDER" ? { href: "/find-ride", label: "Find carpool" } : { href: "/driver/rides", label: "Post this route" };

  const row = (r: Route, isSaved: boolean) => (
    <div key={r.routeKey} className="flex items-center justify-between gap-3 rounded-2xl bg-cloud p-3">
      <div>
        <p className="text-sm font-medium text-ink">{r.name || `${r.pickupAddress} → ${r.dropAddress}`}</p>
        {r.name && <p className="text-xs text-graphite">{r.pickupAddress} → {r.dropAddress}</p>}
        <p className="mt-0.5 text-xs text-graphite">{r.tripCount} completed trip{r.tripCount === 1 ? "" : "s"}</p>
      </div>
      <div className="flex flex-shrink-0 flex-col items-end gap-1 text-xs">
        <Link href={`${action.href}?${q(r)}`} className="rounded-full bg-ink px-3 py-1.5 font-medium text-cloud">{action.label}</Link>
        {role === "RIDER" && (
          <Link href={`/book?${q(r)}`} className="text-graphite underline">Book now</Link>
        )}
        {isSaved ? (
          <button onClick={() => remove(r)} className="text-red-600">Remove</button>
        ) : (
          <button
            onClick={() =>
              save(
                { address: r.pickupAddress, lat: r.pickupLat, lng: r.pickupLng },
                { address: r.dropAddress, lat: r.dropLat, lng: r.dropLng }
              )
            }
            className="text-graphite underline"
          >
            Save route
          </button>
        )}
      </div>
    </div>
  );

  return (
    <section>
      <h2 className="font-display text-lg font-semibold text-ink">Frequent routes</h2>
      <p className="text-xs text-graphite">Counted from completed trips only. Cancelled or unfinished rides are ignored.</p>

      <div className="mt-3 space-y-2">
        {saved.map((r) => row(r, true))}
        {frequent.map((r) => row(r, false))}
        {saved.length === 0 && frequent.length === 0 && (
          <p className="rounded-2xl bg-cloud p-4 text-sm text-graphite">
            Routes you travel twice or more will show up here.
          </p>
        )}
      </div>

      {home && office && !saved.some((s) => s.name === "Home → Office") && (
        <button
          onClick={() => save(home, office, "Home → Office")}
          className="mt-3 rounded-full border border-cloudline px-4 py-2 text-xs font-medium text-ink"
        >
          Save Home → Office as a route
        </button>
      )}
      {error && <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</p>}
    </section>
  );
}
