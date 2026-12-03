import { describe, expect, it } from "vitest";
import { solvePlacement, spread, turn, withMatch, type Match } from "./calibration";
import type { Point2 } from "./shapes";

/** Where a placement puts a local point. */
function place(local: Point2, p: { yaw: number; x: number; z: number }): Point2 {
  const [x, z] = turn(local, p.yaw);
  return [x + p.x, z + p.z];
}

describe("calibration", () => {
  it("has nothing to say without a match", () => {
    expect(solvePlacement([], 0.3)).toBeNull();
  });

  it("moves, but doesn't turn, for a single match", () => {
    const match: Match = { key: "tree", local: [10, -20], world: [14, -17] };
    const placement = solvePlacement([match], 0.3)!;
    expect(placement.yaw).toBe(0.3);
    const [x, z] = place(match.local, placement);
    expect(x).toBeCloseTo(14, 6);
    expect(z).toBeCloseTo(-17, 6);
  });

  it("recovers a turn and a move from two matches", () => {
    const truth = { yaw: 0.2, x: 3, z: -4 };
    const locals: Point2[] = [
      [10, -20],
      [-30, -5],
    ];
    const matches = locals.map((local, i) => ({ key: `m${i}`, local, world: place(local, truth) }));
    const placement = solvePlacement(matches, 0)!;
    expect(placement.yaw).toBeCloseTo(0.2, 6);
    expect(placement.x).toBeCloseTo(3, 6);
    expect(placement.z).toBeCloseTo(-4, 6);
  });

  it("finds the best fit when taps are a little off", () => {
    const truth = { yaw: -0.15, x: -6, z: 2 };
    const locals: Point2[] = [
      [10, -20],
      [-30, -5],
      [25, 30],
    ];
    const nudges: Point2[] = [
      [0.4, -0.3],
      [-0.5, 0.2],
      [0.1, 0.4],
    ];
    const matches = locals.map((local, i) => {
      const [x, z] = place(local, truth);
      return { key: `m${i}`, local, world: [x + nudges[i][0], z + nudges[i][1]] as Point2 };
    });
    const placement = solvePlacement(matches, 0)!;
    expect(placement.yaw).toBeCloseTo(-0.15, 1);
    for (const m of matches) {
      const [x, z] = place(m.local, placement);
      expect(Math.hypot(x - m.world[0], z - m.world[1])).toBeLessThan(1);
    }
  });

  it("doesn't trust two matches that are almost on top of each other for rotation", () => {
    const matches: Match[] = [
      { key: "a", local: [10, -20], world: [12, -20] },
      { key: "b", local: [11, -20], world: [12, -18] },
    ];
    expect(spread(matches)).toBe(1);
    expect(solvePlacement(matches, 0.1)!.yaw).toBe(0.1);
  });

  it("replaces an earlier match for the same feature", () => {
    const first: Match = { key: "tree", local: [0, 0], world: [1, 1] };
    const again: Match = { key: "tree", local: [0, 0], world: [2, 2] };
    expect(withMatch([first], again)).toEqual([again]);
    expect(withMatch([first], { ...again, key: "other" })).toHaveLength(2);
  });
});
