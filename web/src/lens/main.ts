import "@esri/calcite-components/components/calcite-button";
import "@esri/calcite-components/components/calcite-chip";
import "@esri/calcite-components/components/calcite-chip-group";
import "@esri/calcite-components/components/calcite-input-text";
import "@esri/calcite-components/components/calcite-label";
import "@esri/calcite-components/components/calcite-list";
import "@esri/calcite-components/components/calcite-list-item";
import "@esri/calcite-components/components/calcite-notice";
import "@esri/calcite-components/components/calcite-panel";
import "@esri/calcite-components/components/calcite-sheet";
import "@esri/calcite-components/components/calcite-slider";
import "@esri/calcite-components/components/calcite-switch";

import { distanceMeters, formatDistance, type LatLon } from "../shared/geo";
import {
  DEFAULT_CATALOG,
  isOpenDataSite,
  normalizeCatalogUrl,
  searchHubLayers,
  searchHubSites,
  type HubLayer,
} from "./hub";
import { LensLayer, type LayerSeed, type LensFeature } from "./layers";
import { LensScene, type LensMode } from "./scene";
import { OrientationSensor, watchLocation, type LocationFix } from "./sensors";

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

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);

// ------------------------------------------------------------------ state

const simulated: LatLon | null =
  params.has("lat") && params.has("lon") ? { lat: Number(params.get("lat")), lon: Number(params.get("lon")) } : null;

let here: LatLon = simulated ?? PREVIEW_LOCATION;
let hasRealFix = false;
let lastFix: LocationFix | null = null;
let queryCenter: LatLon = here;
let layerCounter = 0;

const active = new Map<string, LensLayer>();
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
      ? `${where} (simulated)`
      : "U.S. Capitol (preview)";
  $("stop").hidden = scene.mode !== "window";
}

scene.onModeChange = updateStatus;

// ----------------------------------------------------------------- layers

async function loadLayer(layer: LensLayer): Promise<number> {
  const features = await layer.queryAround(here);
  // The layer may have been switched off while the request was in flight.
  if (!active.has(layer.id)) return 0;
  scene.setFeatures(layer.id, features);
  updateStatus();
  return features.length;
}

async function activate(seed: LayerSeed, item: HTMLElement): Promise<void> {
  const baseDescription = seed.source;
  item.setAttribute("description", `${baseDescription} · loading…`);
  const layer = new LensLayer(seed, layerCounter++);
  active.set(seed.id, layer);
  try {
    await layer.load();
    const count = await loadLayer(layer);
    if (!active.has(seed.id)) return;
    item.setAttribute("description", `${baseDescription} · ${count} within ${formatDistance(layer.radius)}`);
    mapApi?.add(layer);
  } catch (error) {
    console.warn(`Could not load ${seed.title}`, error);
    active.delete(seed.id);
    item.setAttribute("description", `${baseDescription} · could not be loaded`);
    (item.querySelector("calcite-switch") as any).checked = false;
  }
}

function deactivate(seed: LayerSeed, item: HTMLElement): void {
  const layer = active.get(seed.id);
  if (layer) mapApi?.remove(layer);
  active.delete(seed.id);
  scene.removeLayer(seed.id);
  item.setAttribute("description", seed.source);
  updateStatus();
}

function renderLayerItem(list: HTMLElement, seed: LayerSeed, detail?: string): HTMLElement {
  const item = document.createElement("calcite-list-item");
  item.setAttribute("label", seed.title);
  item.setAttribute("description", detail ? `${seed.source} · ${detail}` : seed.source);
  const toggle = document.createElement("calcite-switch");
  toggle.setAttribute("slot", "actions-end");
  toggle.setAttribute("label", `Show ${seed.title}`);
  (toggle as any).checked = active.has(seed.id);
  toggle.addEventListener("calciteSwitchChange", () => {
    if ((toggle as any).checked) void activate(seed, item);
    else deactivate(seed, item);
  });
  item.append(toggle);
  list.append(item);
  return item;
}

function renderStarterLayers(): void {
  const list = $("starter-list");
  list.replaceChildren();
  if (distanceMeters(here, PREVIEW_LOCATION) > STARTER_RANGE) return;
  for (const seed of STARTER_LAYERS) renderLayerItem(list, seed);
}

async function reloadActiveLayers(): Promise<void> {
  queryCenter = here;
  await Promise.all([...active.values()].map((layer) => loadLayer(layer).catch((e) => console.warn(e))));
}

// -------------------------------------------------------------- hub search

let hubRequest: AbortController | null = null;
let hubSearched = false;
/** Which catalog layer searches run against: all of ArcGIS Hub or one site. */
let catalog = normalizeCatalogUrl(params.get("catalog") ?? "");
/** Until someone picks a catalog, the lens may choose the local open-data site for them. */
let catalogChosen = params.has("catalog");

function hubSeed(layer: HubLayer): LayerSeed {
  return { id: `hub-${layer.id}`, title: layer.title, source: layer.source, url: layer.url };
}

function addCatalogChip(title: string, url: string): void {
  const chip = document.createElement("calcite-chip") as any;
  chip.value = url;
  chip.label = title;
  chip.textContent = title;
  chip.selected = url === catalog;
  $("catalogs").append(chip);
}

/** Offer the Hub sites that cover this place, so a search can stay within one community. */
async function loadCatalogs(): Promise<void> {
  let sites: Awaited<ReturnType<typeof searchHubSites>> = [];
  try {
    sites = await searchHubSites(here);
  } catch (error) {
    console.warn("Could not list nearby Hub sites", error);
  }
  // A local open-data portal gives far better results than every layer on Hub.
  if (!catalogChosen) catalog = sites.find(isOpenDataSite)?.url ?? DEFAULT_CATALOG;

  $("catalogs").replaceChildren();
  addCatalogChip("All of ArcGIS Hub", DEFAULT_CATALOG);
  if (catalog !== DEFAULT_CATALOG && !sites.some((site) => site.url === catalog)) {
    addCatalogChip(new URL(catalog).host, catalog);
  }
  for (const site of sites) addCatalogChip(site.title, site.url);
}

async function searchHub(): Promise<void> {
  hubRequest?.abort();
  const request = (hubRequest = new AbortController());
  if (!hubSearched) {
    hubSearched = true;
    await loadCatalogs();
    if (request.signal.aborted) return;
  }
  const list = $("hub-list");
  const notice = $("hub-notice") as any;
  const message = $("hub-message");
  const host = new URL(catalog).host;

  notice.kind = "brand";
  notice.open = true;
  message.textContent = `Searching ${host}…`;
  list.setAttribute("aria-busy", "true");
  try {
    const layers = await searchHubLayers({
      center: here,
      query: ($("layer-query") as any).value ?? "",
      catalog,
      signal: request.signal,
    });
    list.replaceChildren();
    for (const layer of layers) {
      const updated = layer.modified ? `updated ${new Date(layer.modified).toLocaleDateString()}` : undefined;
      renderLayerItem(list, hubSeed(layer), updated);
    }
    notice.open = layers.length === 0;
    message.textContent = "No local layers found here. Try another topic or another catalog.";
  } catch (error) {
    if ((error as Error).name === "AbortError") return;
    list.replaceChildren();
    notice.kind = "danger";
    message.textContent = `Could not search ${host}. Check your connection or try another catalog.`;
  } finally {
    list.removeAttribute("aria-busy");
  }
}

let searchTimer = 0;
function scheduleSearch(): void {
  clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => void searchHub(), 400);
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

function onFix(fix: LocationFix): void {
  lastFix = fix;
  here = fix;
  if (!hasRealFix) {
    // First real fix: everything so far was placed around the preview location.
    hasRealFix = true;
    scene.setOrigin(fix);
    renderStarterLayers();
    if (hubSearched) {
      // Somewhere new: look again for the communities and layers that cover it.
      hubSearched = false;
      void searchHub();
    }
    void reloadActiveLayers();
  } else {
    scene.setViewer(fix);
    const smallestRadius = Math.min(250, ...[...active.values()].map((layer) => layer.radius));
    if (distanceMeters(fix, queryCenter) > smallestRadius * 0.5) void reloadActiveLayers();
  }
  mapApi?.moveTo(fix);
  updateStatus();
}

/** A dismissible message above the view, for things the person should know but needn't act on. */
function note(text: string): void {
  $("message-text").textContent = text;
  ($("message") as any).open = true;
}

async function start(): Promise<void> {
  $("welcome").hidden = true;
  // Motion access must be requested inside the tap that started this.
  await orientation.start();
  if (!simulated) watchLocation(onFix, note);

  try {
    if (await LensScene.xrSupported()) {
      await scene.startXR($("overlay"), (feature) => feature && void showFeature(feature));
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
  if (!layer) return;
  const panel = $("feature-panel");
  const list = $("feature-list");
  panel.setAttribute("heading", feature.label);
  panel.setAttribute("description", `${layer.title} · ${layer.source} · ${formatDistance(distanceMeters(feature.position, here))} away`);
  list.replaceChildren();
  list.setAttribute("aria-busy", "true");
  ($("feature-sheet") as any).open = true;
  try {
    for (const { name, value } of await layer.attributesFor(feature.objectId)) {
      const item = document.createElement("calcite-list-item");
      item.setAttribute("label", value);
      item.setAttribute("description", name);
      list.append(item);
    }
  } catch (error) {
    console.warn("Could not load attributes", error);
  } finally {
    list.removeAttribute("aria-busy");
  }
}

// ------------------------------------------------------------------ wiring

function bindSheet(sheetId: string, panelId: string, openerId?: string, onOpen?: () => void): void {
  const sheet = $(sheetId) as any;
  $(panelId).addEventListener("calcitePanelClose", () => {
    sheet.open = false;
    ($(panelId) as any).closed = false;
  });
  if (openerId) {
    $(openerId).addEventListener("click", () => {
      sheet.open = true;
      onOpen?.();
    });
  }
}

bindSheet("layers-sheet", "layers-panel", "open-layers", () => !hubSearched && void searchHub());
bindSheet("map-sheet", "map-panel", "open-map", () => void ensureMap());
bindSheet("align-sheet", "align-panel", "open-align");
bindSheet("feature-sheet", "feature-panel");

$("start").addEventListener("click", () => void start());
$("explore").addEventListener("click", () => ($("welcome").hidden = true));
$("stop").addEventListener("click", () => scene.stopWindow());
$("layer-query").addEventListener("calciteInputTextInput", scheduleSearch);
$("catalogs").addEventListener("calciteChipGroupSelect", (event) => {
  const selected = (event.target as any).selectedItems?.[0];
  if (!selected) return;
  catalog = selected.value;
  catalogChosen = true;
  void searchHub();
});
$("trim").addEventListener("calciteSliderInput", (event) => {
  scene.headingTrim = Number((event.target as any).value);
});
$("realign").addEventListener("click", () => {
  if (lastFix) scene.setOrigin(lastFix);
  else scene.align();
  void reloadActiveLayers();
});

// A tap selects a feature; a drag looks around.
let pressed: { x: number; y: number } | null = null;
const canvas = $<HTMLCanvasElement>("gl");
canvas.addEventListener("pointerdown", (e) => (pressed = { x: e.clientX, y: e.clientY }));
canvas.addEventListener("pointerup", (e) => {
  if (!pressed || Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > 6) return;
  const feature = scene.pick(e.clientX, e.clientY);
  if (feature) void showFeature(feature);
});

// In AR, taps on the interface must not also count as taps on the world.
$("overlay").addEventListener("beforexrselect", (event) => {
  if (event.target !== $("overlay")) event.preventDefault();
});

renderStarterLayers();
updateStatus();

// Open with street trees showing, so the first screen is never empty.
const firstSwitch = $("starter-list").querySelector("calcite-switch") as any;
if (firstSwitch) {
  firstSwitch.checked = true;
  void activate(STARTER_LAYERS[0], firstSwitch.closest("calcite-list-item"));
}

// Handle for automated checks.
(window as any).lens = { scene, active };
