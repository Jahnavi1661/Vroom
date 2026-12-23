import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { wrap } from "../utils/wrap.js";

const router = Router();
router.use(requireAuth);

router.get("/", wrap(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 30, 100);
  const [notifications, unreadCount] = await Promise.all([
    prisma.notification.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: "desc" }, take: limit }),
    prisma.notification.count({ where: { userId: req.user.id, readAt: null } }),
  ]);
  res.json({ notifications, unreadCount });
}));

// { ids: [...] } marks those read; { all: true } marks everything read
router.post("/read", wrap(async (req, res) => {
  const parsed = z.union([z.object({ all: z.literal(true) }), z.object({ ids: z.array(z.string()).min(1).max(100) })]).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Send { all: true } or { ids: [...] }" });
  await prisma.notification.updateMany({
    where: { userId: req.user.id, readAt: null, ...("ids" in parsed.data && { id: { in: parsed.data.ids } }) },
    data: { readAt: new Date() },
  });
  res.json({ ok: true });
}));

export default router;
