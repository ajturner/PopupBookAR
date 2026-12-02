import { describe, expect, it } from "vitest";
import { extentOf, insideRings, nearestOnPath, nearestOnPaths, type Point2 } from "./shapes";
import { AngleAverage, PositionFilter, blend, orientationBlend } from "./smoothing";
import { chooseLabels, distanceText, labelScale, markerOpacity, markerScale, type LabelCandidate } from "./view";
import { distanceMeters } from "../shared/geo";

describe("smoothing", () => {
  it("moves further toward a value the longer it has been", () => {
    expect(blend(0, 1)).toBe(0);
    expect(blend(1, 1)).toBeCloseTo(0.632, 3);
    expect(blend(0.1, 1)).toBeLessThan(blend(0.5, 1));
    expect(blend(0.1, 0)).toBe(1);
  });

  it("follows a turning phone quickly and a still one slowly", () => {
    const still = orientationBlend(1, 1 / 60);
    const turning = orientationBlend(30, 1 / 60);
    expect(still).toBeLessThan(0.05);
    expect(turning).toBeGreaterThan(0.2);
    expect(orientationBlend(8, 1 / 60)).toBeGreaterThan(still);
  });

  it("averages angles across the wrap-around", () => {
    const average = new AngleAverage(5);
    expect(average.ready).toBe(false);
    for (let i = 0; i < 200; i++) average.add(i % 2 ? Math.PI - 0.1 : -Math.PI + 0.1, 0.016);
    expect(Math.abs(Math.abs(average.value) - Math.PI)).toBeLessThan(0.02);
  });

  it("starts at the first angle, then resists a single stray reading", () => {
    const average = new AngleAverage(5);
    expect(average.add(1, 0.016)).toBeCloseTo(1, 5);
    for (let i = 0; i < 300; i++) average.add(1, 0.016);
    expect(average.add(1.5, 0.016)).toBeCloseTo(1, 1);
  });

  it("ignores location wander but follows real movement", () => {
    const filter = new PositionFilter();
    const start = { lat: 38.89, lon: -77.0 };
    filter.update({ ...start, accuracy: 8 });
    // About 3 m north: inside the margin of error.
    const wander = filter.update({ lat: 38.890027, lon: -77.0, accuracy: 8 });
    expect(distanceMeters(start, wander)).toBeLessThan(0.5);
    // About 55 m north: really moved.
    const moved = filter.update({ lat: 38.8905, lon: -77.0, accuracy: 8 });
    expect(distanceMeters(start, moved)).toBeGreaterThan(30);
  });
});

describe("shapes", () => {
  const square: Point2[] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
    [0, 0],
  ];

  it("finds the closest point on a path", () => {
    const nearest = nearestOnPath([5, -4], square)!;
    expect(nearest.point).toEqual([5, 0]);
    expect(nearest.distance).toBe(4);
    expect(nearestOnPath([20, 20], square)!.point).toEqual([10, 10]);
    expect(nearestOnPath([0, 0], [])).toBeNull();
  });

  it("finds the closest of several paths", () => {
    const far: Point2[] = [
      [100, 100],
      [110, 100],
    ];
    expect(nearestOnPaths([5, -4], [far, square])!.distance).toBe(4);
  });

  it("knows inside from outside, including holes", () => {
    const hole: Point2[] = [
      [4, 4],
      [6, 4],
      [6, 6],
      [4, 6],
      [4, 4],
    ];
    expect(insideRings([2, 2], [square])).toBe(true);
    expect(insideRings([12, 2], [square])).toBe(false);
    expect(insideRings([5, 5], [square, hole])).toBe(false);
    expect(insideRings([2, 2], [square, hole])).toBe(true);
  });

  it("measures how big a shape is", () => {
    expect(extentOf([square])).toBe(10);
    expect(extentOf([])).toBe(0);
  });
});

describe("view", () => {
  it("writes rounder distances further away", () => {
    expect(distanceText(0.2)).toBe("1 m");
    expect(distanceText(7.4)).toBe("7 m");
    expect(distanceText(43)).toBe("45 m");
    expect(distanceText(237)).toBe("240 m");
    expect(distanceText(1840)).toBe("1.8 km");
  });

  it("shrinks distant markers on screen, but less than perspective would", () => {
    expect(markerScale(5)).toBe(1);
    const far = markerScale(150);
    expect(far).toBeGreaterThan(1);
    // Size on screen is scale / distance: it must still fall with distance.
    expect(far / 150).toBeLessThan(markerScale(50) / 50);
    expect(far).toBeLessThan(150 / 15);
  });

  it("fades distant markers without losing them", () => {
    expect(markerOpacity(10)).toBe(1);
    expect(markerOpacity(140)).toBeLessThan(1);
    expect(markerOpacity(140)).toBeGreaterThan(markerOpacity(250));
    expect(markerOpacity(5000)).toBeCloseTo(0.4, 5);
  });

  it("makes near labels larger", () => {
    expect(labelScale(5)).toBeGreaterThan(labelScale(60));
    expect(labelScale(60)).toBeGreaterThan(labelScale(500));
  });

  const candidate = (item: string, over: Partial<LabelCandidate<string>>): LabelCandidate<string> => ({
    item,
    distance: 20,
    x: 0,
    y: 0,
    halfWidth: 0.2,
    halfHeight: 0.05,
    showing: false,
    important: false,
    ...over,
  });

  it("labels the nearest and drops labels that would overlap", () => {
    const chosen = chooseLabels(
      [candidate("far", { distance: 60, x: 0.1 }), candidate("near", { distance: 10 }), candidate("aside", { distance: 80, x: 0.7 })],
      5,
      1,
    );
    expect(chosen.map((label) => label.item)).toEqual(["near", "aside"]);
  });

  it("raises a label a row rather than dropping it, when rows allow", () => {
    const chosen = chooseLabels([candidate("far", { distance: 60, x: 0.1 }), candidate("near", { distance: 10 })], 5, 3);
    expect(chosen).toEqual([
      { item: "near", lift: 0 },
      { item: "far", lift: 1 },
    ]);
  });

  it("keeps a label that is already showing, and favours events", () => {
    expect(chooseLabels([candidate("new", { distance: 18 }), candidate("old", { distance: 20, showing: true })], 1)[0].item).toBe("old");
    expect(chooseLabels([candidate("tree", { distance: 20 }), candidate("event", { distance: 40, important: true })], 1)[0].item).toBe("event");
  });

  it("respects the limit", () => {
    const many = Array.from({ length: 20 }, (_, i) => candidate(`l${i}`, { y: -0.9 + i * 0.12, distance: 10 + i }));
    expect(chooseLabels(many, 6)).toHaveLength(6);
  });
});
