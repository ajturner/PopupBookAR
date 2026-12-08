/**
 * Reading and writing Parfocal links (see ajturner/parfocal SPEC.md).
 *
 * Everything here is plain logic with no ArcGIS or DOM, so it can be tested.
 * main.ts turns the plan into layers, sources and buttons.
 */
import type { LatLon } from "../shared/geo";
import { classifySource, parse, toArcGISWhere, toUrl, type Filter, type ParfocalLink } from "../shared/parfocal";
import registryFile from "../shared/parfocal-sources.json";
import type { LayerSeed } from "./layers";

export const APP_ID = "popupbookar";

/** One entry of Parfocal's sources.json. */
export interface RegistrySource {
  name: string;
  title: string;
  kind: string;
  url: string;
  item?: string;
  hub?: string;
  roles: Record<string, string>;
  subject: { scheme: string; from?: string; field?: string };
  requiresKey?: boolean;
}

export const REGISTRY: RegistrySource[] = registryFile.sources as RegistrySource[];

/** Where the other apps live, and the route each opens for a place or a subject. */
export const APPS: Record<string, { name: string; base: string; here: string; subject?: string }> = {
  fieldkey: { name: "FieldKey", base: "https://ajturner.github.io/fieldkey/trees/", here: "#/here", subject: "#/taxon/{id}" },
  naturescope: { name: "NatureScope", base: "https://naturescope.netlify.app/", here: "#/here", subject: "#/explore/species/inat:{id}" },
  explore: { name: "explore", base: "https://ajturner.github.io/explore/", here: "" },
  pocketmaps: { name: "PocketMaps", base: "https://ajturner.github.io/pocketmaps/", here: "" },
  popupbookar: { name: "World Lens", base: "https://ajturner.github.io/PopupBookAR/lens.html", here: "" },
};

/** A layer the link asks for, with what the lens needs to filter and highlight it. */
export interface LinkedLayer {
  alias: string;
  seed: LayerSeed;
  /** Field names by role, from the registry; empty for layers known only by URL. */
  roles: Record<string, string>;
}

export interface LinkPlan {
  link: ParfocalLink;
  /** The place the link is about, used in place of the device's location. */
  place: (LatLon & { label?: string; radius?: number }) | null;
  /** A point to face; `target` wins over `heading`. */
  facing: { target: LatLon } | { heading: number } | null;
  layers: LinkedLayer[];
  /** ArcGIS Online items to look up before they can become layers. */
  items: Array<{ alias: string; id: string; layer?: number }>;
  /** Hub sites to add to the sources searched. */
  sites: string[];
  /** iNaturalist taxa to highlight. */
  taxa: string[];
  /** Whether the link asks to show only its own sources. */
  only: boolean;
  back: { url: string; name: string } | null;
  /** Parts of the link the lens could not use, in plain words. */
  notes: string[];
}

const LAYER_URL = /\/(FeatureServer|MapServer)\/\d+\/?$/i;

/** A readable name for a layer known only by its URL: the service name with spaces. */
export function titleFromUrl(url: string): string {
  const match = /\/services\/(?:[^/]+\/)*?([^/]+)\/(?:FeatureServer|MapServer)/i.exec(url);
  return match ? match[1].replace(/_/g, " ") : new URL(url).host;
}

export function planFromUrl(href: string, starters: LayerSeed[]): LinkPlan {
  const link = parse(href);
  const notes = [...link.warnings];
  const { lat, lng, label, radius } = link.location;
  const place = lat !== undefined && lng !== undefined ? { lat, lon: lng, label, radius } : null;
  const { target, heading } = link.orientation;
  const facing = target ? { target: { lat: target.lat, lon: target.lng } } : heading !== undefined ? { heading } : null;

  const layers: LinkedLayer[] = [];
  const items: LinkPlan["items"] = [];
  const sites: string[] = [];
  // Linked layers search the link's own area, but not so far that the lens fills up.
  const reach = radius !== undefined ? Math.min(radius, 500) : undefined;

  for (const source of link.sources) {
    if (source.hidden) continue;
    const ref = source.ref;
    if (ref.kind === "name") {
      const entry = REGISTRY.find((s) => s.name === ref.name);
      if (!entry) {
        notes.push(`"${ref.name}" is not a source name this lens knows.`);
        continue;
      }
      if (entry.kind !== "arcgis-layer") {
        notes.push(`${entry.title} can't be drawn in the lens yet.`);
        continue;
      }
      // The starter tree layer is the same inventory, republished; keep its id so it isn't opened twice.
      const starter = starters.find((s) => s.id === entry.name);
      const seed: LayerSeed = starter
        ? { ...starter }
        : { id: `link:${entry.name}`, title: entry.title, source: entry.hub ?? new URL(entry.url).host, url: entry.url, labelField: entry.roles.label };
      if (reach) seed.radius = reach;
      layers.push({ alias: source.alias, seed, roles: entry.roles });
    } else if (ref.kind === "layer" || (ref.kind === "url" && LAYER_URL.test(ref.url))) {
      const url = ref.url.replace(/\/$/, "");
      const seed: LayerSeed = { id: `link:${url}`, title: titleFromUrl(url), source: new URL(url).host, url };
      if (reach) seed.radius = reach;
      layers.push({ alias: source.alias, seed, roles: {} });
    } else if (ref.kind === "item") {
      items.push({ alias: source.alias, id: ref.id, layer: ref.layer });
    } else if (ref.kind === "hub") {
      sites.push(ref.site);
    } else {
      notes.push(`The source "${source.raw}" isn't a single layer, so the lens skipped it.`);
    }
  }

  const taxa = link.subjects.filter((s) => s.known && s.scheme === "inaturalist" && s.type === "taxon").map((s) => s.id);
  for (const s of link.subjects) {
    if (s.known && !(s.scheme === "inaturalist" && s.type === "taxon")) notes.push(`The lens can't highlight ${s.scheme}/${s.type} subjects yet.`);
  }

  const app = link.from ? APPS[link.from] : undefined;
  const back = link.return ? { url: link.return, name: app?.name ?? "the last app" } : null;

  return { link, place, facing, layers, items, sites, taxa, only: link.srcmode === "only", back, notes };
}

/** Accepts `catalog=` and `src=` alike: both name sources, and a Hub site is one kind. */
export function isHubSite(raw: string): boolean {
  return classifySource(raw)?.kind === "hub";
}

// ------------------------------------------------------------------ filters

export type FieldType = "number" | "date" | "string" | "other";

/** What iNaturalist says a taxon is: its scientific name and rank. */
export interface Taxon {
  id: string;
  name: string;
  rank: string;
  commonName?: string;
}

/**
 * The where clause for one linked layer: every filter for its alias or for `*`.
 * Fields the layer doesn't have are skipped silently for `*` and noted otherwise.
 */
export function whereFor(
  filters: Filter[],
  layer: { alias: string; roles: Record<string, string>; labelField?: string | null },
  fields: Map<string, FieldType>,
  taxa: Map<string, Taxon | null>,
): { where: string | null; notes: string[] } {
  const clauses: string[] = [];
  const notes: string[] = [];
  for (const filter of filters) {
    if (filter.alias !== layer.alias && filter.alias !== "*") continue;
    const quiet = filter.alias === "*";
    if (filter.cql2 !== undefined) {
      if (!quiet) notes.push(`A CQL2 filter on ${layer.alias} was skipped; the lens reads field patterns only.`);
      continue;
    }
    if (!filter.field || !filter.pattern) continue;

    if (filter.field === "@subject") {
      const clause = subjectClause(filter.pattern.terms.map((t) => (t.kind === "eq" ? t.value : "")), layer.roles, fields, taxa);
      if (clause) clauses.push(filter.pattern.not ? `NOT (${clause})` : clause);
      else if (!quiet) notes.push(`${layer.alias} can't be filtered by subject.`);
      continue;
    }

    const name = filter.field.startsWith("@") ? roleField(filter.field.slice(1), layer) : filter.field;
    const type = name ? fields.get(name) : undefined;
    if (!name || !type) {
      if (!quiet) notes.push(`${layer.alias} has no field "${filter.field}", so that filter was skipped.`);
      continue;
    }
    try {
      clauses.push(toArcGISWhere(name, filter.pattern, { numeric: type === "number" }));
    } catch {
      if (!quiet) notes.push(`The filter on ${filter.field} couldn't be used.`);
    }
  }
  return { where: clauses.length ? clauses.map((c) => (clauses.length > 1 ? `(${c})` : c)).join(" AND ") : null, notes };
}

function roleField(role: string, layer: { roles: Record<string, string>; labelField?: string | null }): string | undefined {
  return layer.roles[role] ?? (role === "label" ? (layer.labelField ?? undefined) : undefined);
}

/** The field holding scientific names: the registry's role, or a field named like one. */
export function scientificNameField(roles: Record<string, string>, fields: Map<string, FieldType>): string | undefined {
  if (roles.scientificName && fields.has(roles.scientificName)) return roles.scientificName;
  for (const [name, type] of fields) {
    if (type === "string" && /^(sci(entific)?_?(nm|name)|scientific|latin_?name|species_?name)$/i.test(name)) return name;
  }
  return undefined;
}

/**
 * A where clause matching features of these taxa, by scientific name. A genus or
 * species matches itself and everything under it ("Acer rubrum 'October Glory'").
 * Taxa above genus can't be matched by name, so they are left out.
 */
export function subjectClause(
  subjects: string[],
  roles: Record<string, string>,
  fields: Map<string, FieldType>,
  taxa: Map<string, Taxon | null>,
): string | null {
  const field = scientificNameField(roles, fields);
  if (!field) return null;
  const clauses: string[] = [];
  for (const subject of subjects) {
    const id = /^inaturalist\/taxon\/(\d+)$/.exec(subject)?.[1];
    const taxon = id ? taxa.get(id) : undefined;
    if (!taxon || !NAMEABLE_RANKS.has(taxon.rank) || !/^[A-Za-z×. -]+$/.test(taxon.name)) continue;
    clauses.push(toArcGISWhere(field, `${taxon.name}|${taxon.name} *`));
  }
  if (!clauses.length) return null;
  return clauses.length > 1 ? `(${clauses.join(" OR ")})` : clauses[0];
}

const NAMEABLE_RANKS = new Set(["genus", "subgenus", "species", "hybrid", "subspecies", "variety", "form"]);

/**
 * The name to look up on iNaturalist for a tree inventory's entry: the binomial,
 * without cultivar or "species" ("Acer rubrum 'October Glory'" → "Acer rubrum",
 * "Acer species" → "Acer").
 */
export function cleanScientificName(raw: string): string | null {
  const words = raw.replace(/'[^']*'?/g, " ").trim().split(/\s+/);
  const genus = words[0];
  if (!genus || !/^[A-Z][a-z]+$/.test(genus)) return null;
  const second = words[1] === "×" || words[1] === "x" ? words[2] : words[1];
  if (!second || !/^[a-z][a-z-]+$/.test(second) || /^(species|spp?|sp\.|spp\.)$/.test(second)) return genus;
  return words[1] === "×" || words[1] === "x" ? `${genus} × ${second}` : `${genus} ${second}`;
}

// ---------------------------------------------------------------- links out

export interface FeatureForLink {
  label: string;
  position: LatLon;
  /** The iNaturalist taxon, when the feature is a living thing the lens could name. */
  taxonId?: string;
  /** The registry name of the feature's source, to carry it along. */
  source?: string;
}

/**
 * Links from a feature to the other apps. The place is the feature's own
 * position, never the device's location.
 */
export function linksOut(feature: FeatureForLink, lensUrl: string): Array<{ app: string; title: string; url: string }> {
  const location = { lat: feature.position.lat, lng: feature.position.lon, radius: 100, label: feature.label };
  const subjects = feature.taxonId ? [`inaturalist/taxon/${feature.taxonId}`] : [];
  const sources = feature.source ? [feature.source] : [];
  const back = toUrl(lensUrl.split(/[?#]/)[0], { location, subjects, sources });
  const route = (app: (typeof APPS)[string]) =>
    feature.taxonId && app.subject ? app.subject.replace("{id}", feature.taxonId) : app.here;
  const links = [];
  if (feature.taxonId) {
    links.push({
      app: "fieldkey",
      title: "Learn to recognize it",
      url: toUrl(APPS.fieldkey.base + route(APPS.fieldkey), { location, subjects, from: APP_ID, return: back }),
    });
  }
  links.push({
    app: "naturescope",
    title: "The story of this spot",
    url: toUrl(APPS.naturescope.base + APPS.naturescope.here, { location, subjects, from: APP_ID, return: back }),
  });
  return links;
}

/** "Face northeast (45°)" for a heading in degrees. */
export function describeHeading(degrees: number): string {
  const names = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
  const d = ((degrees % 360) + 360) % 360;
  return `${names[Math.round(d / 45) % 8]} (${Math.round(d)}°)`;
}

