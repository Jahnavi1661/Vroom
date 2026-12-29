import { prisma } from "../db.js";
import { emitToUser } from "./socket.js";
import { HttpError } from "./carpool.js";

export const MAX_BODY = 1000;

// A rider and driver may chat from the moment the driver accepts (so they can sort out pickup before
// the rider pays) until the booking ends. Finished or cancelled chats stay readable, but not writable.
const DIRECT_WRITABLE = ["PENDING_PAYMENT", "CONFIRMED", "IN_PROGRESS"];
// Only riders who have paid belong to a ride's group chat
const GROUP_MEMBER = ["CONFIRMED", "IN_PROGRESS", "COMPLETED"];
const GROUP_WRITABLE_BOOKING = ["CONFIRMED", "IN_PROGRESS"];
const GROUP_WRITABLE_RIDE = ["OPEN", "IN_PROGRESS"];

const userSel = { select: { id: true, name: true } };
const routeOf = (ride) => `${ride.pickupAddress} → ${ride.dropAddress}`;
export const keyOf = (kind, id) => `${kind}:${id}`;

const bookingInclude = {
  rider: userSel,
  postedRide: { include: { driver: { include: { user: userSel } } } },
};

// Build the private rider-driver conversation for a booking, or null if this user is not part of it
function directFromBooking(userId, b) {
  const driver = b.postedRide.driver.user;
  if (userId !== b.riderId && userId !== driver.id) return null;
  const other = userId === b.riderId ? driver : b.rider;
  const canSend = DIRECT_WRITABLE.includes(b.status);
  return {
    kind: "booking",
    id: b.id,
    key: keyOf("booking", b.id),
    title: other.name,
    subtitle: routeOf(b.postedRide),
    departureAt: b.postedRide.departureAt,
    participants: [b.riderId, driver.id],
    canSend,
    closedReason: canSend ? null : b.status === "COMPLETED" ? "This ride is finished." : "This booking is cancelled.",
  };
}

// Group conversation for a posted ride: the driver plus every paid rider. It exists once two riders have
// paid, and stays after that so earlier messages are not lost if one rider leaves.
async function groupFromRide(userId, rideId) {
  const ride = await prisma.postedRide.findUnique({
    where: { id: rideId },
    include: {
      driver: { include: { user: userSel } },
      bookings: { where: { status: { in: GROUP_MEMBER } }, include: { rider: userSel } },
    },
  });
  if (!ride) return null;
  const driver = ride.driver.user;
  const members = new Map([[driver.id, driver.name]]);
  for (const b of ride.bookings) members.set(b.riderId, b.rider.name);
  if (!members.has(userId)) return null;

  const key = keyOf("ride", ride.id);
  if (ride.bookings.length < 2) {
    const any = await prisma.message.findFirst({ where: { conversationKey: key }, select: { id: true } });
    if (!any) return null;
  }
  const myBooking = ride.bookings.find((b) => b.riderId === userId);
  const memberCanWrite = userId === driver.id || (myBooking && GROUP_WRITABLE_BOOKING.includes(myBooking.status));
  const canSend = Boolean(memberCanWrite && GROUP_WRITABLE_RIDE.includes(ride.status));
  return {
    kind: "ride",
    id: ride.id,
    key,
    title: `Group chat · ${members.size - 1} rider${members.size - 1 === 1 ? "" : "s"}`,
    subtitle: routeOf(ride),
    departureAt: ride.departureAt,
    participants: [...members.keys()],
    memberNames: Object.fromEntries(members),
    canSend,
    closedReason: canSend ? null : "This chat is closed.",
  };
}

// Returns the conversation if the user may see it, otherwise null (also when it does not exist,
// so nobody can probe for other people's bookings)
export async function resolveConversation(userId, kind, id) {
  if (kind === "booking") {
    const b = await prisma.booking.findUnique({ where: { id }, include: bookingInclude });
    return b ? directFromBooking(userId, b) : null;
  }
  if (kind === "ride") return groupFromRide(userId, id);
  return null;
}

async function requireConversation(userId, kind, id) {
  const conv = await resolveConversation(userId, kind, id);
  if (!conv) throw new HttpError(404, "Conversation not found");
  return conv;
}

const publicMessage = (m) => ({
  id: m.id,
  conversationKey: m.conversationKey,
  senderId: m.senderId,
  senderName: m.sender?.name ?? null,
  body: m.body,
  createdAt: m.createdAt,
});

export async function getMessages(userId, kind, id, { before, limit = 50 } = {}) {
  const conversation = await requireConversation(userId, kind, id);
  const take = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const rows = await prisma.message.findMany({
    where: { conversationKey: conversation.key, ...(before && { createdAt: { lt: before } }) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    include: { sender: userSel },
  });
  const hasMore = rows.length > take;
  const messages = rows.slice(0, take).reverse().map(publicMessage);
  return { conversation, messages, hasMore };
}

export async function markRead(userId, kind, id) {
  const conv = await requireConversation(userId, kind, id);
  const now = new Date();
  await prisma.chatRead.upsert({
    where: { userId_conversationKey: { userId, conversationKey: conv.key } },
    create: { userId, conversationKey: conv.key, lastReadAt: now },
    update: { lastReadAt: now },
  });
  emitToUser(userId, "chat:read", { conversationKey: conv.key });
}

export async function sendMessage(userId, kind, id, rawBody) {
  const body = String(rawBody ?? "").trim();
  if (!body) throw new HttpError(400, "Message cannot be empty");
  if (body.length > MAX_BODY) throw new HttpError(400, `Message is too long (max ${MAX_BODY} characters)`);

  const conv = await requireConversation(userId, kind, id);
  if (!conv.canSend) throw new HttpError(403, conv.closedReason || "You can't send messages here");

  const msg = await prisma.message.create({
    data: { conversationKey: conv.key, senderId: userId, body },
    include: { sender: userSel },
  });
  // Sending counts as having read everything up to now
  await prisma.chatRead.upsert({
    where: { userId_conversationKey: { userId, conversationKey: conv.key } },
    create: { userId, conversationKey: conv.key, lastReadAt: msg.createdAt },
    update: { lastReadAt: msg.createdAt },
  });

  const message = publicMessage(msg);
  // Pushed to each person's own room, computed now, so someone who has left a group stops receiving it
  for (const uid of conv.participants) emitToUser(uid, "chat:message", { conversationKey: conv.key, message });
  return message;
}

// Every conversation the user belongs to, newest activity first, with unread counts
export async function listConversations(userId) {
  const bookings = await prisma.booking.findMany({
    where: { OR: [{ riderId: userId }, { postedRide: { driver: { userId } } }] },
    orderBy: { createdAt: "desc" },
    take: 60,
    include: bookingInclude,
  });

  const convs = [];
  const rideIds = new Set();
  for (const b of bookings) {
    const c = directFromBooking(userId, b);
    if (c) convs.push(c);
    const isDriver = b.postedRide.driver.user.id === userId;
    if (isDriver || GROUP_MEMBER.includes(b.status)) rideIds.add(b.postedRideId);
  }
  const groups = await Promise.all([...rideIds].map((rid) => groupFromRide(userId, rid)));
  convs.push(...groups.filter(Boolean));

  const enriched = await Promise.all(
    convs.map(async (c) => {
      const [last, read] = await Promise.all([
        prisma.message.findFirst({
          where: { conversationKey: c.key },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          include: { sender: userSel },
        }),
        prisma.chatRead.findUnique({ where: { userId_conversationKey: { userId, conversationKey: c.key } } }),
      ]);
      const unread = last
        ? await prisma.message.count({
            where: {
              conversationKey: c.key,
              senderId: { not: userId },
              createdAt: { gt: read?.lastReadAt ?? new Date(0) },
            },
          })
        : 0;
      const { participants, ...rest } = c;
      return { ...rest, lastMessage: last ? publicMessage(last) : null, unread };
    })
  );

  // An empty, closed conversation (e.g. a cancelled booking nobody wrote in) is just noise
  const visible = enriched.filter((c) => c.lastMessage || c.canSend);
  visible.sort(
    (a, b) =>
      new Date(b.lastMessage?.createdAt ?? b.departureAt).getTime() -
      new Date(a.lastMessage?.createdAt ?? a.departureAt).getTime()
  );
  return visible;
}
