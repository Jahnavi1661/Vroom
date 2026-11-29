
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import { apiRequest, saveSession, AuthResponse } from "@/lib/api";

export default function SignupPage() {
  const router = useRouter();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"RIDER" | "DRIVER">("RIDER");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const data = await apiRequest<AuthResponse>("/auth/signup", {
        method: "POST",
        body: JSON.stringify({ name, email, password, role }),
      });

      saveSession(data);

      router.replace(role === "RIDER" ? "/book" : "/driver");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Signup failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-cloud">
      <Navbar />

      <div className="mx-auto flex max-w-md flex-col px-6 py-14">
        <div className="rounded-3xl border border-cloudline bg-white p-8 shadow-sm">
          <h1 className="font-display text-3xl font-semibold text-ink">
            Join Vroom.
          </h1>

          <p className="mt-2 text-sm text-graphite">
            Create your account and get moving.
          </p>

          <form onSubmit={handleSignup} className="mt-8 space-y-5">
            <div>
              <label className="text-sm font-medium text-ink">
                Full name
              </label>
              <input
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                className="mt-2 w-full rounded-xl border border-cloudline px-4 py-3 text-sm outline-none focus:border-violet"
              />
            </div>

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
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="mt-2 w-full rounded-xl border border-cloudline px-4 py-3 text-sm outline-none focus:border-violet"
              />
            </div>

            <div>
              <label className="text-sm font-medium text-ink">
                I want to join as
              </label>

              <div className="mt-2 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setRole("RIDER")}
                  className={`rounded-xl border p-4 text-sm font-medium transition ${
                    role === "RIDER"
                      ? "border-violet bg-violet-soft text-violet"
                      : "border-cloudline text-ink"
                  }`}
                >
                  Rider
                  <span className="mt-1 block text-xs font-normal">
                    Book rides
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setRole("DRIVER")}
                  className={`rounded-xl border p-4 text-sm font-medium transition ${
                    role === "DRIVER"
                      ? "border-violet bg-violet-soft text-violet"
                      : "border-cloudline text-ink"
                  }`}
                >
                  Driver
                  <span className="mt-1 block text-xs font-normal">
                    Earn money
                  </span>
                </button>
              </div>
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
              {loading ? "Creating account..." : "Create account"}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-graphite">
            Already have an account?{" "}
            <Link href="/login" className="font-semibold text-violet">
              Log in
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
