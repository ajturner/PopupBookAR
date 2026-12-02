/** Checks how much of a layer is actually near the viewer, before anyone switches it on. */
import type { LatLon } from "../shared/geo";

/** How far around the viewer counts as "nearby", in metres. */
export const NEARBY_RADIUS = 250;

/**
 * Number of features within `radius` metres of a point, or null when the
 * service can't be asked (offline, private, or not a spatial layer).
 */
export async function countNearby(layerUrl: string, center: LatLon, radius = NEARBY_RADIUS, signal?: AbortSignal): Promise<number | null> {
  // A service address without a layer number means its first layer.
  const url = /\/\d+$/.test(layerUrl) ? layerUrl : `${layerUrl}/0`;
  const params = new URLSearchParams({
    f: "json",
    where: "1=1",
    geometry: `${center.lon},${center.lat}`,
    geometryType: "esriGeometryPoint",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    distance: String(radius),
    units: "esriSRUnit_Meter",
    returnCountOnly: "true",
  });
  try {
    const timeout = AbortSignal.timeout(10_000);
    const response = await fetch(`${url}/query?${params}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) return null;
    const body = await response.json();
    return typeof body.count === "number" ? body.count : null;
  } catch {
    return null;
  }
}

/** Run a task for every item, a few at a time, so dozens of services aren't hit at once. */
export async function eachLimited<T>(items: T[], limit: number, task: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      await task(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export interface Counted<T> {
  item: T;
  /** Features nearby; null when unknown. */
  count: number | null;
}

/**
 * Split checked layers into those with something nearby (most first), those
 * that couldn't be checked, and those with nothing here.
 */
export function arrangeByCount<T>(counted: Counted<T>[]): { nearby: Counted<T>[]; unknown: Counted<T>[]; empty: Counted<T>[] } {
  return {
    nearby: counted.filter((c) => (c.count ?? 0) > 0).sort((a, b) => b.count! - a.count!),
    unknown: counted.filter((c) => c.count === null),
    empty: counted.filter((c) => c.count === 0),
  };
}
