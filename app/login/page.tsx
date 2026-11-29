
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import { apiRequest, saveSession, AuthResponse } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const data = await apiRequest<AuthResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });

      saveSession(data);

      router.replace(
        data.user.role === "RIDER" ? "/book" : "/driver"
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-cloud">
      <Navbar />

      <div className="mx-auto flex max-w-md flex-col px-6 py-16">
        <div className="rounded-3xl border border-cloudline bg-white p-8 shadow-sm">
          <h1 className="font-display text-3xl font-semibold text-ink">
            Welcome back.
          </h1>

          <p className="mt-2 text-sm text-graphite">
            Log in to continue your Vroom journey.
          </p>

          <form onSubmit={handleLogin} className="mt-8 space-y-5">
            <div>
              <label className="text-sm font-medium text-ink">
                Email address
              </label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-2 w-full rounded-xl border border-cloudline px-4 py-3 text-sm outline-none focus:border-violet"
              />
            </div>

            <div>
              <label className="text-sm font-medium text-ink">
                Password
              </label>
              <input
                required
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Your password"
                className="mt-2 w-full rounded-xl border border-cloudline px-4 py-3 text-sm outline-none focus:border-violet"
              />
            </div>

            {error && (
              <p className="rounded-xl bg-red-50 p-3 text-sm text-red-600">
                {error}
              </p>
            )}

            <button
              disabled={loading}
              type="submit"
              className="w-full rounded-full bg-ink py-3.5 text-sm font-medium text-white transition hover:bg-ink/85 disabled:opacity-50"
            >
              {loading ? "Logging in..." : "Log in"}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-graphite">
            New to Vroom?{" "}
            <Link href="/signup" className="font-semibold text-violet">
              Create an account
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
