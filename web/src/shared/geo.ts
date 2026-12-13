/** WGS84 helpers for placing geographic features in a local metric frame. */

const EARTH_RADIUS = 6378137;
const DEG = Math.PI / 180;

export interface LatLon {
  lat: number;
  lon: number;
}

export interface EastNorth {
  east: number;
  north: number;
}

/**
 * Offset in metres from an origin on a local tangent plane.
 * Accurate to centimetres over the few-kilometre ranges the lens works at.
 */
export function toEastNorth(point: LatLon, origin: LatLon): EastNorth {
  return {
    east: (point.lon - origin.lon) * DEG * EARTH_RADIUS * Math.cos(origin.lat * DEG),
    north: (point.lat - origin.lat) * DEG * EARTH_RADIUS,
  };
}

export function fromEastNorth(offset: EastNorth, origin: LatLon): LatLon {
  return {
    lat: origin.lat + offset.north / EARTH_RADIUS / DEG,
    lon: origin.lon + offset.east / (EARTH_RADIUS * Math.cos(origin.lat * DEG)) / DEG,
  };
}

export function distanceMeters(a: LatLon, b: LatLon): number {
  const { east, north } = toEastNorth(a, b);
  return Math.hypot(east, north);
}

/** [west, south, east, north] box reaching `radius` metres from a point. */
export function boundsAround(center: LatLon, radius: number): [number, number, number, number] {
  const sw = fromEastNorth({ east: -radius, north: -radius }, center);
  const ne = fromEastNorth({ east: radius, north: radius }, center);
  return [sw.lon, sw.lat, ne.lon, ne.lat];
}

/** Wrap an angle in degrees to [0, 360). */
export function normalizeDegrees(angle: number): number {
  return ((angle % 360) + 360) % 360;
}

export function formatDistance(meters: number): string {
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

/** Compass bearing from `from` to `to`, degrees clockwise from true north. Good for short distances. */
export function bearingDegrees(from: LatLon, to: LatLon): number {
  const { east, north } = toEastNorth(to, from);
  return normalizeDegrees((Math.atan2(east, north) * 180) / Math.PI);
}
