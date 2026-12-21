import { Router } from "express";
import { z } from "zod";
import { pricing, estimateFare, fareBreakdown } from "../config/pricing.js";
import { tripDistanceKm } from "../utils/distance.js";

const router = Router();

const point = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

router.post("/estimate", (req, res) => {
  const parsed = z.object({ pickup: point, drop: point }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const { pickup, drop } = parsed.data;
  const distanceKm = tripDistanceKm(pickup, drop);
  const options = Object.keys(pricing).map((type) => ({
    type,
    fare: estimateFare(type, distanceKm),
    etaMins: pricing[type].etaMins,
  }));

  res.json({ distanceKm, options });
});

router.get("/breakdown", (req, res) => {
  const parsed = z
    .object({
      type: z.enum(["BIKE", "SCOOTER", "PREMIUM_MOTO"]),
      distanceKm: z.coerce.number().positive().max(500),
    })
    .safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  res.json(fareBreakdown(parsed.data.type, parsed.data.distanceKm));
});

export default router;