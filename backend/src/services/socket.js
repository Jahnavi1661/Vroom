import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { prisma } from "../db.js";
import { haversineKm } from "../utils/distance.js";

let io;

const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  heading: z.number().optional(),
  speed: z.number().optional(),
});

export function initSocket(server) {
  io = new Server(server, {
    cors: { origin: process.env.FRONTEND_URL || "http://localhost:3000" },
  });

  // Reject connections without a valid JWT
  io.use((socket, next) => {
    try {
      const payload = jwt.verify(socket.handshake.auth?.token ?? "", process.env.JWT_SECRET);
      socket.user = { id: payload.sub, role: payload.role };
      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    // Personal room: used for requests sent to one specific driver
    socket.join(`user:${socket.user.id}`);

    // Only the rider or assigned driver may watch a ride
    socket.on("join:ride", async (rideId, ack) => {
      try {
        const ride = await prisma.ride.findUnique({
          where: { id: String(rideId) },
          include: { driver: true },
        });
        const ok = ride && (ride.riderId === socket.user.id || ride.driver?.userId === socket.user.id);
        if (!ok) return ack?.({ ok: false, error: "Forbidden" });
        socket.join(`ride:${ride.id}`);
        ack?.({ ok: true });
      } catch {
        ack?.({ ok: false, error: "Server error" });
      }
    });

    socket.on("leave:ride", (rideId) => socket.leave(`ride:${String(rideId)}`));

    // Driver streams location; saved, then forwarded to the rider of their active ride
    socket.on("driver:location", async (data, ack) => {
      try {
        if (socket.user.role !== "DRIVER") return ack?.({ ok: false, error: "Forbidden" });
        const parsed = locationSchema.safeParse(data);
        if (!parsed.success) return ack?.({ ok: false, error: "Invalid location" });
        const { lat, lng, heading, speed } = parsed.data;

        const profile = await prisma.driverProfile.findUnique({ where: { userId: socket.user.id } });
        if (!profile) return ack?.({ ok: false, error: "No driver profile" });
        await prisma.driverProfile.update({ where: { id: profile.id }, data: { lat, lng } });

        const ride = await prisma.ride.findFirst({
          where: { driverId: profile.id, status: { in: ["ACCEPTED", "ARRIVED", "STARTED"] } },
          select: { id: true },
        });
        if (ride) emitRideUpdate(ride.id, "ride:location", { rideId: ride.id, lat, lng, heading, speed });
        ack?.({ ok: true });
      } catch {
        ack?.({ ok: false, error: "Server error" });
      }
    });
  });

  return io;
}

export function emitRideUpdate(rideId, event, payload) {
  io?.to(`ride:${rideId}`).emit(event, payload);
}

// Rider is not in the ride room until they join, so also notify them directly
export function emitToUser(userId, event, payload) {
  io?.to(`user:${userId}`).emit(event, payload);
}

// Tell every online, matching driver within 5 km about a new request
export async function notifyNearbyDrivers(ride) {
  if (!io) return;
  const drivers = await prisma.driverProfile.findMany({
    where: { isAvailable: true, lat: { not: null }, lng: { not: null }, vehicle: { type: ride.vehicleType } },
  });
  for (const d of drivers) {
    const pickupDistanceKm =
      Math.round(haversineKm(d.lat, d.lng, ride.pickupLat, ride.pickupLng) * 10) / 10;
    if (pickupDistanceKm > 5) continue;
    emitToUser(d.userId, "driver:nearbyRequest", {
      rideId: ride.id,
      pickup: { address: ride.pickupAddress, lat: ride.pickupLat, lng: ride.pickupLng },
      drop: { address: ride.dropAddress, lat: ride.dropLat, lng: ride.dropLng },
      fare: ride.fareEstimate,
      distanceKm: ride.distanceKm,
      pickupDistanceKm,
    });
  }
}
