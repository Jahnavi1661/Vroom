
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import RideCard, { HistoryRide } from "@/components/RideCard";
import { apiRequest, clearSession, getUser, User } from "@/lib/api";
import { UserRound, Bike, LogOut, ArrowLeft, Star } from "lucide-react";
import Link from "next/link";

type TabId = "upcoming" | "past" | "cancelled";

const tabs: { id: TabId; label: string; status: string }[] = [
  { id: "upcoming", label: "Upcoming", status: "REQUESTED,ACCEPTED,ARRIVED,STARTED" },
  { id: "past", label: "Past", status: "COMPLETED" },
  { id: "cancelled", label: "Cancelled", status: "CANCELLED" },
];

type Bucket = { trips: number; gross: number; platformFee: number; tips: number; net: number };
type Earnings = { today: Bucket; week: Bucket; month: Bucket; total: Bucket };
type Stats = { totalTrips: number; completionRate: number | null; rating: number | null; ratingCount: number };

const PAGE_SIZE = 10;

export default function ProfilePage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const currentUser = getUser();

    if (!currentUser) {
      router.replace("/login");
      return;
    }

    setUser(currentUser);
    setMounted(true);
  }, [router]);

  const [tab, setTab] = useState<TabId>("past");
  const [rides, setRides] = useState<HistoryRide[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState("");
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [completedCount, setCompletedCount] = useState<number | null>(null);

  const latest = useRef(0);

  const loadPage = useCallback(async (which: TabId, pageNo: number) => {
    const myCall = ++latest.current; // ignore responses from an older tab
    setListLoading(true);
    setListError("");
    try {
      const status = tabs.find((t) => t.id === which)!.status;
      const data = await apiRequest<{ rides: HistoryRide[]; totalPages: number; total: number }>(
        `/rides/me/history?status=${status}&page=${pageNo}&limit=${PAGE_SIZE}`
      );
      if (myCall !== latest.current) return;
      setRides((prev) => (pageNo === 1 ? data.rides : [...prev, ...data.rides]));
      setPage(pageNo);
      setTotalPages(data.totalPages);
      if (which === "past") setCompletedCount(data.total);
    } catch (err) {
      if (myCall === latest.current) setListError(err instanceof Error ? err.message : "Could not load rides.");
    } finally {
      if (myCall === latest.current) setListLoading(false);
    }
  }, []);

  // Reload the list whenever the tab changes
  useEffect(() => {
    if (!mounted) return;
    setRides([]);
    loadPage(tab, 1);
  }, [mounted, tab, loadPage]);

  // Driver-only summary cards; riders get their completed-ride count from the Past tab
  useEffect(() => {
    if (!mounted || user?.role !== "DRIVER") return;
    apiRequest<Earnings>("/drivers/me/earnings").then(setEarnings).catch(() => {});
    apiRequest<Stats>("/drivers/me/stats").then(setStats).catch(() => {});
  }, [mounted, user]);

  function logout() {
    clearSession();
    router.replace("/login");
  }

  if (!mounted || !user) {
    return <main className="min-h-screen bg-cloud" />;
  }

  const isRider = user.role === "RIDER";

  return (
    <main className="min-h-screen bg-cloud">
      <Navbar />

      <div className="mx-auto max-w-3xl px-6 py-10">
        <Link
          href={isRider ? "/book" : "/driver"}
          className="mb-6 inline-flex items-center gap-2 text-sm text-graphite hover:text-ink"
        >
          <ArrowLeft size={16} />
          Back to {isRider ? "booking" : "dashboard"}
        </Link>

        <div className="overflow-hidden rounded-3xl border border-cloudline bg-white shadow-sm">
          <div className="bg-ink px-7 py-9 text-white">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-lime text-ink">
              {isRider ? (
                <UserRound size={32} />
              ) : (
                <Bike size={32} />
              )}
            </div>

            <h1 className="mt-5 font-display text-3xl font-semibold">
              {user.name}
            </h1>

            <p className="mt-1 text-sm text-white/65">{user.email}</p>

            <span className="mt-4 inline-block rounded-full bg-white/10 px-4 py-1.5 text-xs font-medium">
              {isRider ? "Vroom Rider" : "Vroom Driver"}
            </span>
          </div>

          <div className="space-y-6 p-7">
            <section>
              <h2 className="font-display text-lg font-semibold text-ink">
                Account information
              </h2>

              <div className="mt-4 space-y-4">
                <div>
                  <p className="text-xs text-graphite">Full name</p>
                  <p className="mt-1 font-medium text-ink">{user.name}</p>
                </div>

                <div>
                  <p className="text-xs text-graphite">Email address</p>
                  <p className="mt-1 font-medium text-ink">{user.email}</p>
                </div>

                <div>
                  <p className="text-xs text-graphite">Account type</p>
                  <p className="mt-1 font-medium text-ink">
                    {user.role}
                  </p>
                </div>
              </div>
            </section>

            <div className="border-t border-cloudline" />

            {/* Driver: rating + earnings */}
            {!isRider && (
              <>
                <section>
                  <h2 className="font-display text-lg font-semibold text-ink">Rating and stats</h2>
                  <div className="mt-3 grid grid-cols-3 gap-3 text-center">
                    <div className="rounded-2xl bg-cloud p-4">
                      <p className="flex items-center justify-center gap-1 font-display text-xl font-semibold text-ink">
                        <Star size={16} className="fill-ink text-ink" />
                        {stats?.rating ?? "–"}
                      </p>
                      <p className="mt-1 text-xs text-graphite">
                        {stats ? `${stats.ratingCount} ratings` : "rating"}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-cloud p-4">
                      <p className="font-display text-xl font-semibold text-ink">{stats?.totalTrips ?? 0}</p>
                      <p className="mt-1 text-xs text-graphite">trips</p>
                    </div>
                    <div className="rounded-2xl bg-cloud p-4">
                      <p className="font-display text-xl font-semibold text-ink">
                        {stats?.completionRate != null ? `${stats.completionRate}%` : "–"}
                      </p>
                      <p className="mt-1 text-xs text-graphite">completion</p>
                    </div>
                  </div>
                </section>

                <section>
                  <h2 className="font-display text-lg font-semibold text-ink">Earnings</h2>
                  <p className="text-xs text-graphite">After the 15% platform fee, tips included</p>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {(["today", "week", "month", "total"] as const).map((k) => (
                      <div key={k} className="rounded-2xl bg-lime-soft p-4">
                        <p className="text-xs capitalize text-graphite">{k === "total" ? "All time" : k === "week" ? "This week" : k === "month" ? "This month" : "Today"}</p>
                        <p className="mt-1 font-display text-lg font-semibold text-ink">
                          ₹{earnings?.[k].net ?? 0}
                        </p>
                        <p className="text-xs text-graphite">{earnings?.[k].trips ?? 0} trips</p>
                      </div>
                    ))}
                  </div>
                </section>

                <div className="border-t border-cloudline" />
              </>
            )}

            <section>
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-lg font-semibold text-ink">
                  {isRider ? "Your rides" : "Your trips"}
                </h2>
                {isRider && completedCount != null && (
                  <p className="text-xs text-graphite">{completedCount} completed</p>
                )}
              </div>

              <div className="mt-3 flex gap-2">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setTab(t.id)}
                    className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${
                      tab === t.id ? "bg-ink text-white" : "bg-cloud text-graphite hover:text-ink"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="mt-4 space-y-3">
                {rides.map((r) => (
                  <RideCard key={r.id} ride={r} viewerIsRider={isRider} />
                ))}

                {!listLoading && !listError && rides.length === 0 && (
                  <p className="rounded-2xl bg-cloud p-5 text-center text-sm text-graphite">
                    No {tabs.find((t) => t.id === tab)!.label.toLowerCase()} rides yet.
                  </p>
                )}
                {listLoading && <p className="text-center text-sm text-graphite">Loading…</p>}
                {listError && (
                  <p className="rounded-xl bg-red-50 p-3 text-sm text-red-600">{listError}</p>
                )}
                {!listLoading && page < totalPages && (
                  <button
                    onClick={() => loadPage(tab, page + 1)}
                    className="w-full rounded-full border border-cloudline py-2.5 text-sm font-medium text-ink hover:border-violet/50"
                  >
                    Load more
                  </button>
                )}
              </div>
            </section>

            <button
              onClick={logout}
              className="flex w-full items-center justify-center gap-2 rounded-full border border-red-200 py-3 text-sm font-medium text-red-600 hover:bg-red-50"
            >
              <LogOut size={17} />
              Log out
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
