import type { Store } from './types.ts';

export type Position = { latitude: number; longitude: number };

/** Metres between two points (haversine). */
export function distance(a: Position, b: Position): number {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/**
 * The list's stores within `radius` metres, nearest first. Only the list's own stores count,
 * so in a mall the groceries list finds the supermarket and the hardware list the hardware store.
 */
export function nearbyStores(stores: Store[], here: Position, radius = 300): Store[] {
  return stores
    .filter((s) => s.latitude != null && s.longitude != null)
    .map((s) => ({ s, d: distance(here, { latitude: s.latitude!, longitude: s.longitude! }) }))
    .filter((x) => x.d <= radius)
    .sort((a, b) => a.d - b.d)
    .map((x) => x.s);
}
