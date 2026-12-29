"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api";

type Stats = {
  role: "RIDER" | "DRIVER";
  rider?: { totalRequested: number; completed: number; upcoming: number; cancelled: number; totalDistanceKm: number };
  driver?: { ridesOffered: number; openRides: number; completed: number; cancelled: number; totalDistanceKm: number };
};

export default function ActivityStats() {
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    apiRequest<Stats>("/users/me/stats").then(setStats).catch(() => {});
  }, []);

  if (!stats) return null;
  const items =
    stats.role === "RIDER" && stats.rider
      ? [
          ["Rides requested", stats.rider.totalRequested],
          ["Completed", stats.rider.completed],
          ["Upcoming", stats.rider.upcoming],
          ["Cancelled", stats.rider.cancelled],
          ["Distance travelled", `${stats.rider.totalDistanceKm} km`],
        ]
      : stats.driver
        ? [
            ["Rides offered", stats.driver.ridesOffered],
            ["Open now", stats.driver.openRides],
            ["Completed", stats.driver.completed],
            ["Cancelled", stats.driver.cancelled],
            ["Distance driven", `${stats.driver.totalDistanceKm} km`],
          ]
        : [];

  return (
    <section>
      <h2 className="font-display text-lg font-semibold text-ink">
        {stats.role === "RIDER" ? "Your rider activity" : "Your driver activity"}
      </h2>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {items.map(([label, value]) => (
          <div key={label as string} className="rounded-2xl bg-cloud p-4">
            <p className="font-display text-xl font-semibold text-ink">{value}</p>
            <p className="mt-1 text-xs text-graphite">{label}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
