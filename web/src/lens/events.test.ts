import { describe, expect, it } from "vitest";
import { eventFeatures, toEvents } from "./events";

const capitol = { lat: 38.89, lon: -77.0 };
const item = (id: string, title: string, start: string, x: number | null, y: number | null, extra: object = {}) => ({
  id,
  title,
  startDateTime: start,
  location: x === null ? null : { placeName: "250 M St SE", geometries: [{ type: "point", x, y }] },
  ...extra,
});

describe("toEvents", () => {
  const items = [
    item("3", "Permit help: DDOT lobby", "2027-02-10T13:30:00.000Z", -77.0025, 38.8767),
    item("1", "Permit help: DDOT lobby", "2027-02-02T15:00:00.000Z", -77.0025, 38.8767, { summary: "Walk-in help with applications." }),
    item("2", "Tree planting", "2027-02-05T14:00:00.000Z", -77.01, 38.9),
    item("4", "Online town hall", "2027-02-06T23:00:00.000Z", null, null),
    item("5", "Columbia Heights market", "2027-02-06T14:00:00.000Z", -77.0324, 38.9303),
  ];

  it("keeps located events within range, soonest first", () => {
    expect(toEvents(items, capitol).map((e) => e.title)).toEqual(["Permit help: DDOT lobby", "Tree planting"]);
  });

  it("collapses a recurring event to its next date and counts the rest", () => {
    const [series] = toEvents(items, capitol);
    expect(series.id).toBe("1");
    expect(series.repeats).toBe(1);
    expect(series.summary).toBe("Walk-in help with applications.");
  });

  it("describes events for the lens", () => {
    const [feature] = eventFeatures(toEvents(items, capitol));
    expect(feature).toMatchObject({ label: "Permit help: DDOT lobby", shape: "event", layerId: "hub-events" });
    expect(feature.details!.map((d) => d.name)).toEqual(["When", "Where", "About"]);
    expect(feature.details![0].value).toMatch(/and 1 more date$/);
  });
});
