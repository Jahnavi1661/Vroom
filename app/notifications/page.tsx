"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import { apiRequest, getToken, getUser } from "@/lib/api";
import { getSocket } from "@/lib/socket";

type Notification = {
  id: string;
  type: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
};

export default function NotificationsPage() {
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [signedIn, setSignedIn] = useState(true);
  const [error, setError] = useState("");
  const [target, setTarget] = useState("/find-ride");

  const load = useCallback(async () => {
    try {
      const r = await apiRequest<{ notifications: Notification[]; unreadCount: number }>("/notifications");
      setItems(r.notifications);
      setUnread(r.unreadCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load notifications.");
    }
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token) return setSignedIn(false);
    setTarget(getUser()?.role === "DRIVER" ? "/driver/rides" : "/find-ride");
    load();
    const socket = getSocket(token);
    socket.on("notification:new", load);
    return () => {
      socket.off("notification:new", load);
    };
  }, [load]);

  const markAll = async () => {
    await apiRequest("/notifications/read", { method: "POST", body: JSON.stringify({ all: true }) }).catch(() => {});
    window.dispatchEvent(new Event("vroom:notifications-read"));
    load();
  };

  const markOne = async (n: Notification) => {
    if (n.readAt) return;
    await apiRequest("/notifications/read", { method: "POST", body: JSON.stringify({ ids: [n.id] }) }).catch(() => {});
    window.dispatchEvent(new Event("vroom:notifications-read"));
    load();
  };

  return (
    <main className="min-h-screen bg-cloud">
      <Navbar />
      <div className="mx-auto max-w-2xl px-6 py-10">
        <div className="flex items-center justify-between">
          <h1 className="font-display text-2xl font-semibold text-ink">Notifications</h1>
          {unread > 0 && (
            <button onClick={markAll} className="rounded-full border border-cloudline bg-white px-4 py-2 text-xs font-medium text-ink">
              Mark all read
            </button>
          )}
        </div>

        {!signedIn && (
          <p className="mt-4 rounded-xl bg-lime-soft p-3 text-sm text-ink">
            Please <Link href="/login" className="underline">log in</Link> to see notifications.
          </p>
        )}
        {error && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</p>}

        <div className="mt-5 space-y-3">
          {signedIn && items.length === 0 && !error && (
            <p className="rounded-2xl bg-white p-5 text-center text-sm text-graphite">Nothing yet. Updates about your rides show up here.</p>
          )}
          {items.map((n) => (
            <Link
              key={n.id}
              href={target}
              onClick={() => markOne(n)}
              className={`block rounded-2xl border p-4 ${n.readAt ? "border-cloudline bg-white" : "border-violet/40 bg-violet-soft"}`}
            >
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-medium text-ink">{n.title}</p>
                <p className="flex-shrink-0 text-xs text-graphite">
                  {new Date(n.createdAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                </p>
              </div>
              <p className="mt-1 text-sm text-graphite">{n.body}</p>
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
