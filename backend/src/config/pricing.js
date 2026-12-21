export const pricing = {
  BIKE:         { baseFare: 22, perKm: 6.5, etaMins: 3 },
  SCOOTER:      { baseFare: 26, perKm: 7.2, etaMins: 5 },
  PREMIUM_MOTO: { baseFare: 38, perKm: 9.8, etaMins: 6 },
};

export const estimateFare = (type, km) =>
  Math.round(pricing[type].baseFare + pricing[type].perKm * km);

export const PLATFORM_FEE_RATE = 0.15;

// baseFare + distanceFare = fare estimate; the platform fee is the cut taken
// from that fare (not added on top), so the rider pays `total`.
export function fareBreakdown(type, km) {
  const { baseFare, perKm } = pricing[type];
  const distanceFare = Math.round(perKm * km * 100) / 100;
  const total = estimateFare(type, km);
  const platformFee = Math.round(total * PLATFORM_FEE_RATE * 100) / 100;
  return { baseFare, distanceFare, platformFee, driverPayout: Math.round((total - platformFee) * 100) / 100, total };
}
