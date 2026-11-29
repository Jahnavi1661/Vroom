
export async function geocodeAddress(address: string) {
  const response = await fetch(
    `https://photon.komoot.io/api/?q=${encodeURIComponent(address)}&limit=1`
  );

  if (!response.ok) throw new Error("Address search failed");

  const data = await response.json();
  const feature = data.features?.[0];

  if (!feature) {
    throw new Error(`Could not find location: ${address}`);
  }

  const [lng, lat] = feature.geometry.coordinates;
  return { lat, lng };
}
