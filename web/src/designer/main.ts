import "@esri/calcite-components/components/calcite-button";
import "@esri/calcite-components/components/calcite-chip";
import "@esri/calcite-components/components/calcite-progress";

import * as THREE from "three";
import {
  CARD_TYPES,
  DEFAULT_BUDGET,
  INDICATORS,
  INDICATOR_TARGET,
  MARKER_SIZE,
  SITE_MARKER_ID,
  cardTypeForMarker,
  formatCost,
  fullDeck,
  type CardType,
} from "./deck";
import { buildModel, buildSite } from "./models";
import { tabletopPoses, type CameraModel } from "./pose";
import { evaluate, type Evaluation, type Placement } from "./rules";
import { VirtualTable } from "./table";
import { MarkerTracker } from "./tracker";

/** Longest side of the picture that markers are searched in. */
const PROCESS_SIZE = 960;
/** A card that drops out of view for less than this is assumed to still be there. */
const LOST_AFTER_MS = 500;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const stage = $("stage");
const video = $<HTMLVideoElement>("camera");
const glCanvas = $<HTMLCanvasElement>("gl");

const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, alpha: true, antialias: true });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera();
scene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 2.4));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(0.3, 1, 0.5);
scene.add(sun);

const frame = document.createElement("canvas");
const frameContext = frame.getContext("2d", { willReadFrequently: true })!;
const tracker = new MarkerTracker(new Set(fullDeck().map((card) => card.markerId)));

let source: "demo" | "camera" | null = null;
let table: VirtualTable | null = null;
let cameraModel: CameraModel = { focal: 1, width: 1, height: 1 };

interface TrackedCard {
  markerId: number;
  type: CardType | null;
  object: THREE.Object3D;
  lastSeen: number;
}
const tracked = new Map<number, TrackedCard>();

// ----------------------------------------------------------------- sources

/** Size every layer to the picture being analysed so the overlay lines up exactly. */
function configure(width: number, height: number): void {
  const fit = PROCESS_SIZE / Math.max(width, height);
  const w = Math.round(width * fit);
  const h = Math.round(height * fit);
  frame.width = w;
  frame.height = h;
  // Phone cameras see roughly 58° along their long side.
  cameraModel = { focal: 0.9 * Math.max(w, h), width: w, height: h };
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(h / 2 / cameraModel.focal));
  camera.aspect = w / h;
  camera.near = 0.02;
  camera.far = 20;
  camera.updateProjectionMatrix();
  renderer.setSize(w * 2, h * 2, false);
}

function stopSource(): void {
  (video.srcObject as MediaStream | null)?.getTracks().forEach((track) => track.stop());
  video.srcObject = null;
  video.hidden = true;
  table?.dispose();
  table = null;
  for (const card of tracked.values()) scene.remove(card.object);
  tracked.clear();
}

function startDemo(): void {
  stopSource();
  const portrait = stage.clientHeight > stage.clientWidth;
  configure(portrait ? 9 : 16, portrait ? 16 : 9);
  table = new VirtualTable(frame.width, frame.height, camera.fov);
  stage.insertBefore(table.canvas, glCanvas);
  source = "demo";
  glCanvas.classList.add("draggable");
  $("status-source").textContent = "Demo table";
  ($("switch") as any).iconStart = "camera";
  $("switch").textContent = "Use camera";
  $("hud-hint").textContent = "Drag cards around the table to see how neighbours change the score.";
}

async function startCamera(): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
  stopSource();
  video.srcObject = stream;
  video.hidden = false;
  await video.play();
  configure(video.videoWidth, video.videoHeight);
  source = "camera";
  glCanvas.classList.remove("draggable");
  $("status-source").textContent = "Camera";
  ($("switch") as any).iconStart = "apps";
  $("switch").textContent = "Demo table";
  $("hud-hint").textContent = "Lay printed cards flat and keep them fully in view. Start with the Park site card.";
}

// ---------------------------------------------------------------- tracking

function objectFor(markerId: number): TrackedCard | null {
  let card = tracked.get(markerId);
  if (card) return card;
  const type = cardTypeForMarker(markerId);
  if (!type && markerId !== SITE_MARKER_ID) return null; // Not one of our cards.
  const object = type ? buildModel(type.id, type.color) : buildSite();
  object.visible = false;
  scene.add(object);
  card = { markerId, type, object, lastSeen: 0 };
  tracked.set(markerId, card);
  return card;
}

const position = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const unused = new THREE.Vector3();

function track(now: number): void {
  if (source === "demo" && table) {
    table.render();
    frameContext.drawImage(table.canvas, 0, 0, frame.width, frame.height);
  } else if (source === "camera" && video.readyState >= 2) {
    frameContext.drawImage(video, 0, 0, frame.width, frame.height);
  } else {
    return;
  }

  const image = frameContext.getImageData(0, 0, frame.width, frame.height);
  const markers = tracker.detect(image);
  // All cards share the table, so their poses are solved together.
  const poses = markers.length ? tabletopPoses(markers.map((m) => m.corners), MARKER_SIZE, cameraModel) : null;
  markers.forEach((marker, index) => {
    const card = objectFor(marker.id);
    if (!card || !poses) return;
    poses[index].decompose(position, rotation, unused);
    if (card.object.visible) {
      // Ease toward each new reading so models don't shimmer with camera noise.
      card.object.position.lerp(position, 0.5);
      card.object.quaternion.slerp(rotation, 0.5);
    } else {
      card.object.position.copy(position);
      card.object.quaternion.copy(rotation);
    }
    card.object.visible = true;
    card.lastSeen = now;
  });
  for (const card of tracked.values()) {
    if (now - card.lastSeen > LOST_AFTER_MS) card.object.visible = false;
  }
}

/** Cards in view, positioned relative to the site card when it is visible. */
function placements(): { cards: Placement[]; anchored: boolean } {
  const site = tracked.get(SITE_MARKER_ID);
  const anchored = !!site?.object.visible;
  const toSite = new THREE.Matrix4();
  if (anchored) {
    site!.object.updateMatrix();
    toSite.copy(site!.object.matrix).invert();
  }
  const cards: Placement[] = [];
  for (const card of tracked.values()) {
    if (!card.type || !card.object.visible) continue;
    const p = card.object.position.clone().applyMatrix4(toSite);
    cards.push({ markerId: card.markerId, type: card.type.id, x: p.x, z: p.z });
  }
  return { cards: cards.sort((a, b) => a.markerId - b.markerId), anchored };
}

// --------------------------------------------------------------------- HUD

const indicatorMeters = new Map<string, { meter: any; value: HTMLElement }>();
for (const indicator of INDICATORS) {
  const label = document.createElement("span");
  label.textContent = indicator.label;
  const meter = document.createElement("calcite-progress") as any;
  meter.label = `${indicator.label} toward its target`;
  meter.type = "determinate";
  meter.value = 0;
  const value = document.createElement("span");
  value.className = "value";
  $("indicators").append(label, meter, value);
  indicatorMeters.set(indicator.id, { meter, value });
}

let current: { evaluation: Evaluation; cards: Placement[]; anchored: boolean } | null = null;
let shownKey = "";

function describeEffects(effects: Record<string, number | undefined>): string {
  return INDICATORS.filter((i) => effects[i.id])
    .map((i) => `${i.label} ${effects[i.id]! > 0 ? "+" : "−"}${Math.abs(effects[i.id]!)}`)
    .join(", ");
}

function updateHud(): void {
  const { cards, anchored } = placements();
  const evaluation = evaluate(cards, DEFAULT_BUDGET);
  current = { evaluation, cards, anchored };

  // Only touch the page when the outcome changes, not on every camera frame.
  const key = JSON.stringify([evaluation.spent, evaluation.indicators, evaluation.notes.map((n) => n.reason), cards.length]);
  if (key === shownKey) return;
  shownKey = key;

  $("score").textContent = String(evaluation.score);
  $("spent").textContent = formatCost(evaluation.spent);
  $("budget-of").textContent = evaluation.overBudget
    ? `spent — ${formatCost(evaluation.spent - evaluation.budget)} over the ${formatCost(evaluation.budget)} budget`
    : `of ${formatCost(evaluation.budget)}`;
  $("spent").parentElement!.classList.toggle("over", evaluation.overBudget);
  ($("budget-meter") as any).value = Math.min((evaluation.spent / evaluation.budget) * 100, 100);
  $("status-cards").textContent = `${cards.length} card${cards.length === 1 ? "" : "s"}`;

  for (const indicator of INDICATORS) {
    const { meter, value } = indicatorMeters.get(indicator.id)!;
    meter.value = Math.min((evaluation.indicators[indicator.id] / INDICATOR_TARGET) * 100, 100);
    value.textContent = `${evaluation.indicators[indicator.id]} / ${INDICATOR_TARGET}`;
  }

  $("notes").replaceChildren(
    ...evaluation.notes.map((note) => {
      const item = document.createElement("li");
      item.className = note.negative ? "negative" : "";
      item.textContent = `${note.reason} (${describeEffects(note.effects)})`;
      return item;
    }),
  );
}

// -------------------------------------------------------------------- save

function saveDesign(): void {
  if (!current) return;
  const design = {
    savedAt: new Date().toISOString(),
    budget: current.evaluation.budget,
    // Positions are metres from the site card when it was in view, otherwise from the camera.
    frame: current.anchored ? "site" : "camera",
    cards: current.cards.map((card) => ({
      ...card,
      title: CARD_TYPES.find((t) => t.id === card.type)?.title,
      x: Number(card.x.toFixed(4)),
      z: Number(card.z.toFixed(4)),
    })),
    evaluation: current.evaluation,
  };

  // MOCK: a real workshop would submit this to the community's Hub, e.g. as a
  // feature in a "Park proposals" layer (applyEdits) or a Hub Discussions post.
  const saved = JSON.parse(localStorage.getItem("designer.designs") ?? "[]");
  saved.push(design);
  localStorage.setItem("designer.designs", JSON.stringify(saved.slice(-20)));

  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(design, null, 2)], { type: "application/json" }));
  link.download = `park-design-${design.savedAt.slice(0, 16).replace(/[:T]/g, "-")}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
  $("hud-hint").textContent = `Design saved (${design.cards.length} cards, score ${design.evaluation.score}).`;
}

// ------------------------------------------------------------------ wiring

function setDetails(open: boolean): void {
  $("details").hidden = !open;
  ($("toggle-details") as any).iconStart = open ? "chevron-down" : "chevron-up";
  ($("toggle-details") as any).label = open ? "Hide details" : "Show details";
}

async function useCamera(): Promise<void> {
  try {
    await startCamera();
    $("welcome").hidden = true;
  } catch (error) {
    console.warn("Could not start the camera", error);
    if (!source) startDemo();
    $("welcome-note").textContent = "The camera could not be started, so the demo table is shown instead.";
    $("welcome").hidden = false;
  }
}

$("use-demo").addEventListener("click", () => {
  if (source !== "demo") startDemo();
  $("welcome").hidden = true;
  // On a phone the open panel would cover the table, so it starts collapsed there.
  setDetails(window.matchMedia("(min-width: 900px)").matches);
});
$("use-camera").addEventListener("click", () => void useCamera());
$("switch").addEventListener("click", () => (source === "demo" ? void useCamera() : startDemo()));
$("save").addEventListener("click", saveDesign);
$("toggle-details").addEventListener("click", () => setDetails($("details").hidden === true));

/** Pointer position within the picture, allowing for the cropping of `object-fit: cover`. */
function pictureNdc(event: PointerEvent): THREE.Vector2 {
  const rect = glCanvas.getBoundingClientRect();
  const fit = Math.max(rect.width / frame.width, rect.height / frame.height);
  const x = (event.clientX - rect.left - (rect.width - frame.width * fit) / 2) / (frame.width * fit);
  const y = (event.clientY - rect.top - (rect.height - frame.height * fit) / 2) / (frame.height * fit);
  return new THREE.Vector2(x * 2 - 1, -(y * 2 - 1));
}

glCanvas.addEventListener("pointerdown", (event) => {
  if (table?.pointerDown(pictureNdc(event))) glCanvas.setPointerCapture(event.pointerId);
});
glCanvas.addEventListener("pointermove", (event) => table?.pointerMove(pictureNdc(event)));
glCanvas.addEventListener("pointerup", () => table?.pointerUp());
glCanvas.addEventListener("pointercancel", () => table?.pointerUp());

// The demo runs behind the welcome card so the page is alive from the start.
startDemo();
renderer.setAnimationLoop((now) => {
  track(now);
  updateHud();
  renderer.render(scene, camera);
});

// Handle for automated checks.
(window as any).designer = {
  state: () => current,
  table: () => table,
  tracked: () =>
    [...tracked.values()]
      .filter((card) => card.object.visible)
      .map((card) => ({ markerId: card.markerId, position: card.object.position.toArray() })),
};
