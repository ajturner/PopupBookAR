/**
 * Lining the drawn features up with the real world from matched points:
 * "this marker belongs there". One match corrects position; two or more,
 * far enough apart, correct rotation as well.
 *
 * The feature frame is placed in the world by turning it about the vertical
 * axis and then moving it:  world = turn(yaw) · local + offset.
 * Points are [x, z] on the ground.
 */
import type { Point2 } from "./shapes";

export interface Match {
  /** Which feature this is; matching the same feature again replaces its match. */
  key: string;
  /** Where the feature is in the feature frame. */
  local: Point2;
  /** Where the person says it really is. */
  world: Point2;
}

export interface Placement {
  yaw: number;
  x: number;
  z: number;
}

/** Matches closer together than this can't say anything reliable about rotation. */
export const MIN_SPREAD = 5;

/** Turn a point about the vertical axis, the way the scene does. */
export function turn([x, z]: Point2, yaw: number): Point2 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [x * c + z * s, -x * s + z * c];
}

export function spread(matches: Match[]): number {
  let widest = 0;
  for (const a of matches) for (const b of matches) widest = Math.max(widest, Math.hypot(a.local[0] - b.local[0], a.local[1] - b.local[1]));
  return widest;
}

/**
 * The placement that best fits the matches. With one match, or matches too
 * close together, the current rotation is kept and only position changes.
 */
export function solvePlacement(matches: Match[], currentYaw: number): Placement | null {
  if (matches.length === 0) return null;
  const mean = (pick: (m: Match) => number) => matches.reduce((sum, m) => sum + pick(m), 0) / matches.length;
  const local: Point2 = [mean((m) => m.local[0]), mean((m) => m.local[1])];
  const world: Point2 = [mean((m) => m.world[0]), mean((m) => m.world[1])];

  let yaw = currentYaw;
  if (matches.length >= 2 && spread(matches) >= MIN_SPREAD) {
    let sin = 0;
    let cos = 0;
    for (const m of matches) {
      const ax = m.local[0] - local[0];
      const az = m.local[1] - local[1];
      const bx = m.world[0] - world[0];
      const bz = m.world[1] - world[1];
      sin += bx * az - bz * ax;
      cos += bx * ax + bz * az;
    }
    yaw = Math.atan2(sin, cos);
  }
  const turned = turn(local, yaw);
  return { yaw, x: world[0] - turned[0], z: world[1] - turned[1] };
}

/** Add a match, replacing any earlier one for the same feature. */
export function withMatch(matches: Match[], match: Match): Match[] {
  return [...matches.filter((m) => m.key !== match.key), match];
}
