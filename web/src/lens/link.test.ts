import { describe, expect, it } from "vitest";
import { parse } from "../shared/parfocal";
import { bearingDegrees } from "../shared/geo";
import type { LayerSeed } from "./layers";
import {
  cleanScientificName,
  describeHeading,
  linksOut,
  planFromUrl,
  subjectClause,
  titleFromUrl,
  whereFor,
  type FieldType,
  type Taxon,
} from "./link";

const LENS = "https://ajturner.github.io/PopupBookAR/lens.html";
const STARTERS: LayerSeed[] = [
  { id: "dc-trees", title: "Street trees", source: "DDOT Urban Forestry", url: "https://example.com/FeatureServer/0", labelField: "CMMN_NM", radius: 150 },
];
const TREE_FIELDS = new Map<string, FieldType>([
  ["SCI_NM", "string"],
  ["CMMN_NM", "string"],
  ["DBH", "number"],
  ["DATE_PLANT", "date"],
]);
const TAXA = new Map<string, Taxon | null>([
  ["47851", { id: "47851", name: "Quercus", rank: "genus", commonName: "oaks" }],
  ["54768", { id: "54768", name: "Carpinus caroliniana", rank: "species" }],
  ["47853", { id: "47853", name: "Fagaceae", rank: "family" }],
]);

describe("planFromUrl", () => {
  it("reads the place, with lng or the older lon", () => {
    expect(planFromUrl(`${LENS}?lat=38.89&lng=-77.01&label=Capitol+Hill`, STARTERS).place).toEqual({ lat: 38.89, lon: -77.01, label: "Capitol Hill", radius: undefined });
    expect(planFromUrl(`${LENS}?lat=38.89&lon=-77.01`, STARTERS).place).toMatchObject({ lat: 38.89, lon: -77.01 });
    expect(planFromUrl(LENS, STARTERS).place).toBeNull();
  });

  it("turns a registry name into the starter tree layer, keeping its id", () => {
    const plan = planFromUrl(`${LENS}?lat=38.89&lng=-77.01&radius=300&src.trees=dc-trees`, STARTERS);
    expect(plan.layers).toHaveLength(1);
    expect(plan.layers[0].alias).toBe("trees");
    expect(plan.layers[0].seed.id).toBe("dc-trees");
    expect(plan.layers[0].seed.radius).toBe(300);
    expect(plan.layers[0].roles.scientificName).toBe("SCI_NM");
  });

  it("opens a layer URL, an item and a Hub site, each its own way", () => {
    const plan = planFromUrl(
      `${LENS}?src=https://services.arcgis.com/x/arcgis/rest/services/Park_Benches/FeatureServer/2&src=f6c3c04113944f23a7993f2e603abaf2&catalog=opendata.dc.gov`,
      STARTERS,
    );
    expect(plan.layers.map((l) => l.seed.title)).toEqual(["Park Benches"]);
    expect(plan.items).toEqual([{ alias: "s2", id: "f6c3c04113944f23a7993f2e603abaf2", layer: undefined }]);
    expect(plan.sites).toEqual(["opendata.dc.gov"]);
  });

  it("skips hidden sources and says which names it doesn't know", () => {
    const plan = planFromUrl(`${LENS}?src=dc-trees&src=nowhere&off=dc-trees`, STARTERS);
    expect(plan.layers).toHaveLength(0);
    expect(plan.notes.join(" ")).toContain("nowhere");
  });

  it("reads subjects, facing and the way back", () => {
    const plan = planFromUrl(
      `${LENS}?lat=38.89&lng=-77.01&target=38.8901,-77.0099&heading=10&subject=inaturalist/taxon/54768&from=fieldkey&return=https://ajturner.github.io/fieldkey/trees/%23/taxon/54768`,
      STARTERS,
    );
    expect(plan.taxa).toEqual(["54768"]);
    expect(plan.facing).toEqual({ target: { lat: 38.8901, lon: -77.0099 } });
    expect(plan.back).toEqual({ url: "https://ajturner.github.io/fieldkey/trees/#/taxon/54768", name: "FieldKey" });
  });

  it("ignores a return address on a site that isn't one of the apps", () => {
    expect(planFromUrl(`${LENS}?from=fieldkey&return=https://evil.example/`, STARTERS).back).toBeNull();
  });
});

describe("whereFor", () => {
  const trees = { alias: "trees", roles: { scientificName: "SCI_NM", commonName: "CMMN_NM", label: "CMMN_NM" } };
  const where = (query: string, layer = trees) => whereFor(parse(`?${query}`).filters, layer, TREE_FIELDS, TAXA);

  it("translates field patterns and roles", () => {
    expect(where("filter.trees.DBH=30..").where).toBe("DBH >= 30");
    expect(where("filter.trees.@commonName=*oak").where).toBe("UPPER(CMMN_NM) LIKE '%OAK'");
    expect(where("filter.trees.DBH=30..&filter.trees.@commonName=!Callery pear").where).toBe(
      "(DBH >= 30) AND (NOT (UPPER(CMMN_NM) = 'CALLERY PEAR'))",
    );
  });

  it("applies * filters only where the field exists, quietly", () => {
    expect(where("filter.*.DBH=..10&filter.*.HEIGHT=5..")).toEqual({ where: "DBH <= 10", notes: [] });
  });

  it("notes filters it can't use on its own layer", () => {
    const result = where("filter.trees.HEIGHT=5..&filter.trees=DBH > 3");
    expect(result.where).toBeNull();
    expect(result.notes).toHaveLength(2);
  });

  it("ignores filters for other sources", () => {
    expect(where("filter.benches.DBH=1").where).toBeNull();
  });

  it("filters by subject through the scientific name", () => {
    expect(where("filter.trees.@subject=inaturalist/taxon/47851").where).toBe("(UPPER(SCI_NM) = 'QUERCUS' OR UPPER(SCI_NM) LIKE 'QUERCUS %')");
  });
});

describe("subjectClause", () => {
  it("matches a species and its cultivars, or a genus and its species", () => {
    expect(subjectClause(["inaturalist/taxon/54768"], {}, TREE_FIELDS, TAXA)).toBe(
      "(UPPER(SCI_NM) = 'CARPINUS CAROLINIANA' OR UPPER(SCI_NM) LIKE 'CARPINUS CAROLINIANA %')",
    );
    expect(subjectClause(["inaturalist/taxon/47851", "inaturalist/taxon/54768"], {}, TREE_FIELDS, TAXA)).toContain(" OR (UPPER(SCI_NM) = 'CARPINUS");
  });

  it("can't name a family, an unknown taxon, or a layer with no scientific names", () => {
    expect(subjectClause(["inaturalist/taxon/47853"], {}, TREE_FIELDS, TAXA)).toBeNull();
    expect(subjectClause(["inaturalist/taxon/1"], {}, TREE_FIELDS, TAXA)).toBeNull();
    expect(subjectClause(["inaturalist/taxon/54768"], {}, new Map([["NAME", "string" as FieldType]]), TAXA)).toBeNull();
  });
});

describe("cleanScientificName", () => {
  it.each([
    ["Acer rubrum", "Acer rubrum"],
    ["Acer rubrum 'October Glory'", "Acer rubrum"],
    ["Acer rubrum Columnare", "Acer rubrum"],
    ["Acer species", "Acer"],
    ["Prunus spp.", "Prunus"],
    ["Platanus x acerifolia", "Platanus × acerifolia"],
    [" ", null],
  ])("%s → %s", (raw, expected) => expect(cleanScientificName(raw)).toBe(expected));
});

describe("linksOut", () => {
  const feature = { label: "American hornbeam", position: { lat: 38.88993, lon: -77.00912 } };

  it("opens FieldKey on the taxon and NatureScope on the spot, with the way back", () => {
    const [fieldkey, naturescope] = linksOut({ ...feature, taxonId: "54768", source: "dc-trees" }, `${LENS}?lat=1&lng=2`);
    expect(fieldkey.url).toMatch(
      /^https:\/\/ajturner\.github\.io\/fieldkey\/trees\/\?lat=38\.88993&lng=-77\.00912&radius=100&label=American\+hornbeam&subject=inaturalist\/taxon\/54768&from=popupbookar&return=.+#\/taxon\/54768$/,
    );
    expect(naturescope.url).toMatch(/^https:\/\/naturescope\.netlify\.app\/\?lat=38\.88993&.*#\/here$/);
    const back = parse(fieldkey.url).return!;
    expect(back.startsWith(`${LENS}?`)).toBe(true);
    expect(parse(back).sources[0].raw).toBe("dc-trees");
  });

  it("skips FieldKey when the feature isn't a living thing it knows", () => {
    expect(linksOut(feature, LENS).map((l) => l.app)).toEqual(["naturescope"]);
  });

  it("never carries anything but the feature's own place", () => {
    const [link] = linksOut(feature, `${LENS}?lat=10&lng=20`);
    expect(parse(link.url).location).toMatchObject({ lat: 38.88993, lng: -77.00912 });
  });
});

describe("helpers", () => {
  it("names a layer from its service", () => {
    expect(titleFromUrl("https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Urban_Tree_Canopy/MapServer/23")).toBe("Urban Tree Canopy");
  });

  it("describes a heading and a bearing", () => {
    expect(describeHeading(44)).toBe("northeast (44°)");
    expect(describeHeading(-90)).toBe("west (270°)");
    expect(Math.round(bearingDegrees({ lat: 38.89, lon: -77.01 }, { lat: 38.89, lon: -77.0 }))).toBe(90);
  });
});
