import { describe, expect, it } from "vitest";
import { normalizeCatalogUrl, rankHubRecords, rankHubSites } from "./hub";

const box = (w: number, s: number, e: number, n: number) => ({
  type: "Polygon",
  coordinates: [[[w, n], [e, n], [e, s], [w, s], [w, n]]],
});

const record = (title: string, url: string, extent: unknown) => ({
  properties: { id: title, title, url, source: "DDOT", extent },
});

describe("rankHubRecords", () => {
  const records = [
    record("USA Weather Warnings", "https://x.arcgis.com/rest/services/a/FeatureServer", box(-136, 14, -58, 56)),
    record("Ward boundaries", "https://x.arcgis.com/rest/services/b/FeatureServer/0", box(-77.13, 38.78, -76.9, 39.01)),
    record("Capitol Hill street trees", "http://x.arcgis.com/rest/services/c/MapServer/3", box(-77.01, 38.88, -76.99, 38.9)),
    record("A PDF", "https://example.com/report.pdf", box(-77.01, 38.88, -76.99, 38.9)),
    record("Duplicate trees", "https://x.arcgis.com/rest/services/c/MapServer/3", box(-77.01, 38.88, -76.99, 38.9)),
    record("No footprint", "https://x.arcgis.com/rest/services/d/FeatureServer/0", null),
  ];

  it("orders the most local layers first and drops national ones", () => {
    expect(rankHubRecords(records).map((l) => l.title)).toEqual(["Capitol Hill street trees", "Ward boundaries"]);
  });

  it("can include regional and unbounded layers after local ones", () => {
    expect(rankHubRecords(records, true).map((l) => l.title)).toEqual([
      "Capitol Hill street trees",
      "Ward boundaries",
      "USA Weather Warnings",
      "No footprint",
    ]);
  });

  it("upgrades service URLs to https", () => {
    expect(rankHubRecords(records)[0].url).toBe("https://x.arcgis.com/rest/services/c/MapServer/3");
  });
});

describe("rankHubSites", () => {
  it("puts open-data portals ahead of project sites, then the most local", () => {
    const sites = rankHubSites([
      record("National Map", "https://national.example.gov", box(-125, 24, -66, 50)),
      record("Open Data DC", "https://opendata.dc.gov/", box(-77.13, 38.78, -76.9, 39.01)),
      record("Vision Zero DC", "https://visionzero.dc.gov", box(-77.12, 38.79, -76.91, 39.0)),
      record("Open Data DC (copy)", "https://opendata.dc.gov", box(-77.13, 38.78, -76.9, 39.01)),
    ]);
    expect(sites.map((s) => s.url)).toEqual(["https://opendata.dc.gov", "https://visionzero.dc.gov"]);
  });
});

describe("normalizeCatalogUrl", () => {
  it("accepts a bare domain", () => {
    expect(normalizeCatalogUrl("opendata.dc.gov/")).toBe("https://opendata.dc.gov");
  });
  it("falls back to all of ArcGIS Hub", () => {
    expect(normalizeCatalogUrl("  ")).toBe("https://hub.arcgis.com");
  });
});
