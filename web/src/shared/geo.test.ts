import { describe, expect, it } from "vitest";
import { boundsAround, distanceMeters, fromEastNorth, normalizeDegrees, toEastNorth } from "./geo";

const capitol = { lat: 38.89099, lon: -77.00037 };

describe("geo", () => {
  it("measures one degree of latitude as about 111 km north", () => {
    const { east, north } = toEastNorth({ lat: capitol.lat + 1, lon: capitol.lon }, capitol);
    expect(east).toBeCloseTo(0, 6);
    expect(north / 1000).toBeCloseTo(111.32, 1);
  });

  it("shrinks east-west distance with latitude", () => {
    const { east } = toEastNorth({ lat: capitol.lat, lon: capitol.lon + 0.001 }, capitol);
    expect(east).toBeCloseTo(86.64, 1);
  });

  it("round-trips offsets without losing sub-centimetre precision", () => {
    const offset = { east: 123.456, north: -78.9 };
    const back = toEastNorth(fromEastNorth(offset, capitol), capitol);
    expect(back.east).toBeCloseTo(offset.east, 4);
    expect(back.north).toBeCloseTo(offset.north, 4);
  });

  it("builds a search box that reaches the radius in every direction", () => {
    const [west, south, east, north] = boundsAround(capitol, 500);
    expect(distanceMeters({ lat: north, lon: capitol.lon }, capitol)).toBeCloseTo(500, 3);
    expect(distanceMeters({ lat: capitol.lat, lon: west }, capitol)).toBeCloseTo(500, 3);
    expect(south).toBeLessThan(capitol.lat);
    expect(east).toBeGreaterThan(capitol.lon);
  });

  it("wraps angles", () => {
    expect(normalizeDegrees(-90)).toBe(270);
    expect(normalizeDegrees(725)).toBe(5);
  });
});
