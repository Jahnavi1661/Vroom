export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Straight-line distance is shorter than the road, so we scale it up.
const ROAD_FACTOR = 1.3;

export function tripDistanceKm(pickup, drop) {
  const straight = haversineKm(pickup.lat, pickup.lng, drop.lat, drop.lng);
  return Math.round(straight * ROAD_FACTOR * 10) / 10;
}