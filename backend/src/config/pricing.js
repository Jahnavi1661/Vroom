export const pricing = {
  BIKE:         { baseFare: 22, perKm: 6.5, etaMins: 3 },
  SCOOTER:      { baseFare: 26, perKm: 7.2, etaMins: 5 },
  PREMIUM_MOTO: { baseFare: 38, perKm: 9.8, etaMins: 6 },
};

export const estimateFare = (type, km) =>
  Math.round(pricing[type].baseFare + pricing[type].perKm * km);