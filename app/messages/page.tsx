"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Send, Users } from "lucide-react";
import Navbar from "@/components/Navbar";
import { apiRequest, getToken, getUser } from "@/lib/api";
import { getSocket } from "@/lib/socket";
import {
  ChatMessage,
  Conversation,
  ConversationSummary,
  MAX_MESSAGE_LENGTH,
  chatPath,
  formatMessageTime,
} from "@/lib/chat";

type Active = { kind: Conversation["kind"]; id: string; key: string };

export default function MessagesPage() {
  const [signedIn, setSignedIn] = useState(true);
  const [me, setMe] = useState<string | null>(null);
  const [list, setList] = useState<ConversationSummary[]>([]);
  const [listLoaded, setListLoaded] = useState(false);
  const [active, setActive] = useState<Active | null>(null);
  const [conv, setConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [threadLoading, setThreadLoading] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<Active | null>(null);
  activeRef.current = active;

  const loadList = useCallback(async () => {
    try {
      const r = await apiRequest<{ conversations: ConversationSummary[] }>("/chat/conversations");
      setList(r.conversations);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your chats.");
    } finally {
      setListLoaded(true);
    }
  }, []);

  const markRead = useCallback((a: Active) => {
    apiRequest(`${chatPath(a.kind, a.id)}/read`, { method: "POST" })
      .then(() => {
        setList((l) => l.map((c) => (c.key === a.key ? { ...c, unread: 0 } : c)));
      })
      .catch(() => {});
  }, []);

  const openConversation = useCallback(
    async (a: Active) => {
      setActive(a);
      setThreadLoading(true);
      setError("");
      setMessages([]);
      setConv(null);
      try {
        const r = await apiRequest<{ conversation: Conversation; messages: ChatMessage[]; hasMore: boolean }>(
          `${chatPath(a.kind, a.id)}/messages`
        );
        // The user may have clicked another chat while this one loaded
        if (activeRef.current?.key !== a.key) return;
        setConv(r.conversation);
        setMessages(r.messages);
        setHasMore(r.hasMore);
        markRead(a);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not open this chat.");
        setActive(null);
      } finally {
        setThreadLoading(false);
      }
    },
    [markRead]
  );

  useEffect(() => {
    const token = getToken();
    if (!token) return setSignedIn(false);
    setMe(getUser()?.id ?? null);
    loadList();

    // Deep links: /messages?booking=<id> opens a private chat, ?group=<rideId> a group chat
    const q = new URLSearchParams(window.location.search);
    const booking = q.get("booking");
    const group = q.get("group");
    if (booking) openConversation({ kind: "booking", id: booking, key: `booking:${booking}` });
    else if (group) openConversation({ kind: "ride", id: group, key: `ride:${group}` });

    const socket = getSocket(token);
    const onMessage = (p: { conversationKey: string; message: ChatMessage }) => {
      const a = activeRef.current;
      if (a && a.key === p.conversationKey) {
        setMessages((m) => (m.some((x) => x.id === p.message.id) ? m : [...m, p.message]));
        if (p.message.senderId !== getUser()?.id) markRead(a);
      }
      loadList();
    };
    const onRead = () => loadList();
    socket.on("chat:message", onMessage);
    socket.on("chat:read", onRead);
    return () => {
      socket.off("chat:message", onMessage);
      socket.off("chat:read", onRead);
    };
  }, [loadList, openConversation, markRead]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, active?.key]);

  const loadEarlier = async () => {
    if (!active || messages.length === 0) return;
    try {
      const r = await apiRequest<{ messages: ChatMessage[]; hasMore: boolean }>(
        `${chatPath(active.kind, active.id)}/messages?before=${encodeURIComponent(messages[0].createdAt)}`
      );
      setMessages((m) => [...r.messages, ...m]);
      setHasMore(r.hasMore);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load earlier messages.");
    }
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!active || !body || sending) return;
    setSending(true);
    setError("");
    try {
      const r = await apiRequest<{ message: ChatMessage }>(`${chatPath(active.kind, active.id)}/messages`, {
        method: "POST",
        body: JSON.stringify({ body }),
      });
      // The socket may deliver the same message first, so skip it if it is already shown
      setMessages((m) => (m.some((x) => x.id === r.message.id) ? m : [...m, r.message]));
      setText("");
      loadList();
    } catch (err) {
      // The text stays in the box so nothing the user typed is lost
      setError(err instanceof Error ? err.message : "Message not sent. Try again.");
    } finally {
      setSending(false);
    }
  };

  const select = (c: ConversationSummary) => {
    window.history.replaceState(null, "", `/messages?${c.kind === "booking" ? "booking" : "group"}=${c.id}`);
    openConversation({ kind: c.kind, id: c.id, key: c.key });
  };

  const back = () => {
    window.history.replaceState(null, "", "/messages");
    setActive(null);
    setConv(null);
    loadList();
  };

  if (!signedIn) {
    return (
      <main className="min-h-screen bg-cloud">
        <Navbar />
        <div className="mx-auto max-w-md px-6 py-20 text-center">
          <p className="text-graphite">Log in to see your messages.</p>
          <Link href="/login" className="mt-4 inline-block rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-white">
            Log in
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-cloud">
      <Navbar />
      <div className="mx-auto max-w-5xl px-6 py-8">
        <h1 className="font-display text-2xl font-semibold text-ink">Messages</h1>
        <p className="mt-1 text-sm text-graphite">
          Chat with your driver or riders inside Vroom. Your phone number is never shared.
        </p>

        {error && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</p>}

        <div className="mt-6 grid overflow-hidden rounded-2xl border border-cloudline bg-white md:grid-cols-[320px_1fr]" style={{ minHeight: 480 }}>
          {/* Conversation list: on small screens it hides while a chat is open */}
          <aside className={`border-cloudline md:border-r ${active ? "hidden md:block" : "block"}`}>
            {!listLoaded ? (
              <p className="p-5 text-sm text-graphite">Loading chats...</p>
            ) : list.length === 0 ? (
              <p className="p-5 text-sm text-graphite">
                No chats yet. A chat opens once a driver accepts your seat request.
              </p>
            ) : (
              <ul className="divide-y divide-cloudline">
                {list.map((c) => (
                  <li key={c.key}>
                    <button
                      onClick={() => select(c)}
                      className={`w-full p-4 text-left hover:bg-cloud ${active?.key === c.key ? "bg-cloud" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="flex items-center gap-1.5 truncate text-sm font-medium text-ink">
                          {c.kind === "ride" && <Users size={14} className="shrink-0 text-violet" />}
                          {c.title}
                        </p>
                        {c.unread > 0 && (
                          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-violet px-1.5 text-[11px] font-semibold text-white">
                            {c.unread > 9 ? "9+" : c.unread}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-graphite">{c.subtitle}</p>
                      <p className={`mt-1 truncate text-xs ${c.unread > 0 ? "font-medium text-ink" : "text-graphite"}`}>
                        {c.lastMessage
                          ? `${c.lastMessage.senderId === me ? "You: " : ""}${c.lastMessage.body}`
                          : "No messages yet"}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>

          <section className={`flex-col ${active ? "flex" : "hidden md:flex"}`} style={{ minHeight: 480 }}>
            {!active ? (
              <div className="m-auto p-8 text-center text-sm text-graphite">Select a chat to start talking.</div>
            ) : (
              <>
                <header className="flex items-center gap-3 border-b border-cloudline p-4">
                  <button onClick={back} aria-label="Back to chats" className="md:hidden">
                    <ArrowLeft size={18} />
                  </button>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">{conv?.title ?? "Loading..."}</p>
                    {conv && (
                      <p className="truncate text-xs text-graphite">
                        {conv.subtitle}
                        {conv.kind === "ride" && conv.memberNames
                          ? ` · ${Object.values(conv.memberNames).join(", ")}`
                          : ""}
                      </p>
                    )}
                  </div>
                </header>

                <div className="flex-1 space-y-2 overflow-y-auto p-4" style={{ maxHeight: 440 }}>
                  {threadLoading && <p className="text-center text-xs text-graphite">Loading messages...</p>}
                  {hasMore && (
                    <button onClick={loadEarlier} className="mx-auto block text-xs font-medium text-violet">
                      Load earlier messages
                    </button>
                  )}
                  {!threadLoading && messages.length === 0 && (
                    <p className="py-8 text-center text-sm text-graphite">
                      No messages yet. Say hello and agree where to meet.
                    </p>
                  )}
                  {messages.map((m) => {
                    const mine = m.senderId === me;
                    return (
                      <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                        <div className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm ${mine ? "bg-ink text-cloud" : "bg-cloud text-ink"}`}>
                          {!mine && conv?.kind === "ride" && (
                            <p className="mb-0.5 text-[11px] font-medium text-violet">{m.senderName ?? "Rider"}</p>
                          )}
                          <p className="whitespace-pre-wrap break-words">{m.body}</p>
                          <p className={`mt-1 text-[10px] ${mine ? "text-cloud/60" : "text-graphite"}`}>
                            {formatMessageTime(m.createdAt)}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                  <div ref={bottomRef} />
                </div>

                {conv && !conv.canSend ? (
                  <p className="border-t border-cloudline bg-cloud p-4 text-center text-xs text-graphite">
                    {conv.closedReason ?? "You can't send messages in this chat."}
                  </p>
                ) : (
                  <form onSubmit={send} className="flex items-center gap-2 border-t border-cloudline p-3">
                    <input
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      maxLength={MAX_MESSAGE_LENGTH}
                      placeholder="Write a message"
                      disabled={!conv}
                      className="flex-1 rounded-full border border-cloudline px-4 py-2.5 text-sm outline-none focus:border-violet"
                    />
                    <button
                      type="submit"
                      disabled={sending || !text.trim() || !conv}
                      aria-label="Send"
                      className="flex h-10 w-10 items-center justify-center rounded-full bg-ink text-cloud disabled:opacity-40"
                    >
                      <Send size={16} />
                    </button>
                  </form>
                )}
              </>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
