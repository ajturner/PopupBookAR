/**
 * Flat geometry for lines and areas, in metres on the ground plane.
 * Points are [x, z] pairs in the scene's local frame.
 */
export type Point2 = [number, number];

export interface Nearest {
  point: Point2;
  distance: number;
}

/** The closest point to `from` on a path of straight segments. */
export function nearestOnPath(from: Point2, path: Point2[]): Nearest | null {
  if (path.length === 0) return null;
  let best: Nearest = { point: path[0], distance: Math.hypot(path[0][0] - from[0], path[0][1] - from[1]) };
  for (let i = 1; i < path.length; i++) {
    const [ax, az] = path[i - 1];
    const [bx, bz] = path[i];
    const dx = bx - ax;
    const dz = bz - az;
    const lengthSquared = dx * dx + dz * dz;
    const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, ((from[0] - ax) * dx + (from[1] - az) * dz) / lengthSquared));
    const point: Point2 = [ax + dx * t, az + dz * t];
    const distance = Math.hypot(point[0] - from[0], point[1] - from[1]);
    if (distance < best.distance) best = { point, distance };
  }
  return best;
}

export function nearestOnPaths(from: Point2, paths: Point2[][]): Nearest | null {
  let best: Nearest | null = null;
  for (const path of paths) {
    const nearest = nearestOnPath(from, path);
    if (nearest && (!best || nearest.distance < best.distance)) best = nearest;
  }
  return best;
}

/**
 * Whether a point is inside a polygon given as rings. A point inside an odd
 * number of rings is inside the area, which also handles holes and
 * multi-part polygons.
 */
export function insideRings(point: Point2, rings: Point2[][]): boolean {
  let inside = false;
  const [px, pz] = point;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i];
      const [xj, zj] = ring[j];
      if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** The longest side of the box around a set of paths. */
export function extentOf(paths: Point2[][]): number {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const path of paths) {
    for (const [x, z] of path) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
  }
  return minX === Infinity ? 0 : Math.max(maxX - minX, maxZ - minZ);
}
