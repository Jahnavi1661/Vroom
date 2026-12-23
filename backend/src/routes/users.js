import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { wrap } from "../utils/wrap.js";
import { routeKey } from "../utils/geo.js";

const router = Router();
router.use(requireAuth);

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);
const place = z.object({ address: z.string().trim().min(2).max(200), lat, lng });

const profileSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    phone: z.string().trim().regex(/^\+?[0-9 ]{7,15}$/, "Enter a valid phone number").nullable(),
    photoUrl: z.string().trim().url().max(500).refine((u) => u.startsWith("https://"), "Use an https link").nullable(),
  })
  .partial();

const placeSchema = z.object({
  kind: z.enum(["HOME", "OFFICE", "OTHER"]),
  name: z.string().trim().min(1).max(40),
  address: z.string().trim().min(2).max(200),
  lat,
  lng,
});

const routeSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  pickup: place,
  drop: place,
});

const publicUser = { id: true, name: true, email: true, role: true, phone: true, photoUrl: true, createdAt: true };

router.get("/me", wrap(async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: { ...publicUser, driverProfile: { select: { isAvailable: true, vehicle: true } } },
  });
  if (!user) return res.status(404).json({ error: "User not found" });
  // No identity verification exists yet, so we never claim a user is verified
  res.json({ user: { ...user, verified: false } });
}));

router.patch("/me", wrap(async (req, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  if (Object.keys(parsed.data).length === 0) return res.status(400).json({ error: "Nothing to update" });
  const user = await prisma.user.update({
    where: { id: req.user.id },
    data: parsed.data,
    select: publicUser,
  });
  res.json({ user });
}));

// Activity numbers, all computed from real records. Rider and driver sections are kept apart.
router.get("/me/stats", wrap(async (req, res) => {
  const now = new Date();

  if (req.user.role === "RIDER") {
    const mine = { riderId: req.user.id };
    const [rideGroups, requestGroups, completedRides, completedCarpool, upcoming] = await Promise.all([
      prisma.ride.groupBy({ by: ["status"], where: mine, _count: true }),
      prisma.rideRequest.groupBy({ by: ["status"], where: mine, _count: true }),
      prisma.ride.aggregate({ where: { ...mine, status: "COMPLETED" }, _sum: { distanceKm: true } }),
      prisma.rideRequest.findMany({
        where: { ...mine, status: "CONFIRMED", postedRide: { status: "COMPLETED" } },
        select: { postedRide: { select: { distanceKm: true } } },
      }),
      prisma.rideRequest.count({
        where: { ...mine, status: "CONFIRMED", postedRide: { status: "OPEN", departureAt: { gt: now } } },
      }),
    ]);
    const n = (groups, s) => groups.find((g) => g.status === s)?._count ?? 0;
    const sum = (groups) => groups.reduce((a, g) => a + g._count, 0);
    const carpoolKm = completedCarpool.reduce((a, r) => a + r.postedRide.distanceKm, 0);
    const activeOnDemand = ["REQUESTED", "ACCEPTED", "ARRIVED", "STARTED"].reduce((a, s) => a + n(rideGroups, s), 0);
    return res.json({
      role: "RIDER",
      rider: {
        totalRequested: sum(rideGroups) + sum(requestGroups),
        completed: n(rideGroups, "COMPLETED") + completedCarpool.length,
        upcoming: activeOnDemand + upcoming,
        cancelled: n(rideGroups, "CANCELLED") + n(requestGroups, "CANCELLED"),
        totalDistanceKm: Math.round(((completedRides._sum.distanceKm ?? 0) + carpoolKm) * 10) / 10,
      },
    });
  }

  const profile = await prisma.driverProfile.findUnique({ where: { userId: req.user.id } });
  if (!profile) {
    return res.json({ role: "DRIVER", driver: { ridesOffered: 0, openRides: 0, completed: 0, cancelled: 0, totalDistanceKm: 0 } });
  }
  const [offered, open, postedDone, postedCancelled, onDemandDone] = await Promise.all([
    prisma.postedRide.count({ where: { driverId: profile.id } }),
    prisma.postedRide.count({ where: { driverId: profile.id, status: "OPEN", departureAt: { gt: now } } }),
    prisma.postedRide.aggregate({ where: { driverId: profile.id, status: "COMPLETED" }, _count: true, _sum: { distanceKm: true } }),
    prisma.postedRide.count({ where: { driverId: profile.id, status: "CANCELLED" } }),
    prisma.ride.aggregate({ where: { driverId: profile.id, status: "COMPLETED" }, _count: true, _sum: { distanceKm: true } }),
  ]);
  res.json({
    role: "DRIVER",
    driver: {
      ridesOffered: offered,
      openRides: open,
      completed: postedDone._count + onDemandDone._count,
      cancelled: postedCancelled,
      totalDistanceKm:
        Math.round(((postedDone._sum.distanceKm ?? 0) + (onDemandDone._sum.distanceKm ?? 0)) * 10) / 10,
    },
  });
}));

// ---- Saved places (Home / Office / Other) ----
router.get("/me/places", wrap(async (req, res) => {
  const places = await prisma.savedLocation.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: "asc" },
  });
  res.json({ places });
}));

router.post("/me/places", wrap(async (req, res) => {
  const parsed = placeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { kind } = parsed.data;

  const count = await prisma.savedLocation.count({ where: { userId: req.user.id } });
  if (count >= 20) return res.status(400).json({ error: "You can save up to 20 places" });
  if (kind !== "OTHER") {
    const dup = await prisma.savedLocation.findFirst({ where: { userId: req.user.id, kind } });
    if (dup) return res.status(409).json({ error: `You already saved a ${kind.toLowerCase()} place. Edit it instead.` });
  }
  const place = await prisma.savedLocation.create({ data: { ...parsed.data, userId: req.user.id } });
  res.status(201).json({ place });
}));

router.patch("/me/places/:id", wrap(async (req, res) => {
  const parsed = placeSchema.omit({ kind: true }).partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const result = await prisma.savedLocation.updateMany({
    where: { id: req.params.id, userId: req.user.id },
    data: parsed.data,
  });
  if (result.count === 0) return res.status(404).json({ error: "Place not found" });
  res.json({ place: await prisma.savedLocation.findUnique({ where: { id: req.params.id } }) });
}));

router.delete("/me/places/:id", wrap(async (req, res) => {
  const result = await prisma.savedLocation.deleteMany({ where: { id: req.params.id, userId: req.user.id } });
  if (result.count === 0) return res.status(404).json({ error: "Place not found" });
  res.json({ ok: true });
}));

// ---- Frequent routes ----
// Completed journeys only: cancelled or merely requested rides never count.
router.get("/me/routes", wrap(async (req, res) => {
  const profile =
    req.user.role === "DRIVER" ? await prisma.driverProfile.findUnique({ where: { userId: req.user.id } }) : null;
  const where =
    req.user.role === "RIDER"
      ? { riderId: req.user.id, status: "COMPLETED" }
      : { driverId: profile?.id ?? "none", status: "COMPLETED" };

  const [rides, saved] = await Promise.all([
    prisma.ride.findMany({
      where,
      select: {
        pickupAddress: true, dropAddress: true, pickupLat: true, pickupLng: true,
        dropLat: true, dropLng: true, createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 500,
    }),
    prisma.savedRoute.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: "asc" } }),
  ]);

  const groups = new Map();
  for (const r of rides) {
    const key = routeKey(r.pickupLat, r.pickupLng, r.dropLat, r.dropLng);
    const g = groups.get(key);
    if (g) g.tripCount += 1;
    else groups.set(key, { routeKey: key, tripCount: 1, ...r }); // newest ride supplies the labels
  }

  const savedKeys = new Set(saved.map((s) => s.routeKey));
  res.json({
    saved: saved.map((s) => ({ ...s, tripCount: groups.get(s.routeKey)?.tripCount ?? 0 })),
    frequent: [...groups.values()]
      .filter((g) => g.tripCount >= 2 && !savedKeys.has(g.routeKey))
      .sort((a, b) => b.tripCount - a.tripCount)
      .slice(0, 10),
  });
}));

router.post("/me/routes", wrap(async (req, res) => {
  const parsed = routeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { name, pickup, drop } = parsed.data;
  const key = routeKey(pickup.lat, pickup.lng, drop.lat, drop.lng);

  const exists = await prisma.savedRoute.findUnique({ where: { userId_routeKey: { userId: req.user.id, routeKey: key } } });
  if (exists) return res.status(409).json({ error: "Route already saved" });

  const route = await prisma.savedRoute.create({
    data: {
      userId: req.user.id,
      name: name ?? null,
      pickupAddress: pickup.address,
      dropAddress: drop.address,
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      dropLat: drop.lat,
      dropLng: drop.lng,
      routeKey: key,
    },
  });
  res.status(201).json({ route });
}));

router.delete("/me/routes/:id", wrap(async (req, res) => {
  const result = await prisma.savedRoute.deleteMany({ where: { id: req.params.id, userId: req.user.id } });
  if (result.count === 0) return res.status(404).json({ error: "Route not found" });
  res.json({ ok: true });
}));

export default router;
