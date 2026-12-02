import { describe, expect, it } from "vitest";
import { looksLikeUrl, mergeLayers, normalizeSiteUrl, rankHubRecords, rankHubSites, siteCovers, type HubLayer } from "./hub";

const box = (w: number, s: number, e: number, n: number) => ({
  type: "Polygon",
  coordinates: [[[w, n], [e, n], [e, s], [w, s], [w, n]]],
});
const DC = box(-77.13, 38.78, -76.9, 39.01);

const layerRecord = (title: string, url: string, extent: unknown) => ({
  properties: { id: title, title, url, source: "DDOT", extent },
});

describe("rankHubRecords", () => {
  const records = [
    layerRecord("USA Weather Warnings", "https://x.arcgis.com/rest/services/a/FeatureServer", box(-136, 14, -58, 56)),
    layerRecord("Ward boundaries", "https://x.arcgis.com/rest/services/b/FeatureServer/0", DC),
    layerRecord("Capitol Hill street trees", "http://x.arcgis.com/rest/services/c/MapServer/3/", box(-77.01, 38.88, -76.99, 38.9)),
    layerRecord("A PDF", "https://example.com/report.pdf", box(-77.01, 38.88, -76.99, 38.9)),
    layerRecord("Duplicate trees", "https://x.arcgis.com/rest/services/c/MapServer/3", box(-77.01, 38.88, -76.99, 38.9)),
    layerRecord("No footprint", "https://x.arcgis.com/rest/services/d/FeatureServer/0", null),
  ];

  it("keeps queryable local layers, most local first", () => {
    expect(rankHubRecords(records).map((l) => l.title)).toEqual(["Capitol Hill street trees", "Ward boundaries"]);
  });

  it("upgrades service URLs to https and records where they were found", () => {
    const [first] = rankHubRecords(records, "Open Data DC");
    expect(first.url).toBe("https://x.arcgis.com/rest/services/c/MapServer/3");
    expect(first.from).toBe("Open Data DC");
  });
});

describe("mergeLayers", () => {
  const layer = (title: string, from: string): HubLayer => ({
    id: title, title, source: "", url: `https://x/${title}/FeatureServer/0`, modified: null, extentArea: 1, from,
  });

  it("interleaves sources so each is represented", () => {
    const merged = mergeLayers([
      [layer("a1", "A"), layer("a2", "A"), layer("a3", "A")],
      [layer("b1", "B")],
    ]);
    expect(merged.map((l) => l.title)).toEqual(["a1", "b1", "a2", "a3"]);
  });

  it("keeps a layer once, credited to the first source that listed it", () => {
    const merged = mergeLayers([[layer("trees", "Open Data DC")], [layer("trees", "All of ArcGIS Hub"), layer("other", "All of ArcGIS Hub")]]);
    expect(merged.map((l) => `${l.title}@${l.from}`)).toEqual(["trees@Open Data DC", "other@All of ArcGIS Hub"]);
  });

  it("respects the limit", () => {
    expect(mergeLayers([[layer("a", "A"), layer("b", "A")], [layer("c", "B")]], 2)).toHaveLength(2);
  });
});

describe("rankHubSites", () => {
  const site = (title: string, url: string, views: number, org = "City of Washington, DC", extent: unknown = DC) => ({
    properties: { title, url, numViews: views, source: org, extent },
  });

  it("orders sites by how much they are used", () => {
    const sites = rankHubSites([
      site("Vision Zero DC", "https://visionzero.dc.gov", 90_000, "DDOT"),
      site("Open Data DC", "https://opendata.dc.gov/", 26_000_000),
    ]);
    expect(sites.map((s) => s.url)).toEqual(["https://opendata.dc.gov", "https://visionzero.dc.gov"]);
  });

  it("drops unfinished sites, sandboxes, duplicates and national sites", () => {
    const sites = rankHubSites([
      site("Downtown Projects [in-development]", "https://a.hub.arcgis.com", 500),
      site("Test site", "https://b.hub.arcgis.com", 500),
      site("National Map", "https://national.example.gov", 9_000_000, "USGS", box(-125, 24, -66, 50)),
      site("Open Data DC", "https://opendata.dc.gov", 100),
      site("Open Data DC again", "http://OpenData.dc.gov/", 100),
    ]);
    expect(sites.map((s) => s.title)).toEqual(["Open Data DC"]);
  });

  it("limits how many sites one organisation can contribute", () => {
    const records = Array.from({ length: 6 }, (_, i) => site(`Road project ${i}`, `https://p${i}.hub.arcgis.com`, 1000 - i, "State DOT"));
    records.push(site("County open data", "https://county.example.gov", 10, "County"));
    const sites = rankHubSites(records, { maxPerOrg: 2 });
    expect(sites.map((s) => s.title)).toEqual(["Road project 0", "Road project 1", "County open data"]);
  });

  it("can include sites anywhere when searching by name", () => {
    const records = [site("National Map", "https://national.example.gov", 5, "USGS", box(-125, 24, -66, 50))];
    expect(rankHubSites(records, { localOnly: false })).toHaveLength(1);
  });
});

describe("siteCovers", () => {
  const [dc] = rankHubSites([{ properties: { title: "Open Data DC", url: "https://opendata.dc.gov", extent: DC } }]);
  it("knows whether a place is inside a site's area", () => {
    expect(siteCovers(dc, { lat: 38.89, lon: -77.0 })).toBe(true);
    expect(siteCovers(dc, { lat: 47.6, lon: -122.3 })).toBe(false);
  });
});

describe("site addresses", () => {
  it("reduces any pasted address to the site's origin", () => {
    expect(normalizeSiteUrl("opendata.dc.gov/")).toBe("https://opendata.dc.gov");
    expect(normalizeSiteUrl("http://OpenData.dc.gov/datasets/trees")).toBe("https://opendata.dc.gov");
    expect(normalizeSiteUrl("  ")).toBe("https://hub.arcgis.com");
  });

  it("tells an address from search words", () => {
    expect(looksLikeUrl("opendata.dc.gov")).toBe(true);
    expect(looksLikeUrl("https://data.seattle.gov/browse")).toBe(true);
    expect(looksLikeUrl("seattle open data")).toBe(false);
    expect(looksLikeUrl("trees")).toBe(false);
  });
});
