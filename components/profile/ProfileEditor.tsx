"use client";

import { useEffect, useState } from "react";
import { apiRequest, updateStoredUser } from "@/lib/api";
import { vehicleLabel } from "@/lib/carpool";

type Me = {
  name: string;
  email: string;
  role: string;
  phone: string | null;
  photoUrl: string | null;
  verified: boolean;
  driverProfile?: { isAvailable: boolean; vehicle: { type: string; model: string; plateNumber: string } | null } | null;
};

const input = "w-full rounded-xl border border-cloudline px-3 py-2.5 text-sm text-ink outline-none";

export default function ProfileEditor({ onNameChange }: { onNameChange: (name: string) => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [photoUrl, setPhotoUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    apiRequest<{ user: Me }>("/users/me").then((r) => setMe(r.user)).catch(() => {});
  }, []);

  if (!me) return null;

  const start = () => {
    setName(me.name);
    setPhone(me.phone ?? "");
    setPhotoUrl(me.photoUrl ?? "");
    setError("");
    setEditing(true);
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const { user } = await apiRequest<{ user: Me }>("/users/me", {
        method: "PATCH",
        body: JSON.stringify({ name, phone: phone.trim() || null, photoUrl: photoUrl.trim() || null }),
      });
      setMe({ ...me, ...user });
      updateStoredUser({ name: user.name });
      onNameChange(user.name);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };

  const v = me.driverProfile?.vehicle;

  return (
    <section>
      <div className="flex items-center justify-between">
        <h2 className="font-display text-lg font-semibold text-ink">Account information</h2>
        {!editing && (
          <button onClick={start} className="rounded-full border border-cloudline px-4 py-1.5 text-xs font-medium text-ink">
            Edit profile
          </button>
        )}
      </div>

      {!editing ? (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="flex items-center gap-3 sm:col-span-2">
            {me.photoUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={me.photoUrl} alt="" className="h-14 w-14 rounded-full object-cover" />
            )}
            <div>
              <p className="font-medium text-ink">{me.name}</p>
              <p className="text-xs text-graphite">{me.role === "RIDER" ? "Rider" : "Driver"} · not yet verified</p>
            </div>
          </div>
          <div>
            <p className="text-xs text-graphite">Email address</p>
            <p className="mt-1 font-medium text-ink">{me.email}</p>
          </div>
          <div>
            <p className="text-xs text-graphite">Phone number</p>
            <p className="mt-1 font-medium text-ink">{me.phone ?? "Not added"}</p>
          </div>
          {v && (
            <div className="sm:col-span-2">
              <p className="text-xs text-graphite">Vehicle</p>
              <p className="mt-1 font-medium text-ink">
                {vehicleLabel[v.type] ?? v.type} · {v.model} · {v.plateNumber}
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" className={input} />
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone (optional)" className={input} />
          <input value={photoUrl} onChange={(e) => setPhotoUrl(e.target.value)} placeholder="Profile photo link, https://… (optional)" className={input} />
          <p className="text-xs text-graphite">Your phone number is never shown to other users. Rides use in-app contact.</p>
          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</p>}
          <div className="flex gap-2">
            <button onClick={() => setEditing(false)} className="flex-1 rounded-full border border-cloudline py-2.5 text-sm">Cancel</button>
            <button onClick={save} disabled={busy || name.trim().length < 2} className="flex-1 rounded-full bg-ink py-2.5 text-sm font-medium text-cloud disabled:opacity-40">
              {busy ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
