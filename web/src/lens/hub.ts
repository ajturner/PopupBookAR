/**
 * Layer discovery through the ArcGIS Hub search API (OGC API – Records).
 * Works against the global catalog at hub.arcgis.com or any Hub site's own
 * catalog, e.g. https://opendata.dc.gov.
 */
import { boundsAround, type LatLon } from "../shared/geo";

export const DEFAULT_CATALOG = "https://hub.arcgis.com";

/** Extents larger than this (square degrees) are national or global, not local. */
const MAX_LOCAL_EXTENT = 60;

export interface HubLayer {
  id: string;
  title: string;
  /** Publishing organisation, shown so people can see whose data this is. */
  source: string;
  url: string;
  snippet: string;
  modified: number | null;
  /** Bounding-box area in square degrees; smaller means more local. */
  extentArea: number;
}

interface HubRecord {
  id?: string;
  properties: Record<string, any>;
}

function extentArea(extent: any): number {
  const ring: number[][] | undefined = extent?.coordinates?.[0];
  if (!Array.isArray(ring) || ring.length < 4) return Infinity;
  const xs = ring.map((c) => c[0]);
  const ys = ring.map((c) => c[1]);
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}

/**
 * Keep queryable layers and order them most-local first. A bounding-box search
 * matches every national and global layer too, so the footprint of each
 * dataset is the best available signal of how relevant it is to "here".
 */
export function rankHubRecords(records: HubRecord[], includeRegional = false): HubLayer[] {
  const seen = new Set<string>();
  const layers: HubLayer[] = [];
  for (const record of records) {
    const p = record.properties ?? {};
    const url: string = typeof p.url === "string" ? p.url.replace(/^http:/, "https:") : "";
    if (!/\/(FeatureServer|MapServer)(\/\d+)?\/?$/i.test(url) || seen.has(url)) continue;
    const area = extentArea(p.extent);
    if (!includeRegional && area > MAX_LOCAL_EXTENT) continue;
    seen.add(url);
    layers.push({
      id: String(p.id ?? record.id ?? url),
      title: String(p.title ?? p.name ?? "Untitled layer"),
      source: String(p.source ?? p.owner ?? "Unknown publisher"),
      url,
      snippet: String(p.snippet ?? ""),
      modified: typeof p.modified === "number" ? p.modified : null,
      extentArea: area,
    });
  }
  return layers.sort((a, b) => a.extentArea - b.extentArea);
}

export function normalizeCatalogUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_CATALOG;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export interface HubSite {
  title: string;
  /** Publishing organisation. */
  source: string;
  /** Site address, which is also the base of the site's own search API. */
  url: string;
  extentArea: number;
}

/** Sites that present themselves as a community's main data catalog. */
const OPEN_DATA = /open[\s-]?data|data (hub|portal)|geohub/i;

export function isOpenDataSite(site: HubSite): boolean {
  return OPEN_DATA.test(site.title) || OPEN_DATA.test(new URL(site.url).host);
}

/**
 * Local Hub sites. Open-data portals come first because they hold a
 * community's general catalog; project sites follow, most local first.
 */
export function rankHubSites(records: HubRecord[]): HubSite[] {
  const seen = new Set<string>();
  const sites: HubSite[] = [];
  for (const record of records) {
    const p = record.properties ?? {};
    const url = typeof p.url === "string" ? normalizeCatalogUrl(p.url) : "";
    const area = extentArea(p.extent);
    if (!url || url === DEFAULT_CATALOG || seen.has(url) || area > MAX_LOCAL_EXTENT) continue;
    seen.add(url);
    sites.push({
      title: String(p.title ?? new URL(url).host),
      source: String(p.source ?? p.owner ?? ""),
      url,
      extentArea: area,
    });
  }
  return sites.sort((a, b) => Number(isOpenDataSite(b)) - Number(isOpenDataSite(a)) || a.extentArea - b.extentArea);
}

export interface HubSearchOptions {
  center: LatLon;
  /** Free-text filter, e.g. "trees". */
  query?: string;
  /** Hub site whose catalog to search. Defaults to all of ArcGIS Hub. */
  catalog?: string;
  radius?: number;
  signal?: AbortSignal;
}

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

/**
 * Feature layers that cover a location. The global catalog matches thousands
 * of national layers for any point, so several pages are read and re-ranked
 * to bring the local ones to the top.
 */
export async function searchHubLayers(options: HubSearchOptions): Promise<HubLayer[]> {
  const catalog = normalizeCatalogUrl(options.catalog ?? DEFAULT_CATALOG);
  const params: Record<string, string> = {
    bbox: bboxParam(options.center, options.radius),
    limit: "100",
    filter: "type IN ('Feature Service','Feature Layer')",
  };
  if (options.query?.trim()) params.q = options.query.trim();

  const pages = catalog === DEFAULT_CATALOG ? 4 : 1;
  const results = await Promise.all(
    Array.from({ length: pages }, (_, page) =>
      searchPage(catalog, "dataset", { ...params, startindex: String(page * 100 + 1) }, options.signal),
    ),
  );
  return rankHubRecords(results.flat()).slice(0, 40);
}

/** Hub sites whose area of interest covers a location: the communities to browse. */
export async function searchHubSites(center: LatLon, signal?: AbortSignal): Promise<HubSite[]> {
  const records = await searchPage(
    DEFAULT_CATALOG,
    "site",
    { bbox: bboxParam(center), limit: "100", filter: "type IN ('Hub Site Application','Site Application')" },
    signal,
  );
  return rankHubSites(records).slice(0, 8);
}
