
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiRequest, clearSession, getToken, getUser, User } from "@/lib/api";
import { getSocket } from "@/lib/socket";
import { Bell, MessageCircle } from "lucide-react";

export default function Navbar() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [mounted, setMounted] = useState(false);

  const [unread, setUnread] = useState(0);
  const [unreadChats, setUnreadChats] = useState(0);

  useEffect(() => {
    setUser(getUser());
    setMounted(true);

    const token = getToken();
    if (!token) return;
    const refresh = () =>
      apiRequest<{ unreadCount: number }>("/notifications?limit=1")
        .then((r) => setUnread(r.unreadCount))
        .catch(() => {});
    const refreshChats = () =>
      apiRequest<{ unreadTotal: number }>("/chat/conversations")
        .then((r) => setUnreadChats(r.unreadTotal))
        .catch(() => {});
    refresh();
    refreshChats();
    const socket = getSocket(token);
    socket.on("notification:new", refresh);
    socket.on("chat:message", refreshChats);
    socket.on("chat:read", refreshChats);
    window.addEventListener("vroom:notifications-read", refresh);
    return () => {
      socket.off("notification:new", refresh);
      socket.off("chat:message", refreshChats);
      socket.off("chat:read", refreshChats);
      window.removeEventListener("vroom:notifications-read", refresh);
    };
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

              <Link href="/messages" aria-label="Messages" className="relative rounded-full px-3 py-2 text-ink/70 hover:text-ink">
                <MessageCircle size={18} />
                {unreadChats > 0 && (
                  <span className="absolute right-1 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-violet px-1 text-[10px] font-semibold text-white">
                    {unreadChats > 9 ? "9+" : unreadChats}
                  </span>
                )}
              </Link>

              <Link href="/notifications" aria-label="Notifications" className="relative rounded-full px-3 py-2 text-ink/70 hover:text-ink">
                <Bell size={18} />
                {unread > 0 && (
                  <span className="absolute right-1 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-violet px-1 text-[10px] font-semibold text-white">
                    {unread > 9 ? "9+" : unread}
                  </span>
                )}
              </Link>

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
