import { beforeEach, describe, expect, it } from "vitest";
import { HUB_WIDE, type HubSite } from "./hub";
import { SourceBook, describeSources, effectiveSources } from "./sources";

const dc: HubSite = { url: "https://opendata.dc.gov", title: "Open Data DC", org: "City of Washington, DC", views: 26_000_000, bounds: [-77.13, 38.78, -76.9, 39.01] };
const visionZero: HubSite = { url: "https://visionzero.dc.gov", title: "Vision Zero DC", org: "DDOT", views: 90_000, bounds: [-77.13, 38.78, -76.9, 39.01] };
const seattle: HubSite = { url: "https://data-seattlecitygis.opendata.arcgis.com", title: "Seattle GeoData", org: "City of Seattle", views: 4_000_000, bounds: [-122.5, 47.4, -122.2, 47.8] };
const pasted: HubSite = { url: "https://example.hub.arcgis.com", title: "example.hub.arcgis.com", org: "", views: 0, bounds: null };

const capitol = { lat: 38.89, lon: -77.0 };
const pikePlace = { lat: 47.609, lon: -122.342 };

// A stand-in for the browser's storage, so remembering can be tested.
beforeEach(() => {
  const data = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
});

describe("effectiveSources", () => {
  it("picks the most-used local site when nothing has been chosen", () => {
    const result = effectiveSources([], [dc, visionZero], capitol);
    expect(result).toEqual({ sources: [dc], automatic: true });
    expect(describeSources(result)).toBe("From Open Data DC, the most-used Hub site here");
  });

  it("falls back to all of ArcGIS Hub where no site covers the place", () => {
    const result = effectiveSources([], [], pikePlace);
    expect(result.sources).toEqual([HUB_WIDE]);
    expect(describeSources(result)).toBe("From All of ArcGIS Hub");
  });

  it("uses every chosen source that covers the place", () => {
    const result = effectiveSources([dc, visionZero, seattle], [dc], capitol);
    expect(result).toEqual({ sources: [dc, visionZero], automatic: false });
    expect(describeSources(result)).toBe("From Open Data DC and 1 more");
  });

  it("ignores chosen sources from elsewhere when travelling", () => {
    expect(effectiveSources([dc], [seattle], pikePlace)).toEqual({ sources: [seattle], automatic: true });
  });

  it("keeps a pasted site whose coverage is unknown, and all of Hub when chosen", () => {
    expect(effectiveSources([pasted, HUB_WIDE], [dc], capitol).sources).toEqual([pasted, HUB_WIDE]);
  });
});

describe("SourceBook", () => {
  it("remembers favourites and chosen sources between visits", () => {
    const book = new SourceBook();
    book.setSelected(visionZero, true);
    book.setFavorite(dc, true);

    const later = new SourceBook();
    expect(later.listFavorites()).toEqual([dc]);
    expect(later.listSelected().map((s) => s.title)).toEqual(["Vision Zero DC", "Open Data DC"]);
  });

  it("switches a site on when it is starred, and leaves it on when unstarred", () => {
    const book = new SourceBook();
    book.setFavorite(dc, true);
    expect(book.isSelected(dc.url)).toBe(true);
    book.setFavorite(dc, false);
    expect(book.isFavorite(dc.url)).toBe(false);
    expect(book.isSelected(dc.url)).toBe(true);
  });

  it("does not list a site twice", () => {
    const book = new SourceBook();
    book.setSelected(dc, true);
    book.setSelected(dc, true);
    book.setFavorite(dc, true);
    expect(book.listSelected()).toHaveLength(1);
  });

  it("starts empty when storage is unavailable or corrupt", () => {
    (globalThis as any).localStorage = { getItem: () => "{not json", setItem: () => { throw new Error("full"); } };
    const book = new SourceBook();
    expect(book.listFavorites()).toEqual([]);
    expect(() => book.setFavorite(dc, true)).not.toThrow();
  });
});
