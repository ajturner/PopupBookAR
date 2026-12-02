/**
 * Discovery through the ArcGIS Hub search API (OGC API – Records).
 *
 * A "source" is a Hub site. Its address is also the base of its own search
 * API, so https://opendata.dc.gov searches only that community's catalog and
 * https://hub.arcgis.com searches every public catalog.
 */
import { boundsAround, type LatLon } from "../shared/geo";

export const ALL_OF_HUB = "https://hub.arcgis.com";

/** Extents larger than this (square degrees) are national or global, not local. */
const MAX_LOCAL_EXTENT = 60;

const SITE_FILTER = "type IN ('Hub Site Application','Site Application')";
const LAYER_FILTER = "type IN ('Feature Service','Feature Layer')";

/** Titles that mark a site as unfinished or a sandbox rather than something to browse. */
const NOT_READY = /in[\s-]development|\bdraft\b|\btest(ing)?\b|\bdemo\b|\bsandbox\b|\bcopy\b|\btemplate\b/i;

type Bounds = [west: number, south: number, east: number, north: number];

interface HubRecord {
  id?: string;
  properties: Record<string, any>;
}

function boundsOf(extent: any): Bounds | null {
  const ring: number[][] | undefined = extent?.coordinates?.[0];
  if (!Array.isArray(ring) || ring.length < 4) return null;
  const xs = ring.map((c) => c[0]);
  const ys = ring.map((c) => c[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function areaOf(bounds: Bounds | null): number {
  return bounds ? (bounds[2] - bounds[0]) * (bounds[3] - bounds[1]) : Infinity;
}

export function normalizeSiteUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (!trimmed) return ALL_OF_HUB;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed.replace(/^http:/i, "https:") : `https://${trimmed}`;
  try {
    // Keep only the origin: a pasted page address still identifies its site.
    return new URL(withScheme).origin.toLowerCase();
  } catch {
    return withScheme;
  }
}

/** True when text looks like a site address rather than words to search for. */
export function looksLikeUrl(text: string): boolean {
  return /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(text.trim());
}

// ------------------------------------------------------------------ sites

export interface HubSite {
  url: string;
  title: string;
  /** Publishing organisation. */
  org: string;
  /** Lifetime views of the site: the best public signal that it is real and used. */
  views: number;
  /** The area the site says it covers. */
  bounds: Bounds | null;
}

export const HUB_WIDE: HubSite = { url: ALL_OF_HUB, title: "All of ArcGIS Hub", org: "Esri", views: 0, bounds: null };

export function siteCovers(site: HubSite, point: LatLon): boolean {
  if (!site.bounds) return site.url === ALL_OF_HUB;
  const [west, south, east, north] = site.bounds;
  return point.lon >= west && point.lon <= east && point.lat >= south && point.lat <= north;
}

function toSite(record: HubRecord): HubSite | null {
  const p = record.properties ?? {};
  if (typeof p.url !== "string" || !p.url) return null;
  const url = normalizeSiteUrl(p.url);
  if (url === ALL_OF_HUB) return null;
  return {
    url,
    title: String(p.title ?? new URL(url).host).trim(),
    org: String(p.source ?? p.owner ?? "").trim(),
    views: typeof p.numViews === "number" ? p.numViews : 0,
    bounds: boundsOf(p.extent),
  };
}

export interface SiteRanking {
  /** Drop sites whose footprint is national or larger. */
  localOnly?: boolean;
  /** Most sites to keep from any one organisation, so a prolific publisher can't fill the list. */
  maxPerOrg?: number;
  limit?: number;
}

/**
 * The sites worth offering, most used first. Unfinished and sandbox sites are
 * dropped, and each organisation is limited to its few most-viewed sites.
 */
export function rankHubSites(records: HubRecord[], options: SiteRanking = {}): HubSite[] {
  const { localOnly = true, maxPerOrg = 3, limit = 12 } = options;
  const seen = new Set<string>();
  const sites: HubSite[] = [];
  for (const record of records) {
    const site = toSite(record);
    if (!site || seen.has(site.url) || NOT_READY.test(site.title)) continue;
    if (localOnly && areaOf(site.bounds) > MAX_LOCAL_EXTENT) continue;
    seen.add(site.url);
    sites.push(site);
  }
  sites.sort((a, b) => b.views - a.views);

  const perOrg = new Map<string, number>();
  return sites
    .filter((site) => {
      const count = (perOrg.get(site.org) ?? 0) + 1;
      perOrg.set(site.org, count);
      return count <= maxPerOrg;
    })
    .slice(0, limit);
}

// ----------------------------------------------------------------- layers

export interface HubLayer {
  id: string;
  title: string;
  /** Publishing organisation, shown so people can see whose data this is. */
  source: string;
  url: string;
  modified: number | null;
  /** Bounding-box area in square degrees; smaller means more local. */
  extentArea: number;
  /** Title of the Hub site whose catalog this came from. */
  from: string;
}

/**
 * Queryable layers from one catalog, most local first. A bounding-box search
 * matches every national and global layer too, so each dataset's footprint is
 * the best available signal of how relevant it is to "here".
 */
export function rankHubRecords(records: HubRecord[], from = ""): HubLayer[] {
  const seen = new Set<string>();
  const layers: HubLayer[] = [];
  for (const record of records) {
    const p = record.properties ?? {};
    const url: string = typeof p.url === "string" ? p.url.replace(/^http:/, "https:").replace(/\/+$/, "") : "";
    if (!/\/(FeatureServer|MapServer)(\/\d+)?$/i.test(url) || seen.has(url)) continue;
    const area = areaOf(boundsOf(p.extent));
    if (area > MAX_LOCAL_EXTENT) continue;
    seen.add(url);
    layers.push({
      id: String(p.id ?? record.id ?? url),
      title: String(p.title ?? p.name ?? "Untitled layer"),
      source: String(p.source ?? p.owner ?? "Unknown publisher"),
      url,
      modified: typeof p.modified === "number" ? p.modified : null,
      extentArea: area,
      from,
    });
  }
  return layers.sort((a, b) => a.extentArea - b.extentArea);
}

/**
 * Combine results from several catalogs. Lists are interleaved so every
 * source is represented, and a layer found in more than one catalog is kept
 * once, credited to the first source that listed it.
 */
export function mergeLayers(lists: HubLayer[][], limit = 40): HubLayer[] {
  const seen = new Set<string>();
  const merged: HubLayer[] = [];
  const longest = Math.max(0, ...lists.map((list) => list.length));
  for (let i = 0; i < longest && merged.length < limit; i++) {
    for (const list of lists) {
      const layer = list[i];
      if (!layer || seen.has(layer.url) || merged.length >= limit) continue;
      seen.add(layer.url);
      merged.push(layer);
    }
  }
  return merged;
}

// ---------------------------------------------------------------- requests

async function searchPage(
  catalog: string,
  collection: string,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<HubRecord[]> {
  const url = `${catalog}/api/search/v1/collections/${collection}/items?${new URLSearchParams(params)}`;
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Hub search failed (${response.status}) at ${catalog}`);
  return (await response.json()).features ?? [];
}

function bboxParam(center: LatLon, radius = 500): string {
  return boundsAround(center, radius)
    .map((n) => n.toFixed(6))
    .join(",");
}

/** Hub sites whose area of interest covers a location. */
export async function searchSitesNear(center: LatLon, signal?: AbortSignal): Promise<HubSite[]> {
  const records = await searchPage(ALL_OF_HUB, "site", { bbox: bboxParam(center), limit: "100", filter: SITE_FILTER }, signal);
  return rankHubSites(records);
}

/** Hub sites anywhere whose name matches some words. */
export async function searchSitesByName(query: string, signal?: AbortSignal): Promise<HubSite[]> {
  const records = await searchPage(ALL_OF_HUB, "site", { q: query.trim(), limit: "50", filter: SITE_FILTER }, signal);
  return rankHubSites(records, { localOnly: false, maxPerOrg: 5, limit: 15 });
}

/** Check that an address really is a Hub site, and describe it as well as we can. */
export async function siteFromUrl(input: string, signal?: AbortSignal): Promise<HubSite | null> {
  const url = normalizeSiteUrl(input);
  try {
    const response = await fetch(`${url}/api/search/v1/collections`, { signal });
    if (!response.ok || !Array.isArray((await response.json()).collections)) return null;
  } catch {
    return null;
  }
  return { url, title: new URL(url).host, org: "", views: 0, bounds: null };
}

export interface LayerSearch {
  center: LatLon;
  /** Catalogs to search together. */
  sources: HubSite[];
  /** Free-text filter, e.g. "trees". */
  query?: string;
  signal?: AbortSignal;
}

export interface LayerSearchResult {
  layers: HubLayer[];
  /** Sources that could not be reached, so the interface can say so. */
  failed: HubSite[];
}

/** Feature layers covering a location, from every selected source at once. */
export async function searchLayers(options: LayerSearch): Promise<LayerSearchResult> {
  const params: Record<string, string> = { bbox: bboxParam(options.center), limit: "100", filter: LAYER_FILTER };
  if (options.query?.trim()) params.q = options.query.trim();

  const failed: HubSite[] = [];
  const lists = await Promise.all(
    options.sources.map(async (source) => {
      // The global catalog matches thousands of layers for any point, so read
      // several pages to give the local ones a chance to surface.
      const pages = source.url === ALL_OF_HUB ? 4 : 1;
      try {
        const results = await Promise.all(
          Array.from({ length: pages }, (_, page) =>
            searchPage(source.url, "dataset", { ...params, startindex: String(page * 100 + 1) }, options.signal),
          ),
        );
        return rankHubRecords(results.flat(), source.title);
      } catch (error) {
        if ((error as Error).name === "AbortError") throw error;
        failed.push(source);
        return [];
      }
    }),
  );
  return { layers: mergeLayers(lists), failed };
}
