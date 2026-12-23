import { haversineKm } from "./distance.js";

// Flat-earth projection in km around (lat0, lng0): accurate enough for city-scale distances
const project = (lat0, lng0) => (lat, lng) => ({
  x: (lng - lng0) * Math.cos((lat0 * Math.PI) / 180) * 111.32,
  y: (lat - lat0) * 110.57,
});

// Distance from a point to the segment a→b, plus where along the segment it falls (0 = a, 1 = b)
export function pointToSegment(p, a, b) {
  const proj = project(a.lat, a.lng);
  const A = proj(a.lat, a.lng);
  const B = proj(b.lat, b.lng);
  const P = proj(p.lat, p.lng);
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const len2 = dx * dx + dy * dy;
  const raw = len2 === 0 ? 0 : ((P.x - A.x) * dx + (P.y - A.y) * dy) / len2;
  const t = Math.max(0, Math.min(1, raw));
  const cx = A.x + t * dx;
  const cy = A.y + t * dy;
  return { distanceKm: Math.hypot(P.x - cx, P.y - cy), t: raw };
}

export const MAX_OFF_ROUTE_KM = 3;
export const WALK_THRESHOLD_KM = 0.3;

/**
 * Does a rider's trip run along a driver's route, in the same direction?
 * Returns null when it does not match.
 */
export function matchRoute(ride, riderPickup, riderDrop) {
  const a = { lat: ride.pickupLat, lng: ride.pickupLng };
  const b = { lat: ride.dropLat, lng: ride.dropLng };
  const pick = pointToSegment(riderPickup, a, b);
  const drop = pointToSegment(riderDrop, a, b);
  if (pick.distanceKm > MAX_OFF_ROUTE_KM || drop.distanceKm > MAX_OFF_ROUTE_KM) return null;
  if (drop.t - pick.t < 0.05) return null; // wrong direction, or too short to share
  const round = (n) => Math.round(n * 100) / 100;
  return {
    pickupOffRouteKm: round(pick.distanceKm),
    dropOffRouteKm: round(drop.distanceKm),
    walkToPickupKm: round(haversineKm(riderPickup.lat, riderPickup.lng, a.lat, a.lng)),
    requiresWalk: pick.distanceKm > WALK_THRESHOLD_KM,
  };
}

// ~110 m grid: two addresses for the same spot normalize to the same key
const cell = (n) => n.toFixed(3);
export const routeKey = (pLat, pLng, dLat, dLng) =>
  `${cell(pLat)},${cell(pLng)}|${cell(dLat)},${cell(dLng)}`;
