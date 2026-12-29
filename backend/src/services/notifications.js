import { prisma } from "../db.js";
import { emitToUser } from "./socket.js";

// The database row is the source of truth; the socket event only nudges open pages.
// A failure here must never break the action that triggered it.
export async function notify(userId, type, title, body, data = null) {
  try {
    const n = await prisma.notification.create({ data: { userId, type, title, body, data } });
    emitToUser(userId, "notification:new", { id: n.id, type, title });
    return n;
  } catch (err) {
    console.error("notify failed", err);
    return null;
  }
}
