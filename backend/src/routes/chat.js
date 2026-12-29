import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../middleware/auth.js";
import { wrap } from "../utils/wrap.js";
import { sendHttpError, HttpError } from "../services/carpool.js";
import { listConversations, getMessages, sendMessage, markRead, resolveConversation } from "../services/chat.js";

const router = Router();
router.use(requireAuth);

// Stops one account flooding a conversation: 30 messages a minute
const sendLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  keyGenerator: (req) => req.user.id,
  validate: { keyGeneratorIpFallback: false },
  message: { error: "You're sending messages too quickly. Wait a moment." },
});

const KINDS = { booking: "booking", group: "ride" };
const kindOf = (req) => {
  const kind = KINDS[req.params.kind];
  if (!kind) throw new HttpError(404, "Conversation not found");
  return kind;
};

router.get("/conversations", wrap(async (req, res) => {
  const conversations = await listConversations(req.user.id);
  res.json({ conversations, unreadTotal: conversations.reduce((n, c) => n + c.unread, 0) });
}));

router.get("/:kind/:id", wrap(async (req, res) => {
  try {
    const conv = await resolveConversation(req.user.id, kindOf(req), req.params.id);
    if (!conv) throw new HttpError(404, "Conversation not found");
    const { participants, ...conversation } = conv;
    res.json({ conversation });
  } catch (err) { sendHttpError(res, err); }
}));

router.get("/:kind/:id/messages", wrap(async (req, res) => {
  try {
    const before = req.query.before ? new Date(String(req.query.before)) : undefined;
    if (before && Number.isNaN(before.getTime())) throw new HttpError(400, "Invalid 'before' date");
    const { conversation, messages, hasMore } = await getMessages(req.user.id, kindOf(req), req.params.id, {
      before,
      limit: req.query.limit,
    });
    const { participants, ...safe } = conversation;
    res.json({ conversation: safe, messages, hasMore });
  } catch (err) { sendHttpError(res, err); }
}));

router.post("/:kind/:id/messages", sendLimiter, wrap(async (req, res) => {
  try {
    const message = await sendMessage(req.user.id, kindOf(req), req.params.id, req.body?.body);
    res.status(201).json({ message });
  } catch (err) { sendHttpError(res, err); }
}));

router.post("/:kind/:id/read", wrap(async (req, res) => {
  try {
    await markRead(req.user.id, kindOf(req), req.params.id);
    res.json({ ok: true });
  } catch (err) { sendHttpError(res, err); }
}));

export default router;
