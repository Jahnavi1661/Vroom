
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { clearSession, getUser, User } from "@/lib/api";

export default function Navbar() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setUser(getUser());
    setMounted(true);
  }, []);

  function logout() {
    clearSession();
    setUser(null);
    router.push("/");
  }

  return (
    <header className="border-b border-cloudline/80 bg-white">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <Link href="/" className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink font-display font-bold text-lime">
            V
          </span>
          <span className="font-display text-lg font-semibold tracking-tight">
            Vroom
          </span>
        </Link>

        <nav className="flex items-center gap-2">
          {mounted && user ? (
            <>
              {user.role === "RIDER" ? (
                <>
                  <Link href="/book" className="rounded-full px-3 py-2 text-sm font-medium text-ink/70">
                    Book a ride
                  </Link>
                  <Link href="/find-ride" className="rounded-full px-3 py-2 text-sm font-medium text-ink/70">
                    Carpool
                  </Link>
                </>
              ) : (
                <>
                  <Link href="/driver" className="rounded-full px-3 py-2 text-sm font-medium text-ink/70">
                    Dashboard
                  </Link>
                  <Link href="/driver/rides" className="rounded-full px-3 py-2 text-sm font-medium text-ink/70">
                    My rides
                  </Link>
                </>
              )}

              <Link
                href="/profile"
                className="rounded-full px-3 py-2 text-sm font-medium text-ink/70 hover:text-ink"
              >
                Profile
              </Link>

              <button
                onClick={logout}
                className="rounded-full bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink/85"
              >
                Log out
              </button>
            </>
          ) : mounted ? (
            <>
              <Link href="/login" className="rounded-full px-3 py-2 text-sm font-medium text-ink">
                Log in
              </Link>
              <Link href="/signup" className="rounded-full bg-ink px-4 py-2 text-sm font-medium text-white">
                Sign up
              </Link>
            </>
          ) : null}
        </nav>
      </div>
    </header>
  );
}
