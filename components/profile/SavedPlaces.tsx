"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "@/lib/api";
import { geocodeAddress } from "@/lib/geocode";
import { MapPin, Trash2 } from "lucide-react";

export type SavedPlace = { id: string; kind: "HOME" | "OFFICE" | "OTHER"; name: string; address: string; lat: number; lng: number };

const input = "w-full rounded-xl border border-cloudline px-3 py-2.5 text-sm text-ink outline-none";

export default function SavedPlaces({ onChange }: { onChange?: (places: SavedPlace[]) => void }) {
  const [places, setPlaces] = useState<SavedPlace[]>([]);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<SavedPlace["kind"]>("HOME");
  const [name, setName] = useState("Home");
  const [address, setAddress] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const { places } = await apiRequest<{ places: SavedPlace[] }>("/users/me/places");
      setPlaces(places);
      onChange?.(places);
    } catch {
      /* empty list */
    }
  }, [onChange]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(async () => {
      const point = await geocodeAddress(`${address}, Bengaluru, India`);
      if (editId) {
        await apiRequest(`/users/me/places/${editId}`, {
          method: "PATCH",
          body: JSON.stringify({ name, address: address.trim(), ...point }),
        });
      } else {
        await apiRequest("/users/me/places", {
          method: "POST",
          body: JSON.stringify({ kind, name, address: address.trim(), ...point }),
        });
      }
      setAdding(false);
      setEditId(null);
      setAddress("");
    });

  const remove = (p: SavedPlace) => {
    if (!window.confirm(`Remove ${p.name}?`)) return;
    run(async () => {
      await apiRequest(`/users/me/places/${p.id}`, { method: "DELETE" });
    });
  };

  return (
    <section>
      <div className="flex items-center justify-between">
        <h2 className="font-display text-lg font-semibold text-ink">Saved places</h2>
        {!adding && (
          <button
            onClick={() => {
              setAdding(true);
              setEditId(null);
              setKind("HOME");
              setName("Home");
              setAddress("");
            }}
            className="rounded-full border border-cloudline px-4 py-1.5 text-xs font-medium text-ink"
          >
            Add place
          </button>
        )}
      </div>

      <div className="mt-3 space-y-2">
        {places.length === 0 && !adding && (
          <p className="rounded-2xl bg-cloud p-4 text-sm text-graphite">Save Home and Office to search faster.</p>
        )}
        {places.map((p) => (
          <div key={p.id} className="flex items-center justify-between gap-3 rounded-2xl bg-cloud p-3">
            <div className="flex items-center gap-3">
              <MapPin size={16} className="text-violet" />
              <div>
                <p className="text-sm font-medium text-ink">{p.name}</p>
                <p className="text-xs text-graphite">{p.address}</p>
              </div>
            </div>
            <div className="flex gap-1">
              <button
                onClick={() => {
                  setEditId(p.id);
                  setAdding(true);
                  setName(p.name);
                  setAddress(p.address);
                }}
                className="rounded-full px-3 py-1 text-xs text-ink hover:bg-white"
              >
                Edit
              </button>
              <button aria-label={`Remove ${p.name}`} onClick={() => remove(p)} className="rounded-full p-2 text-red-600 hover:bg-white">
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>

      {adding && (
        <div className="mt-3 space-y-3 rounded-2xl border border-cloudline p-4">
          {!editId && (
            <select
              value={kind}
              onChange={(e) => {
                const k = e.target.value as SavedPlace["kind"];
                setKind(k);
                setName(k === "HOME" ? "Home" : k === "OFFICE" ? "Office" : "");
              }}
              className={input}
            >
              <option value="HOME">Home</option>
              <option value="OFFICE">Office</option>
              <option value="OTHER">Other</option>
            </select>
          )}
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name (e.g. Gym)" className={input} />
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Address or area" className={input} />
          <div className="flex gap-2">
            <button onClick={() => { setAdding(false); setEditId(null); }} className="flex-1 rounded-full border border-cloudline py-2.5 text-sm">Cancel</button>
            <button onClick={save} disabled={busy || !name.trim() || address.trim().length < 2} className="flex-1 rounded-full bg-ink py-2.5 text-sm font-medium text-cloud disabled:opacity-40">
              {busy ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</p>}
    </section>
  );
}
