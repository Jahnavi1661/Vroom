import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { wrap } from "../utils/wrap.js";
import { haversineKm } from "../utils/distance.js";

const router = Router();
const driverOnly = [requireAuth, requireRole("DRIVER")];

const vehicleSchema = z.object({
  type: z.enum(["BIKE", "SCOOTER", "PREMIUM_MOTO"]),
  model: z.string().min(2),
  plateNumber: z.string().min(4).transform((s) => s.trim().toUpperCase()),
});

router.post("/vehicle", ...driverOnly, wrap(async (req, res) => {
  const parsed = vehicleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { type, model, plateNumber } = parsed.data;

  const profile = await prisma.driverProfile.upsert({
    where: { userId: req.user.id },
    update: {},
    create: { userId: req.user.id },
  });

  const plateTaken = await prisma.vehicle.findUnique({ where: { plateNumber } });
  if (plateTaken && plateTaken.driverId !== profile.id) {
    return res.status(409).json({ error: "Plate number already registered" });
  }

  const vehicle = await prisma.vehicle.upsert({
    where: { driverId: profile.id },
    update: { type, model, plateNumber },
    create: { driverId: profile.id, type, model, plateNumber },
  });

  res.status(201).json({ vehicle });
}));

router.patch("/me/availability", ...driverOnly, wrap(async (req, res) => {
  const parsed = z.object({ isAvailable: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const profile = await prisma.driverProfile.findUnique({
    where: { userId: req.user.id },
    include: { vehicle: true },
  });
  if (!profile?.vehicle) return res.status(400).json({ error: "Add your vehicle first" });

  const updated = await prisma.driverProfile.update({
    where: { id: profile.id },
    data: { isAvailable: parsed.data.isAvailable },
  });
  res.json({ isAvailable: updated.isAvailable });
}));

router.post("/me/location", ...driverOnly, wrap(async (req, res) => {
  const parsed = z
    .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const profile = await prisma.driverProfile.findUnique({ where: { userId: req.user.id } });
  if (!profile) return res.status(400).json({ error: "Add your vehicle first" });

  await prisma.driverProfile.update({
    where: { id: profile.id },
    data: { lat: parsed.data.lat, lng: parsed.data.lng },
  });
  res.json({ ok: true });
}));

// Open ride requests near this driver, closest first
router.get("/me/requests", ...driverOnly, wrap(async (req, res) => {
  const profile = await prisma.driverProfile.findUnique({
    where: { userId: req.user.id },
    include: { vehicle: true },
  });
  if (!profile?.vehicle) return res.status(400).json({ error: "Add your vehicle first" });
  if (profile.lat == null || profile.lng == null) {
    return res.status(400).json({ error: "Send your location first" });
  }

  const rides = await prisma.ride.findMany({
    where: { status: "REQUESTED", driverId: null, vehicleType: profile.vehicle.type },
    include: { rider: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
    take: 50,
  });

  const requests = rides
    .map((r) => ({
      ...r,
      pickupDistanceKm:
        Math.round(haversineKm(profile.lat, profile.lng, r.pickupLat, r.pickupLng) * 10) / 10,
    }))
    .filter((r) => r.pickupDistanceKm <= 5)
    .sort((a, b) => a.pickupDistanceKm - b.pickupDistanceKm);

  res.json({ requests });
}));

export default router;