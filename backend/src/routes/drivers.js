import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { wrap } from "../utils/wrap.js";
import { haversineKm } from "../utils/distance.js";
import { PLATFORM_FEE_RATE } from "../config/pricing.js";

const router = Router();
const driverOnly = [requireAuth, requireRole("DRIVER")];

const vehicleSchema = z.object({
  type: z.enum(["BIKE", "SCOOTER", "PREMIUM_MOTO", "CAR"]),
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

const vehicleInclude = { user: { select: { name: true, email: true } }, vehicle: true };

async function getProfile(userId) {
  return prisma.driverProfile.findUnique({ where: { userId }, include: vehicleInclude });
}

// Rating and trip stats for a driver profile
async function driverStats(profileId) {
  const [completed, cancelled, accepted, rated] = await Promise.all([
    prisma.ride.count({ where: { driverId: profileId, status: "COMPLETED" } }),
    prisma.ride.count({ where: { driverId: profileId, status: "CANCELLED", cancelledBy: "DRIVER" } }),
    prisma.ride.count({ where: { driverId: profileId } }),
    prisma.ride.aggregate({
      where: { driverId: profileId, rating: { not: null } },
      _avg: { rating: true },
      _count: { rating: true },
    }),
  ]);
  return {
    totalTrips: completed,
    // Share of rides this driver accepted and did not later cancel
    completionRate: accepted ? Math.round(((accepted - cancelled) / accepted) * 100) : null,
    rating: rated._avg.rating == null ? null : Math.round(rated._avg.rating * 10) / 10,
    ratingCount: rated._count.rating,
  };
}

router.get("/me", ...driverOnly, wrap(async (req, res) => {
  const profile = await getProfile(req.user.id);
  if (!profile) return res.status(404).json({ error: "Driver profile not set up yet" });
  res.json({ profile, stats: await driverStats(profile.id) });
}));

router.get("/me/stats", ...driverOnly, wrap(async (req, res) => {
  const profile = await getProfile(req.user.id);
  if (!profile) return res.status(404).json({ error: "Driver profile not set up yet" });
  res.json(await driverStats(profile.id));
}));

router.patch("/me/vehicle", ...driverOnly, wrap(async (req, res) => {
  const parsed = vehicleSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  if (Object.keys(parsed.data).length === 0) return res.status(400).json({ error: "Nothing to update" });

  const profile = await getProfile(req.user.id);
  if (!profile?.vehicle) return res.status(400).json({ error: "Add your vehicle first" });

  const { plateNumber } = parsed.data;
  if (plateNumber) {
    const taken = await prisma.vehicle.findUnique({ where: { plateNumber } });
    if (taken && taken.driverId !== profile.id) {
      return res.status(409).json({ error: "Plate number already registered" });
    }
  }
  // Changing vehicle type mid-ride would break matching
  if (parsed.data.type) {
    const busy = await prisma.ride.findFirst({
      where: { driverId: profile.id, status: { in: ["ACCEPTED", "ARRIVED", "STARTED"] } },
    });
    if (busy) return res.status(409).json({ error: "Finish your active ride first" });
  }

  const vehicle = await prisma.vehicle.update({ where: { driverId: profile.id }, data: parsed.data });
  res.json({ vehicle });
}));

// Earnings from completed rides: gross fare, 15% platform fee, net payout, tips
router.get("/me/earnings", ...driverOnly, wrap(async (req, res) => {
  const profile = await getProfile(req.user.id);
  if (!profile) return res.status(404).json({ error: "Driver profile not set up yet" });

  const rides = await prisma.ride.findMany({
    where: { driverId: profile.id, status: "COMPLETED" },
    select: { fareEstimate: true, tipAmount: true, completedAt: true, createdAt: true },
  });

  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfWeek = new Date(startOfDay);
  startOfWeek.setDate(startOfDay.getDate() - ((startOfDay.getDay() + 6) % 7)); // Monday
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const empty = () => ({ trips: 0, gross: 0, platformFee: 0, tips: 0, net: 0 });
  const summary = { today: empty(), week: empty(), month: empty(), total: empty() };

  for (const r of rides) {
    const at = r.completedAt ?? r.createdAt;
    const fee = Math.round(r.fareEstimate * PLATFORM_FEE_RATE * 100) / 100;
    const tip = r.tipAmount ?? 0;
    const buckets = ["total"];
    if (at >= startOfMonth) buckets.push("month");
    if (at >= startOfWeek) buckets.push("week");
    if (at >= startOfDay) buckets.push("today");
    for (const b of buckets) {
      const s = summary[b];
      s.trips += 1;
      s.gross += r.fareEstimate;
      s.platformFee += fee;
      s.tips += tip;
      s.net += r.fareEstimate - fee + tip;
    }
  }
  for (const s of Object.values(summary)) {
    s.platformFee = Math.round(s.platformFee * 100) / 100;
    s.net = Math.round(s.net * 100) / 100;
  }
  res.json(summary);
}));

// Rides this driver took on (accepted, completed or cancelled afterwards)
router.get("/me/requests/history", ...driverOnly, wrap(async (req, res) => {
  const parsed = z
    .object({
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(50).default(10),
    })
    .safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { page, limit } = parsed.data;

  const profile = await getProfile(req.user.id);
  if (!profile) return res.json({ rides: [], page, limit, total: 0, totalPages: 0 });

  const where = { driverId: profile.id };
  const [total, rides] = await Promise.all([
    prisma.ride.count({ where }),
    prisma.ride.findMany({
      where,
      include: { rider: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  res.json({ rides, page, limit, total, totalPages: Math.ceil(total / limit) });
}));

export default router;