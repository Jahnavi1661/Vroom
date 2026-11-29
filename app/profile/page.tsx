
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import { clearSession, getUser, User } from "@/lib/api";
import { UserRound, Bike, ShieldCheck, LogOut, ArrowLeft } from "lucide-react";
import Link from "next/link";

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

            <section>
              <h2 className="font-display text-lg font-semibold text-ink">
                {isRider ? "Your rides" : "Your driving activity"}
              </h2>

              <div className="mt-3 rounded-2xl bg-cloud p-5">
                <div className="flex items-center gap-3">
                  <ShieldCheck className="text-violet" size={22} />
                  <div>
                    <p className="text-sm font-medium text-ink">
                      {isRider
                        ? "Your ride history"
                        : "Your completed trips"}
                    </p>
                    <p className="mt-1 text-xs text-graphite">
                      We'll connect your real ride records here next.
                    </p>
                  </div>
                </div>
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
