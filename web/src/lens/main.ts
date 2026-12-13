import "@esri/calcite-components/components/calcite-action";
import "@esri/calcite-components/components/calcite-button";
import "@esri/calcite-components/components/calcite-chip";
import "@esri/calcite-components/components/calcite-input-text";
import "@esri/calcite-components/components/calcite-label";
import "@esri/calcite-components/components/calcite-list";
import "@esri/calcite-components/components/calcite-list-item";
import "@esri/calcite-components/components/calcite-list-item-group";
import "@esri/calcite-components/components/calcite-notice";
import "@esri/calcite-components/components/calcite-panel";
import "@esri/calcite-components/components/calcite-segmented-control";
import "@esri/calcite-components/components/calcite-segmented-control-item";
import "@esri/calcite-components/components/calcite-sheet";
import "@esri/calcite-components/components/calcite-slider";
import "@esri/calcite-components/components/calcite-switch";

import { bearingDegrees, distanceMeters, formatDistance, type LatLon } from "../shared/geo";
import { EVENTS_LAYER_ID, EVENTS_RADIUS, eventFeatures, searchEventsNear, type HubEvent } from "./events";
import {
  HUB_WIDE,
  looksLikeUrl,
  normalizeSiteUrl,
  searchLayers,
  searchSitesByName,
  searchSitesNear,
  siteCovers,
  siteFromUrl,
  type HubLayer,
  type HubSite,
} from "./hub";
import { LensLayer, type LayerSeed, type LensFeature } from "./layers";
import {
  REGISTRY,
  cleanScientificName,
  describeHeading,
  linksOut,
  planFromUrl,
  scientificNameField,
  subjectClause,
  whereFor,
  type LinkedLayer,
  type Taxon,
} from "./link";
import { NEARBY_RADIUS, arrangeByCount, countNearby, eachLimited } from "./nearby";
import { LensScene, type LensMode, type Tap } from "./scene";
import { OrientationSensor, watchLocation, type LocationFix } from "./sensors";
import { PositionFilter } from "./smoothing";
import { SourceBook, describeSources, effectiveSources, type EffectiveSources } from "./sources";
import { load, save } from "./store";
import { taxaById, taxonByName } from "./taxa";

/** U.S. Capitol: where the preview opens before a real location is known. */
const PREVIEW_LOCATION: LatLon = { lat: 38.89099, lon: -77.00037 };

/** The layers the original Unity prototype shipped with, offered when in Washington, DC. */
const STARTER_LAYERS: LayerSeed[] = [
  {
    id: "dc-trees",
    title: "Street trees",
    source: "DDOT Urban Forestry",
    url: "https://services.arcgis.com/bkrWlSKcjUDFDtgw/ArcGIS/rest/services/DC_Trees_Republished/FeatureServer/0",
    labelField: "CMMN_NM",
    radius: 150,
  },
  {
    id: "dc-permits",
    title: "Construction permits",
    source: "DDOT",
    url: "https://maps2.dcgis.dc.gov/dcgis/rest/services/DDOT/TOPS/MapServer/0",
    labelField: "TypeDetailNames",
    radius: 80,
  },
  {
    id: "dc-crashes",
    title: "Vehicle crashes",
    source: "DC Metropolitan Police Department",
    url: "https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Public_Safety_WebMercator/MapServer/24",
    radius: 250,
  },
  {
    id: "dc-wards",
    title: "Ward boundaries (2012)",
    source: "DC Office of Planning",
    url: "https://services.arcgis.com/bkrWlSKcjUDFDtgw/arcgis/rest/services/DC_Wards_2012/FeatureServer/0",
    labelField: "NAME",
    radius: 50,
  },
];
const STARTER_RANGE = 40_000;

const LAYERS_KEY = "lens.layers";
const EVENTS_KEY = "lens.events";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ------------------------------------------------------------------- link

/** What the address asks for, in the shared Parfocal convention (ajturner/parfocal). */
const plan = planFromUrl(location.href, STARTER_LAYERS);
/** Layers the link named, by seed id, with the alias its filters use. */
const linked = new Map<string, LinkedLayer>(plan.layers.map((l) => [l.seed.id, l]));
/** A linked place farther than this from the person is shown as if they were there. */
const LINK_REACH = 5_000;
/** The link's subjects, looked up on iNaturalist so they can be matched by scientific name. */
const taxaReady = plan.taxa.length ? taxaById(plan.taxa) : Promise.resolve(new Map<string, Taxon | null>());

// ------------------------------------------------------------------ state

const simulated: LatLon | null = plan.place ? { lat: plan.place.lat, lon: plan.place.lon } : null;
/** Set once a real fix lands near the linked place, so the lens follows the person from then on. */
let followDevice = !simulated;

let here: LatLon = simulated ?? PREVIEW_LOCATION;
let hasRealFix = false;
let lastFix: LocationFix | null = null;
let queryCenter: LatLon = here;
let layerCounter = 0;

/** Layers switched on, the seeds they came from, and how many features each has drawn. */
const active = new Map<string, LensLayer>();
const activeSeeds = new Map<string, LayerSeed>();
const drawn = new Map<string, number | "loading" | "failed">();

const steady = new PositionFilter();
const book = new SourceBook();
/** Hub sites covering this place; null until looked up. */
let nearSites: HubSite[] | null = null;
let effective: EffectiveSources = { sources: [HUB_WIDE], automatic: true };

/** Layers found in the current sources, and how many features each has nearby. */
let results: HubLayer[] = [];
const counts = new Map<string, number | null>();
let showEmpty = false;

let eventsOn = load(EVENTS_KEY, true);
let events: HubEvent[] | "loading" | "failed" = "loading";

const orientation = new OrientationSensor();
const scene = new LensScene($<HTMLCanvasElement>("gl"), $<HTMLVideoElement>("camera"), orientation, here);

// ----------------------------------------------------------------- status

const modeNames: Record<LensMode, string> = { preview: "Preview", window: "Camera", xr: "AR" };

function updateStatus(): void {
  $("status-mode").textContent = modeNames[scene.mode];
  $("status-count").textContent = `${scene.featureCount} feature${scene.featureCount === 1 ? "" : "s"}`;
  const where = `${here.lat.toFixed(5)}, ${here.lon.toFixed(5)}`;
  $("status-location").textContent = lastFix
    ? `${where} ±${Math.round(lastFix.accuracy)} m`
    : simulated
      ? `${plan.place?.label ?? where} (linked place)`
      : "U.S. Capitol (preview)";
  $("stop").hidden = scene.mode !== "window";
}

scene.onModeChange = updateStatus;

/** Areas the viewer is standing in are named at the top of the view; tap one for its details. */
const MAX_INSIDE = 3;
scene.onInsideChange = (features) => {
  const row = $("inside");
  row.hidden = features.length === 0;
  const chips = features.slice(0, MAX_INSIDE).map((feature) => {
    const chip = document.createElement("calcite-button") as any;
    chip.scale = "s";
    chip.round = true;
    chip.kind = "inverse";
    chip.iconStart = "pin-tear";
    chip.textContent = `In ${feature.label}`;
    chip.addEventListener("click", () => void showFeature(feature));
    return chip;
  });
  if (features.length > MAX_INSIDE) {
    const more = document.createElement("calcite-chip") as any;
    more.scale = "s";
    more.textContent = `+${features.length - MAX_INSIDE} more`;
    chips.push(more);
  }
  row.replaceChildren(...chips);
};

/** A dismissible message above the view, for things the person should know but needn't act on. */
function note(text: string): void {
  $("message-text").textContent = text;
  ($("message") as any).open = true;
}

// ---------------------------------------------------------- active layers

async function loadLayer(layer: LensLayer): Promise<void> {
  try {
    const features = await layer.queryAround(here);
    // The layer may have been switched off while the request was in flight.
    if (active.get(layer.id) !== layer) return;
    scene.setFeatures(layer.id, features);
    drawn.set(layer.id, features.length);
  } catch (error) {
    console.warn(`Could not load ${layer.title}`, error);
    if (active.get(layer.id) === layer) drawn.set(layer.id, "failed");
  }
  updateStatus();
  scheduleRender();
}

function rememberLayers(): void {
  save(LAYERS_KEY, [...activeSeeds.values()]);
}

async function activate(seed: LayerSeed, remember = true): Promise<void> {
  const layer = new LensLayer(seed, layerCounter++);
  active.set(seed.id, layer);
  activeSeeds.set(seed.id, seed);
  drawn.set(seed.id, "loading");
  if (remember) rememberLayers();
  scheduleRender();
  try {
    await layer.load();
  } catch (error) {
    console.warn(`Could not open ${seed.title}`, error);
    if (active.get(seed.id) === layer) drawn.set(seed.id, "failed");
    scheduleRender();
    return;
  }
  if (active.get(seed.id) !== layer) return;
  await applyLink(layer);
  if (active.get(seed.id) !== layer) return;
  mapApi?.add(layer);
  await loadLayer(layer);
}

/** Field names by role for a layer: from the link, or from the registry when the layer is one it names. */
function rolesFor(seedId: string): Record<string, string> {
  return linked.get(seedId)?.roles ?? REGISTRY.find((s) => s.name === seedId)?.roles ?? {};
}

/** The link's filters and subject, applied to one layer once its fields are known. */
async function applyLink(layer: LensLayer): Promise<void> {
  if (!plan.link.filters.length && !plan.taxa.length) return;
  const taxa = await taxaReady;
  const fields = layer.fieldTypes();
  const roles = rolesFor(layer.id);
  const alias = linked.get(layer.id)?.alias ?? "";
  const { where, notes } = whereFor(plan.link.filters, { alias, roles, labelField: layer.labelFieldName }, fields, taxa);
  layer.filterWhere = where;
  layer.highlightWhere = subjectClause(plan.taxa.map((id) => `inaturalist/taxon/${id}`), roles, fields, taxa);
  if (notes.length) note(notes.join(" "));
}

function deactivate(seed: LayerSeed): void {
  const layer = active.get(seed.id);
  if (layer) mapApi?.remove(layer);
  active.delete(seed.id);
  activeSeeds.delete(seed.id);
  drawn.delete(seed.id);
  scene.removeLayer(seed.id);
  rememberLayers();
  updateStatus();
  scheduleRender();
}

async function reloadActiveLayers(): Promise<void> {
  queryCenter = here;
  await Promise.all([...active.values()].map((layer) => loadLayer(layer)));
}

// ----------------------------------------------------------------- events

let eventsRequest: AbortController | null = null;

async function loadEvents(): Promise<void> {
  eventsRequest?.abort();
  if (!eventsOn) {
    scene.removeLayer(EVENTS_LAYER_ID);
    updateStatus();
    scheduleRender();
    return;
  }
  const request = (eventsRequest = new AbortController());
  events = "loading";
  scheduleRender();
  try {
    const found = await searchEventsNear(here, request.signal);
    if (request.signal.aborted || !eventsOn) return;
    events = found;
    scene.setFeatures(EVENTS_LAYER_ID, eventFeatures(found));
  } catch (error) {
    if (request.signal.aborted) return;
    console.warn("Could not load events", error);
    events = "failed";
  }
  updateStatus();
  scheduleRender();
}

function describeEvents(): string {
  if (!eventsOn) return "Public events from ArcGIS Hub";
  if (events === "loading") return "Looking for upcoming events…";
  if (events === "failed") return "Events could not be loaded";
  const range = formatDistance(EVENTS_RADIUS);
  return events.length === 0 ? `None upcoming within ${range}` : `${events.length} upcoming within ${range}`;
}

// ------------------------------------------------------------- layer list

function row(label: string, description: string, checked: boolean, onToggle: (checked: boolean) => void): HTMLElement {
  const item = document.createElement("calcite-list-item");
  item.setAttribute("label", label);
  item.setAttribute("description", description);
  const toggle = document.createElement("calcite-switch") as any;
  toggle.slot = "actions-end";
  toggle.label = `Show ${label}`;
  toggle.checked = checked;
  toggle.addEventListener("calciteSwitchChange", () => onToggle(toggle.checked));
  item.append(toggle);
  return item;
}

function group(heading: string, rows: HTMLElement[]): HTMLElement | null {
  if (rows.length === 0) return null;
  const element = document.createElement("calcite-list-item-group");
  element.setAttribute("heading", heading);
  element.append(...rows);
  return element;
}

function layerRow(seed: LayerSeed, description: string): HTMLElement {
  return row(seed.title, description, active.has(seed.id), (on) => (on ? void activate(seed) : deactivate(seed)));
}

function describeActive(seed: LayerSeed): string {
  const state = drawn.get(seed.id);
  const radius = formatDistance(active.get(seed.id)?.radius ?? NEARBY_RADIUS);
  if (state === "loading" || state === undefined) return `${seed.source} · loading…`;
  if (state === "failed") return `${seed.source} · could not be loaded`;
  return `${seed.source} · ${state} within ${radius}`;
}

function hubSeed(layer: HubLayer): LayerSeed {
  return { id: `hub-${layer.id}`, title: layer.title, source: layer.source, url: layer.url };
}

function describeResult(layer: HubLayer): string {
  const parts = [layer.source];
  if (!counts.has(layer.url)) parts.push("checking what's nearby…");
  else {
    const count = counts.get(layer.url);
    parts.push(count === null ? "couldn't check what's nearby" : `${count} within ${formatDistance(NEARBY_RADIUS)}`);
  }
  // Only worth saying where a layer came from when there is more than one place it could have.
  if (effective.sources.length > 1 && layer.from) parts.push(`via ${layer.from}`);
  return parts.join(" · ");
}

function renderLayers(): void {
  const eventsRow = row("Events near you", describeEvents(), eventsOn, (on) => {
    eventsOn = on;
    save(EVENTS_KEY, on);
    void loadEvents();
  });

  const showing = [...activeSeeds.values()].map((seed) => layerRow(seed, describeActive(seed)));
  if (eventsOn) showing.unshift(eventsRow);

  const inDC = distanceMeters(here, PREVIEW_LOCATION) <= STARTER_RANGE;
  const starters = inDC ? STARTER_LAYERS.filter((seed) => !active.has(seed.id)) : [];

  // Results that aren't already on, with what's actually nearby first.
  const candidates = results.filter((layer) => !active.has(hubSeed(layer).id));
  const pending = candidates.filter((layer) => !counts.has(layer.url));
  const { nearby, unknown, empty } = arrangeByCount(
    candidates.filter((layer) => counts.has(layer.url)).map((layer) => ({ item: layer, count: counts.get(layer.url)! })),
  );
  const found = [...nearby.map((c) => c.item), ...pending, ...unknown.map((c) => c.item)];
  if (showEmpty) found.push(...empty.map((c) => c.item));

  const groups = [
    group("Showing now", showing),
    group("Found near you", [
      ...(eventsOn ? [] : [eventsRow]),
      ...found.map((layer) => layerRow(hubSeed(layer), describeResult(layer))),
    ]),
    group(
      "Starter layers for Washington, DC",
      starters.map((seed) => layerRow(seed, seed.source)),
    ),
  ].filter((g): g is HTMLElement => g !== null);
  $("layer-list").replaceChildren(...groups);

  $("empty-row").hidden = empty.length === 0;
  const range = formatDistance(NEARBY_RADIUS);
  const toggle = $("toggle-empty") as any;
  toggle.iconStart = showEmpty ? "chevron-up" : "chevron-down";
  toggle.textContent = showEmpty
    ? `Hide layers with nothing within ${range}`
    : `Show ${empty.length} layer${empty.length === 1 ? "" : "s"} with nothing within ${range}`;
}

let renderQueued = false;
/** Many small updates (counts arriving, layers loading) become one redraw. */
function scheduleRender(): void {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderLayers();
  });
}

// -------------------------------------------------------------- hub search

let hubRequest: AbortController | null = null;
let hubSearched = false;

function hubNotice(text: string | null, kind: "brand" | "danger" = "brand"): void {
  const notice = $("hub-notice") as any;
  notice.kind = kind;
  notice.open = text !== null && text !== "";
  if (text) $("hub-message").textContent = text;
}

async function searchHub(): Promise<void> {
  hubSearched = true;
  hubRequest?.abort();
  const request = (hubRequest = new AbortController());
  const list = $("layer-list");
  list.setAttribute("aria-busy", "true");

  try {
    if (nearSites === null) {
      $("sources-summary").textContent = "Finding Hub sites near you…";
      let sites: HubSite[] = [];
      try {
        sites = await searchSitesNear(here, request.signal);
      } catch (error) {
        if (request.signal.aborted) return;
        console.warn("Could not list nearby Hub sites", error);
      }
      if (request.signal.aborted) return;
      nearSites = sites;
      if (($("sources-sheet") as any).open) renderSites();
    }
    effective = effectiveSources(book.listSelected(), nearSites, here);
    $("sources-summary").textContent = describeSources(effective);
    hubNotice(`Searching ${effective.sources.map((s) => s.title).join(", ")}…`);

    const { layers, failed } = await searchLayers({
      center: here,
      sources: effective.sources,
      query: ($("layer-query") as any).value ?? "",
      signal: request.signal,
    });
    if (request.signal.aborted) return;
    results = layers;
    counts.clear();
    showEmpty = false;
    renderLayers();

    const unreachable = failed.length ? `Couldn't reach ${failed.map((s) => s.title).join(", ")}.` : "";
    const kind = failed.length ? "danger" : "brand";
    if (layers.length === 0) {
      hubNotice(`No layers found here. Try another topic or add a source. ${unreachable}`.trim(), kind);
      return;
    }

    // Ask each layer how much it has nearby, so empty ones can step aside.
    hubNotice(`Checking ${layers.length} layers for what's within ${formatDistance(NEARBY_RADIUS)}…`);
    await eachLimited(layers, 6, async (layer) => {
      if (request.signal.aborted) return;
      const count = await countNearby(layer.url, here, NEARBY_RADIUS, request.signal);
      if (request.signal.aborted) return;
      counts.set(layer.url, count);
      scheduleRender();
    });
    if (request.signal.aborted) return;
    const anyNearby = layers.some((layer) => (counts.get(layer.url) ?? 0) > 0);
    const nothing = anyNearby ? "" : "None of these layers has anything this close to you.";
    hubNotice(`${nothing} ${unreachable}`.trim(), kind);
  } catch (error) {
    if (request.signal.aborted) return;
    console.warn("Hub search failed", error);
    hubNotice("Could not search ArcGIS Hub. Check your connection and try again.", "danger");
  } finally {
    if (hubRequest === request) list.removeAttribute("aria-busy");
  }
}

let searchTimer = 0;
function scheduleSearch(): void {
  clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => void searchHub(), 400);
}

// ----------------------------------------------------------------- sources

type SourceTab = "near" | "favorites" | "search";
let sourceTab: SourceTab = "near";
let siteResults: HubSite[] = [];
let siteSearchState: "idle" | "searching" | "none" | "failed" = "idle";
let sourcesChanged = false;

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

function describeSite(site: HubSite, inUse: boolean): string {
  const parts: string[] = [];
  if (site.url === HUB_WIDE.url) parts.push("Every public Hub catalog");
  else if (site.org) parts.push(site.org);
  if (site.views > 0) parts.push(`${compact.format(site.views)} views`);
  if (site.bounds && !siteCovers(site, here)) parts.push("doesn't cover this place");
  else if (inUse && effective.automatic) parts.push("in use until you choose");
  return parts.join(" · ");
}

/** The first explicit choice replaces the automatic one, so keep what was automatic. */
function adoptAutomaticSources(): void {
  if (!effective.automatic) return;
  for (const site of effective.sources) book.setSelected(site, true);
}

function sourcesEdited(): void {
  sourcesChanged = true;
  effective = effectiveSources(book.listSelected(), nearSites ?? [], here);
  $("sources-summary").textContent = describeSources(effective);
  renderSites();
}

function siteRow(site: HubSite): HTMLElement {
  const inUse = effective.sources.some((s) => s.url === site.url);
  const item = document.createElement("calcite-list-item");
  item.setAttribute("label", site.title);
  item.setAttribute("description", describeSite(site, inUse));

  if (site.url !== HUB_WIDE.url) {
    const favorite = book.isFavorite(site.url);
    const star = document.createElement("calcite-action") as any;
    star.slot = "actions-end";
    star.className = "favorite-toggle";
    star.icon = "star";
    star.active = favorite;
    if (favorite) star.style.setProperty("--calcite-action-text-color-press", "var(--calcite-color-status-warning)");
    star.text = favorite ? `Remove ${site.title} from favorites` : `Add ${site.title} to favorites`;
    star.addEventListener("click", () => {
      adoptAutomaticSources();
      book.setFavorite(site, !favorite);
      sourcesEdited();
    });
    item.append(star);
  }

  const toggle = document.createElement("calcite-switch") as any;
  toggle.slot = "actions-end";
  toggle.label = `Look in ${site.title}`;
  toggle.checked = inUse || book.isSelected(site.url);
  toggle.addEventListener("calciteSwitchChange", () => {
    const on = toggle.checked;
    adoptAutomaticSources();
    book.setSelected(site, on);
    sourcesEdited();
  });
  item.append(toggle);
  return item;
}

function renderSites(): void {
  let sites: HubSite[] = [];
  let message: string | null = null;

  if (sourceTab === "near") {
    sites = [...(nearSites ?? []), HUB_WIDE];
    if (nearSites === null) message = "Finding Hub sites near you…";
    else if (nearSites.length === 0) message = "No Hub site lists this place in its area. Search for one by name, or look in all of ArcGIS Hub.";
  } else if (sourceTab === "favorites") {
    sites = book.listFavorites();
    if (sites.length === 0) message = "Star a site to keep it here. Favorites stay switched on wherever they have data.";
  } else {
    sites = siteResults;
    message = {
      idle: sites.length ? null : "Search by a site's name or place, or paste its address, like opendata.dc.gov.",
      searching: "Searching…",
      none: "No Hub site matches that.",
      failed: "Could not search ArcGIS Hub. Check your connection and try again.",
    }[siteSearchState];
  }

  $("site-query").hidden = sourceTab !== "search";
  $("site-list").replaceChildren(...sites.map(siteRow));
  const notice = $("site-notice") as any;
  notice.kind = siteSearchState === "failed" && sourceTab === "search" ? "danger" : "brand";
  notice.open = message !== null;
  if (message !== null) $("site-message").textContent = message;
}

let siteRequest: AbortController | null = null;
let siteTimer = 0;

async function searchSites(): Promise<void> {
  siteRequest?.abort();
  const request = (siteRequest = new AbortController());
  const text = String(($("site-query") as any).value ?? "").trim();
  siteResults = [];
  if (!text) {
    siteSearchState = "idle";
    renderSites();
    return;
  }
  siteSearchState = "searching";
  renderSites();
  try {
    let found: HubSite[];
    if (looksLikeUrl(text)) {
      const site = await siteFromUrl(text, request.signal);
      found = site ? [site] : [];
    } else {
      found = await searchSitesByName(text, request.signal);
    }
    if (request.signal.aborted) return;
    siteResults = found;
    siteSearchState = found.length ? "idle" : "none";
  } catch (error) {
    if (request.signal.aborted) return;
    console.warn("Site search failed", error);
    siteSearchState = "failed";
  }
  renderSites();
}

// --------------------------------------------------------------------- map

interface MapApi {
  add(layer: LensLayer): void;
  remove(layer: LensLayer): void;
  moveTo(point: LatLon): void;
}
let mapApi: MapApi | null = null;
let mapLoading = false;

/** The map and its SDK are only loaded when someone opens the map sheet. */
async function ensureMap(): Promise<void> {
  if (mapApi || mapLoading) return;
  mapLoading = true;
  const [{ default: Graphic }, { default: GraphicsLayer }] = await Promise.all([
    import("@arcgis/core/Graphic.js"),
    import("@arcgis/core/layers/GraphicsLayer.js"),
    import("@arcgis/map-components/components/arcgis-map"),
    import("@arcgis/map-components/components/arcgis-zoom"),
  ]);

  const mapElement = document.createElement("arcgis-map") as any;
  mapElement.basemap = "streets-vector";
  mapElement.center = [here.lon, here.lat];
  mapElement.zoom = 17;
  const zoom = document.createElement("arcgis-zoom");
  zoom.setAttribute("slot", "top-left");
  mapElement.append(zoom);
  $("map-host").append(mapElement);
  await mapElement.viewOnReady();

  const youAreHere = new GraphicsLayer({ title: "You are here" });
  const marker = new Graphic({
    geometry: { type: "point", longitude: here.lon, latitude: here.lat },
    symbol: { type: "simple-marker", color: "#1971c2", size: 14, outline: { color: "white", width: 2 } },
  } as any);
  youAreHere.add(marker);
  mapElement.map.add(youAreHere);

  mapApi = {
    add: (layer) => mapElement.map.add(layer.layer, 0),
    remove: (layer) => mapElement.map.remove(layer.layer),
    moveTo: (point) => {
      marker.geometry = { type: "point", longitude: point.lon, latitude: point.lat } as any;
      mapElement.center = [point.lon, point.lat];
    },
  };
  for (const layer of active.values()) mapApi.add(layer);
}

// ---------------------------------------------------------------- location

/** Everything that depends on where "here" is gets looked up again. */
function placeChanged(): void {
  hubRequest?.abort();
  nearSites = null;
  results = [];
  counts.clear();
  if (hubSearched) void searchHub();
  void loadEvents();
  void reloadActiveLayers();
  scheduleRender();
}

function onFix(fix: LocationFix): void {
  if (!followDevice) {
    // Opened at a linked place: follow the person only if they are actually there.
    if (simulated && distanceMeters(fix, simulated) > LINK_REACH) {
      note(`You're ${formatDistance(distanceMeters(fix, simulated))} from ${plan.place?.label ?? "the linked place"}, so the lens shows it as if you were there. Drag to look around.`);
      stopWatching?.();
      return;
    }
    followDevice = true;
  }
  lastFix = fix;
  here = fix;
  if (!hasRealFix) {
    // First real fix: everything so far was placed around the preview location.
    hasRealFix = true;
    steady.update(fix);
    scene.setOrigin(fix);
    placeChanged();
  } else {
    // Fixes wander by metres even when standing still; the view follows a steadied position.
    scene.setViewer(steady.update(fix));
    const smallestRadius = Math.min(NEARBY_RADIUS, ...[...active.values()].map((layer) => layer.radius));
    if (distanceMeters(fix, queryCenter) > smallestRadius * 0.5) void reloadActiveLayers();
  }
  mapApi?.moveTo(fix);
  updateStatus();
}

let stopWatching: (() => void) | null = null;

async function start(): Promise<void> {
  $("welcome").hidden = true;
  // Motion access must be requested inside the tap that started this.
  await orientation.start();
  if (!stopWatching) stopWatching = watchLocation(onFix, note);

  try {
    if (await LensScene.xrSupported()) {
      await scene.startXR($("overlay"), handleTap);
    } else {
      await scene.startWindow();
      // Laptops expose the orientation API without a sensor behind it, so wait for a real reading.
      window.setTimeout(() => {
        if (scene.mode === "window" && !orientation.hasReading) {
          note("No compass reading from this device, so the view can't follow where you point it. Drag to look around.");
        }
      }, 2500);
    }
  } catch (error) {
    console.warn("Could not start the camera", error);
    note("The camera could not be started. You can keep exploring in preview: drag to look around.");
  }
  updateStatus();
}

// ---------------------------------------------------------- feature details

async function showFeature(feature: LensFeature): Promise<void> {
  const layer = active.get(feature.layerId);
  if (!layer && !feature.details) return;
  const panel = $("feature-panel");
  const list = $("feature-list");
  const origin = feature.subtitle ?? (layer ? `${layer.title} · ${layer.source}` : "");
  const away = `${formatDistance(distanceMeters(feature.position, here))} away`;
  panel.setAttribute("heading", feature.label);
  panel.setAttribute("description", origin ? `${origin} · ${away}` : away);
  list.replaceChildren();
  ($("feature-sheet") as any).open = true;

  let details = feature.details;
  if (!details && layer) {
    list.setAttribute("aria-busy", "true");
    try {
      details = await layer.attributesFor(feature.objectId);
    } catch (error) {
      console.warn("Could not load attributes", error);
    } finally {
      list.removeAttribute("aria-busy");
    }
  }
  for (const { name, value } of details ?? []) {
    const item = document.createElement("calcite-list-item");
    item.setAttribute("label", value);
    item.setAttribute("description", name);
    list.append(item);
  }
  if (layer) void addLinksOut(feature, layer);
}

/** "Learn to recognize it" and "The story of this spot": the same place, opened in the other apps. */
async function addLinksOut(feature: LensFeature, layer: LensLayer): Promise<void> {
  let taxonId: string | undefined;
  const field = scientificNameField(rolesFor(layer.id), layer.fieldTypes());
  if (field) {
    try {
      const raw = await layer.valueOf(feature.objectId, field);
      const name = typeof raw === "string" ? cleanScientificName(raw) : null;
      taxonId = name ? (await taxonByName(name))?.id : undefined;
    } catch (error) {
      console.warn("Could not name this feature's taxon", error);
    }
  }
  // The person may have opened another feature while this was being looked up.
  if ($("feature-panel").getAttribute("heading") !== feature.label) return;
  const registryName = REGISTRY.find((s) => s.name === layer.id || `link:${s.name}` === layer.id)?.name;
  const links = linksOut({ label: feature.label, position: feature.position, taxonId, source: registryName }, location.href);
  const groupEl = document.createElement("calcite-list-item-group");
  groupEl.setAttribute("heading", "Open in");
  for (const link of links) {
    const item = document.createElement("calcite-list-item") as any;
    item.label = link.title;
    item.description = link.app === "fieldkey" ? "FieldKey" : "NatureScope";
    item.iconStart = link.app === "fieldkey" ? "leaf" : "book";
    item.addEventListener("calciteListItemSelect", () => window.open(link.url, "_blank", "noopener"));
    item.dataset.href = link.url;
    groupEl.append(item);
  }
  $("feature-list").append(groupEl);
}

// ---------------------------------------------------------------- matching

/**
 * Matching a marker to the real world, in two taps: the marker, then the spot
 * on the ground where the thing it marks really is.
 */
let matching: { step: "pick" } | { step: "place"; feature: LensFeature } | null = null;

function guide(text: string | null): void {
  ($("guide") as any).open = text !== null;
  if (text !== null) $("guide-text").textContent = text;
}

function describeAlignment(): string {
  const parts: string[] = [];
  if (scene.matchCount > 0) {
    const markers = `${scene.matchCount} marker${scene.matchCount === 1 ? "" : "s"} matched`;
    parts.push(scene.rotationMatched ? `${markers}: position and rotation corrected.` : `${markers}: position corrected.`);
  }
  if (scene.mode === "xr") {
    const { ground, anchored } = scene.tracking;
    parts.push(ground ? "Ground found." : "Still looking for the ground: point the phone at the ground a few steps ahead.");
    if (anchored) parts.push("Held to the world by the phone's tracking.");
  }
  return parts.join(" ");
}

function updateAlignment(): void {
  $("align-status").textContent = describeAlignment();
  $("match-clear").hidden = scene.matchCount === 0;
}

function startMatching(): void {
  setOpen("align-sheet", false);
  $("welcome").hidden = true;
  matching = { step: "pick" };
  guide("Tap a marker for something you can see in the real world.");
}

function stopMatching(): void {
  matching = null;
  guide(null);
}

function handleTap(tap: Tap): void {
  if (!matching) {
    if (tap.feature) void showFeature(tap.feature);
    return;
  }
  if (matching.step === "pick") {
    if (!tap.feature) return guide("That wasn't a marker. Tap a marker for something you can see in the real world.");
    matching = { step: "place", feature: tap.feature };
    return guide(`Now tap the ground where “${tap.feature.label}” really is.`);
  }
  if (!tap.ground) return guide(`Tap a spot on the ground, below the horizon, where “${matching.feature.label}” really is.`);
  scene.match(matching.feature.key, tap.ground);
  matching = { step: "pick" };
  guide(
    scene.rotationMatched
      ? "Position and rotation corrected. Match another marker to refine, or tap Done."
      : "Moved into place. To correct rotation too, match a second marker at least 5 m from the first.",
  );
}

// ------------------------------------------------------------------ wiring

function setOpen(sheetId: string, open: boolean): void {
  ($(sheetId) as any).open = open;
}

function bindSheet(sheetId: string, panelId: string, onClose?: () => void): void {
  $(panelId).addEventListener("calcitePanelClose", () => {
    setOpen(sheetId, false);
    ($(panelId) as any).closed = false;
    onClose?.();
  });
}

function openLayers(): void {
  setOpen("layers-sheet", true);
  renderLayers();
  if (!hubSearched) void searchHub();
}

bindSheet("layers-sheet", "layers-panel");
bindSheet("map-sheet", "map-panel");
bindSheet("align-sheet", "align-panel");
bindSheet("feature-sheet", "feature-panel");
// Closing Sources returns to the layers, searched afresh if the sources changed.
bindSheet("sources-sheet", "sources-panel", () => {
  setOpen("layers-sheet", true);
  if (sourcesChanged) void searchHub();
  sourcesChanged = false;
});

$("open-layers").addEventListener("click", openLayers);
$("open-map").addEventListener("click", () => {
  setOpen("map-sheet", true);
  void ensureMap();
});
$("open-align").addEventListener("click", () => {
  updateAlignment();
  setOpen("align-sheet", true);
});
$("match").addEventListener("click", startMatching);
$("match-clear").addEventListener("click", () => {
  scene.clearMatches();
  updateAlignment();
});
$("guide-done").addEventListener("click", stopMatching);
$("open-sources").addEventListener("click", () => {
  setOpen("layers-sheet", false);
  setOpen("sources-sheet", true);
  renderSites();
});

$("start").addEventListener("click", () => void start());
$("explore").addEventListener("click", () => ($("welcome").hidden = true));
$("stop").addEventListener("click", () => scene.stopWindow());
$("layer-query").addEventListener("calciteInputTextInput", scheduleSearch);
$("toggle-empty").addEventListener("click", () => {
  showEmpty = !showEmpty;
  renderLayers();
});
$("source-tabs").addEventListener("calciteSegmentedControlChange", (event) => {
  sourceTab = (event.target as any).value as SourceTab;
  renderSites();
});
$("site-query").addEventListener("calciteInputTextInput", () => {
  clearTimeout(siteTimer);
  siteTimer = window.setTimeout(() => void searchSites(), 400);
});
$("trim").addEventListener("calciteSliderInput", (event) => {
  scene.headingTrim = Number((event.target as any).value);
});
$("realign").addEventListener("click", () => {
  if (lastFix) {
    steady.reset();
    steady.update(lastFix);
    scene.setOrigin(lastFix);
  } else scene.align();
  updateAlignment();
  void reloadActiveLayers();
});

// A tap selects a feature; a drag looks around.
let pressed: { x: number; y: number } | null = null;
const canvas = $<HTMLCanvasElement>("gl");
canvas.addEventListener("pointerdown", (e) => (pressed = { x: e.clientX, y: e.clientY }));
canvas.addEventListener("pointerup", (e) => {
  if (!pressed || Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > 6) return;
  handleTap(scene.tapAt(e.clientX, e.clientY));
});

// In AR, taps on the interface must not also count as taps on the world.
$("overlay").addEventListener("beforexrselect", (event) => {
  if (event.target !== $("overlay")) event.preventDefault();
});

// --------------------------------------------------------------- start-up

// Hub sites named in the address join the sources: ?src=opendata.dc.gov, or the older ?catalog=
for (const site of plan.sites) {
  const url = normalizeSiteUrl(site);
  if (url !== HUB_WIDE.url && !book.isSelected(url)) {
    book.setSelected({ url, title: new URL(url).host, org: "", views: 0, bounds: null }, true);
  }
}

// Bring back the layers that were on last time. On a first visit in DC, open
// with street trees so the first screen is never empty. A link with
// srcmode=only shows its own layers and nothing else.
const remembered = load<LayerSeed[] | null>(LAYERS_KEY, null);
const opening = plan.only
  ? []
  : (remembered ?? (distanceMeters(here, PREVIEW_LOCATION) <= STARTER_RANGE && !plan.layers.length ? [STARTER_LAYERS[0]] : []));
for (const seed of opening) void activate(seed);
// Layers from a link are shown but not remembered: the next plain visit opens as before.
for (const { seed } of plan.layers) if (!active.has(seed.id)) void activate(seed, false);
void openLinkedItems();

async function openLinkedItems(): Promise<void> {
  for (const item of plan.items) {
    try {
      const response = await fetch(`https://www.arcgis.com/sharing/rest/content/items/${item.id}?f=json`);
      const info = (await response.json()) as { url?: string; title?: string; owner?: string; type?: string };
      if (!info.url || !/Feature Service|Map Service/.test(info.type ?? "")) throw new Error("not a layer");
      const url = /\/\d+\/?$/.test(info.url) ? info.url : `${info.url.replace(/\/$/, "")}/${item.layer ?? 0}`;
      const seed: LayerSeed = { id: `link:${url}`, title: info.title ?? "Linked layer", source: info.owner ?? "ArcGIS Online", url };
      linked.set(seed.id, { alias: item.alias, seed, roles: {} });
      if (!active.has(seed.id)) void activate(seed, false);
    } catch (error) {
      console.warn(`Could not open item ${item.id}`, error);
      note(`The ArcGIS item ${item.id} couldn't be opened as a layer.`);
    }
  }
}

// Coming from another app: a way back to it.
if (plan.back) {
  const back = $("back") as any;
  back.href = plan.back.url;
  back.textContent = plan.back.name;
  back.hidden = false;
}

// Which way to face. The compass always decides; this is only a hint.
{
  const notes = [...plan.notes];
  if (plan.facing) {
    const bearing =
      "heading" in plan.facing ? plan.facing.heading : bearingDegrees(simulated ?? here, plan.facing.target);
    notes.unshift(`Face ${describeHeading(bearing)}${plan.place?.label ? ` from ${plan.place.label}` : ""}.`);
  }
  if (notes.length) note(notes.join(" "));
}

void loadEvents();
updateStatus();

// Handle for automated checks.
(window as any).lens = {
  scene,
  active,
  book,
  plan,
  showFeature: (key: string) => {
    const feature = scene.featureFor(key);
    if (feature) void showFeature(feature);
  },
};
