/**
 * The 3D side of the lens: markers, outlines and labels for geographic
 * features, viewed through WebXR, a camera "magic window", or a preview.
 *
 * Features live under `geoRoot`, whose local frame is +X east, +Y up,
 * -Z north, in metres from a geographic origin. Aligning the lens to the real
 * world means positioning and rotating that one node.
 */
import * as THREE from "three";
import { toEastNorth, type LatLon } from "../shared/geo";
import { solvePlacement, spread, withMatch, MIN_SPREAD, type Match } from "./calibration";
import type { LensFeature } from "./layers";
import type { OrientationSensor } from "./sensors";
import { extentOf, insideRings, nearestOnPaths, type Point2 } from "./shapes";
import { AngleAverage, blend, orientationBlend } from "./smoothing";
import { LABEL_ROW, chooseLabels, distanceText, labelScale, markerOpacity, markerScale, type LabelCandidate } from "./view";

export type LensMode = "preview" | "window" | "xr";

const EYE_HEIGHT = 1.6;
const MAX_LABELS = 12;
/** Only this many of the nearest features are considered for a label. */
const LABEL_POOL = 80;
const LABEL_RANGE = 400;
const LABEL_PASS_MS = 200;
/** Label height as a fraction of what fills the view at one metre: a constant size on screen. */
const LABEL_HEIGHT = 0.036;
const OPACITY_STEPS = 5;
const WALL_HEIGHT = 3;
const RIBBON_WIDTH = 0.8;
/** Areas wider than this aren't filled in: the tint would cover everything in view. */
const FILL_LIMIT = 300;
const RANGE_RINGS = [10, 25, 50, 100];

function mergedGeometry(...parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = new THREE.BufferGeometry();
  const position = new Float32Array(parts.flatMap((part) => [...part.toNonIndexed().attributes.position.array]));
  merged.setAttribute("position", new THREE.BufferAttribute(position, 3));
  merged.computeVertexNormals();
  return merged;
}

// A map pin: a ball on a tapering stem, with its tip at the origin.
const pinGeometry = mergedGeometry(
  new THREE.ConeGeometry(0.18, 1.4, 12).rotateX(Math.PI).translate(0, 0.7, 0),
  new THREE.SphereGeometry(0.34, 16, 12).translate(0, 1.6, 0),
);

// Events stand out from data: a diamond on a stem.
const eventGeometry = mergedGeometry(
  new THREE.CylinderGeometry(0.06, 0.06, 1.2, 8).translate(0, 0.6, 0),
  new THREE.OctahedronGeometry(0.5).translate(0, 1.7, 0),
);

// Lines and areas are named at a point along them, marked by a slim post.
const postGeometry = mergedGeometry(
  new THREE.CylinderGeometry(0.05, 0.05, 1.5, 8).translate(0, 0.75, 0),
  new THREE.SphereGeometry(0.16, 12, 8).translate(0, 1.6, 0),
);

const LABEL_FONT = "600 44px system-ui, sans-serif";
const DETAIL_FONT = "400 40px system-ui, sans-serif";
const measure = document.createElement("canvas").getContext("2d")!;

function shorten(text: string): string {
  return text.length > 26 ? `${text.slice(0, 25)}…` : text;
}

function labelWidth(name: string, detail: string): number {
  measure.font = LABEL_FONT;
  let width = measure.measureText(shorten(name)).width + 56;
  if (detail) {
    measure.font = DETAIL_FONT;
    width += measure.measureText(detail).width + 22;
  }
  return Math.ceil(width);
}

/** A name plate: the feature's name, and optionally how far away it is. */
function labelTexture(name: string, detail: string, color: string): { texture: THREE.CanvasTexture; aspect: number } {
  const width = labelWidth(name, detail);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = 80;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "rgba(20, 24, 28, 0.86)";
  ctx.beginPath();
  ctx.roundRect(0, 0, width, 80, 18);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 12, 80);
  ctx.textBaseline = "middle";
  ctx.font = LABEL_FONT;
  ctx.fillStyle = "#ffffff";
  const shown = shorten(name);
  ctx.fillText(shown, 30, 42);
  if (detail) {
    const x = 30 + ctx.measureText(shown).width + 22;
    ctx.font = DETAIL_FONT;
    ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
    ctx.fillText(detail, x, 42);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, aspect: width / 80 };
}

/** `fixedSize` labels stay the same size on screen however far away they are. */
function makeLabel(name: string, detail: string, color: string, fixedSize: boolean): THREE.Sprite {
  const { texture, aspect } = labelTexture(name, detail, color);
  const material = new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true, sizeAttenuation: !fixedSize });
  const sprite = new THREE.Sprite(material);
  sprite.center.set(0.5, 0);
  sprite.renderOrder = 10;
  sprite.userData.aspect = aspect;
  sprite.scale.set(aspect, 1, 1);
  return sprite;
}

// Fades a boundary wall out toward its top.
const wallFade = (() => {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createLinearGradient(0, 64, 0, 0);
  gradient.addColorStop(0, "#ffffff");
  gradient.addColorStop(1, "#000000");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 4, 64);
  return new THREE.CanvasTexture(canvas);
})();

interface Marker {
  feature: LensFeature;
  pin: THREE.Mesh;
  label: THREE.Sprite | null;
  /** The distance written on the label. */
  labelDetail: string;
  labelWanted: boolean;
  /** Rows the label is raised to clear its neighbours. */
  labelLift: number;
  /** Lines and outlines in the local frame, for finding the nearest point and what the viewer is inside. */
  paths: Point2[][];
  /** Where the pin is heading. Lines and areas are marked at their nearest point. */
  anchor: THREE.Vector3;
  distance: number;
  /** The viewer is standing in this area. */
  inside: boolean;
  opacityStep: number;
}

/** What a tap on the view landed on. */
export interface Tap {
  feature: LensFeature | null;
  /** The spot on the ground under the tap, if the tap was on the ground at all. */
  ground: THREE.Vector3 | null;
}

/** How far away a tap on the ground can be and still be taken seriously. */
const GROUND_TAP_RANGE = 300;

export class LensScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.1, 5000);
  mode: LensMode = "preview";
  /** Manual correction on top of the compass alignment, in degrees. */
  headingTrim = 0;
  onModeChange: (mode: LensMode) => void = () => {};
  /** Called when the viewer walks into or out of an area. */
  onInsideChange: (features: LensFeature[]) => void = () => {};

  private readonly scene = new THREE.Scene();
  private readonly geoRoot = new THREE.Group();
  private readonly layerGroups = new Map<string, THREE.Group>();
  private readonly markers = new Map<string, Marker>();
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly ground: THREE.Object3D;
  private readonly rings = new THREE.Group();

  private origin: LatLon;
  private viewer: LatLon;
  private baseRotation = 0;
  private previewYaw = 0;
  private previewPitch = -0.08;
  private lastFrame = 0;
  private lastLabelPass = 0;
  private alignPending = false;
  /** The camera jumps, rather than glides, to its first position in a mode. */
  private settled = false;
  /** Where the viewer was when nearest points were last worked out. */
  private anchoredFrom: THREE.Vector3 | null = null;
  private insideKeys = "";
  /** The compass is noisy, so north in AR is a running average of many readings. */
  private readonly north = new AngleAverage(6);

  /** Where motion tracking puts the geographic origin, before any matching by hand. */
  private readonly basePosition = new THREE.Vector3();
  /** Height of the real ground in AR, found by the phone rather than assumed. */
  private floorY = 0;
  private floorSeenAt = 0;
  private hitSource: XRHitTestSource | null = null;
  /** Holds the origin to the real world as the phone refines its map of the surroundings. */
  private originAnchor: XRAnchor | null = null;
  private anchorPending = false;
  /** Markers matched by hand to their real positions, and the correction that follows from them. */
  private matches: Match[] = [];
  private matchYaw = 0;
  private readonly matchShift = new THREE.Vector3();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly video: HTMLVideoElement,
    private readonly orientation: OrientationSensor,
    origin: LatLon,
  ) {
    this.origin = origin;
    this.viewer = origin;
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.xr.enabled = true;

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x556070, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(30, 80, 20);
    this.scene.add(sun, this.geoRoot);

    // A compass rose on the ground so the preview has a sense of direction and scale.
    const grid = new THREE.PolarGridHelper(200, 8, 8, 72, 0x6f8296, 0x9aa9b8);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.55;
    const north = makeLabel("N", "", "#e03131", false);
    north.position.set(0, 0.2, -40);
    north.scale.multiplyScalar(2.1);
    this.ground = new THREE.Group().add(grid, north);
    this.geoRoot.add(this.ground, this.rings);
    this.buildRings();

    this.camera.position.set(0, EYE_HEIGHT, 0);
    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.bindPreviewDrag();
    this.renderer.setAnimationLoop((time) => this.frame(time));
  }

  /** Move the geographic origin (and everything placed from it) to a new fix. */
  setOrigin(origin: LatLon): void {
    this.origin = origin;
    this.viewer = origin;
    this.settled = false;
    for (const marker of this.markers.values()) this.placeMarker(marker);
    for (const [layerId, group] of this.layerGroups) {
      const features = [...this.markers.values()].filter((m) => m.feature.layerId === layerId).map((m) => m.feature);
      this.buildOutlines(group, features);
    }
    this.anchoredFrom = null;
    this.align();
  }

  /** Update where the viewer is; in non-XR modes the camera glides there. */
  setViewer(viewer: LatLon): void {
    this.viewer = viewer;
  }

  /** Every feature drawn, nearest first. */
  get features(): LensFeature[] {
    return [...this.markers.values()].sort((a, b) => a.distance - b.distance).map((marker) => marker.feature);
  }

  featureFor(key: string): LensFeature | null {
    return this.markers.get(key)?.feature ?? null;
  }

  /** Replace everything drawn for one layer. */
  setFeatures(layerId: string, features: LensFeature[]): void {
    this.removeLayer(layerId);
    const group = new THREE.Group();
    this.layerGroups.set(layerId, group);
    this.geoRoot.add(group);

    for (const feature of features) {
      const geometry = feature.shape === "event" ? eventGeometry : feature.kind === "point" ? pinGeometry : postGeometry;
      const pin = new THREE.Mesh(geometry, this.materialFor(feature.color, OPACITY_STEPS));
      pin.userData.key = feature.key;
      const marker: Marker = {
        feature,
        pin,
        label: null,
        labelDetail: "",
        labelWanted: false,
        labelLift: 0,
        paths: [],
        anchor: new THREE.Vector3(),
        distance: 0,
        inside: false,
        opacityStep: OPACITY_STEPS,
      };
      this.markers.set(feature.key, marker);
      this.placeMarker(marker);
      group.add(pin);
    }
    this.buildOutlines(group, features);
    this.anchoredFrom = null;
    this.lastLabelPass = 0;
  }

  removeLayer(layerId: string): void {
    const group = this.layerGroups.get(layerId);
    if (!group) return;
    for (const [key, marker] of this.markers) {
      if (marker.feature.layerId !== layerId) continue;
      this.disposeLabel(marker);
      this.markers.delete(key);
    }
    this.clearOutlines(group);
    this.geoRoot.remove(group);
    this.layerGroups.delete(layerId);
    this.anchoredFrom = null;
    this.lastLabelPass = 0;
  }

  get featureCount(): number {
    return this.markers.size;
  }

  /** Names of the labels on screen right now, for automated checks. */
  get labels(): string[] {
    return [...this.markers.values()].filter((m) => m.label && m.labelWanted).map((m) => `${m.feature.label} ${m.labelDetail}`);
  }

  /** The areas the viewer is standing in. */
  get inside(): LensFeature[] {
    return [...this.markers.values()].filter((m) => m.inside).map((m) => m.feature);
  }

  /** The feature under a screen point (CSS pixels), if any. */
  pick(clientX: number, clientY: number): LensFeature | null {
    return this.tapAt(clientX, clientY).feature;
  }

  /** What is under a screen point (CSS pixels): a feature, and the ground behind it. */
  tapAt(clientX: number, clientY: number): Tap {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.activeCamera());
    return this.tapWith(raycaster);
  }

  private tapWith(raycaster: THREE.Raycaster): Tap {
    const ground = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.geoRoot.position.y), new THREE.Vector3());
    const near = ground && ground.distanceTo(raycaster.ray.origin) <= GROUND_TAP_RANGE;
    return { feature: this.pickWith(raycaster), ground: near ? ground : null };
  }

  /** Where a feature's marker is on screen (CSS pixels), for automated checks. */
  screenPosition(key: string): { x: number; y: number } | null {
    const marker = this.markers.get(key);
    if (!marker) return null;
    const point = marker.pin.position.clone().applyMatrix4(this.geoRoot.matrixWorld).project(this.activeCamera());
    if (point.z > 1) return null;
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + ((point.x + 1) / 2) * rect.width, y: rect.top + ((1 - point.y) / 2) * rect.height };
  }

  // ------------------------------------------------------------- matching

  /** How many markers have been matched to the real world by hand. */
  get matchCount(): number {
    return this.matches.length;
  }

  /** True when the matches are far enough apart to have corrected rotation too. */
  get rotationMatched(): boolean {
    return this.matches.length >= 2 && spread(this.matches) >= MIN_SPREAD;
  }

  /** In AR: whether the phone has found the real ground, and is holding the origin to the world. */
  get tracking(): { ground: boolean; anchored: boolean } {
    return { ground: this.floorSeenAt > 0 && this.lastFrame - this.floorSeenAt < 5000, anchored: this.originAnchor !== null };
  }

  /**
   * "This marker belongs there." Moves everything so the feature sits on the
   * given spot (from `tapAt`); a second match some way off corrects rotation.
   */
  match(key: string, ground: THREE.Vector3): boolean {
    const marker = this.markers.get(key);
    if (!marker) return false;
    this.matches = withMatch(this.matches, {
      key,
      local: [marker.pin.position.x, marker.pin.position.z],
      world: [ground.x, ground.z],
    });
    this.applyMatches();
    return true;
  }

  clearMatches(): void {
    this.matches = [];
    this.matchYaw = 0;
    this.matchShift.set(0, 0, 0);
  }

  private applyMatches(): void {
    const tracked = this.baseRotation + THREE.MathUtils.degToRad(this.headingTrim);
    const placement = solvePlacement(this.matches, tracked + this.matchYaw);
    if (!placement) return;
    this.matchYaw = placement.yaw - tracked;
    this.matchShift.set(placement.x - this.basePosition.x, 0, placement.z - this.basePosition.z);
  }

  private pickWith(raycaster: THREE.Raycaster): LensFeature | null {
    const targets: THREE.Object3D[] = [];
    for (const marker of this.markers.values()) {
      if (marker.pin.visible) targets.push(marker.pin);
      if (marker.label) targets.push(marker.label);
    }
    const hit = raycaster.intersectObjects(targets, false)[0];
    return hit ? (this.markers.get(hit.object.userData.key)?.feature ?? null) : null;
  }

  // ---------------------------------------------------------------- modes

  static async xrSupported(): Promise<boolean> {
    try {
      return (await navigator.xr?.isSessionSupported("immersive-ar")) ?? false;
    } catch {
      return false;
    }
  }

  /** Full world-tracked AR. `overlay` stays visible on top of the camera view. */
  async startXR(overlay: HTMLElement, onTap: (tap: Tap) => void): Promise<void> {
    const session = await navigator.xr!.requestSession("immersive-ar", {
      requiredFeatures: ["local-floor"],
      // Hit-testing finds the real ground; anchors hold things to it as tracking improves.
      optionalFeatures: ["dom-overlay", "hit-test", "anchors"],
      domOverlay: { root: overlay },
    });
    this.renderer.xr.setReferenceSpaceType("local-floor");
    await this.renderer.xr.setSession(session);
    this.setMode("xr");
    // The first frames have no pose yet, so alignment happens inside the render loop.
    this.alignPending = true;
    void this.watchGround(session);

    session.addEventListener("select", (event) => {
      const pose = event.frame.getPose(event.inputSource.targetRaySpace, this.renderer.xr.getReferenceSpace()!);
      if (!pose) return;
      const matrix = new THREE.Matrix4().fromArray(pose.transform.matrix);
      const raycaster = new THREE.Raycaster();
      raycaster.ray.origin.setFromMatrixPosition(matrix);
      raycaster.ray.direction.set(0, 0, -1).transformDirection(matrix);
      // Labels are sized relative to the camera, which the ray test needs to know.
      raycaster.camera = this.activeCamera();
      onTap(this.tapWith(raycaster));
    });
    session.addEventListener("end", () => {
      this.hitSource = null;
      this.originAnchor = null;
      this.anchorPending = false;
      this.floorY = 0;
      this.floorSeenAt = 0;
      this.basePosition.set(0, 0, 0);
      this.baseRotation = 0;
      this.setMode("preview");
    });
  }

  /** Keep looking at the ground a couple of steps ahead, to learn how high it really is. */
  private async watchGround(session: XRSession): Promise<void> {
    if (!session.requestHitTestSource || typeof XRRay === "undefined") return;
    try {
      const viewer = await session.requestReferenceSpace("viewer");
      const ahead = new XRRay({ x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: -0.75, z: -0.66, w: 0 });
      this.hitSource = (await session.requestHitTestSource({ space: viewer, offsetRay: ahead })) ?? null;
    } catch (error) {
      console.warn("Ground detection is not available", error);
    }
  }

  /** The parts of AR tracking that need the current frame: ground height and the origin's anchor. */
  private trackWorld(camera: THREE.Camera, dt: number): void {
    const frame = this.renderer.xr.getFrame() as XRFrame | null;
    const space = this.renderer.xr.getReferenceSpace();
    if (!frame || !space) return;

    if (this.hitSource) {
      const pose = frame.getHitTestResults(this.hitSource)[0]?.getPose(space);
      const drop = pose ? camera.matrixWorld.elements[13] - pose.transform.position.y : 0;
      // Only surfaces about where the ground should be under someone holding a phone: not tables or car roofs.
      if (pose && drop > 0.9 && drop < 2.3) {
        const first = this.floorSeenAt === 0;
        this.floorY += (pose.transform.position.y - this.floorY) * (first ? 1 : blend(dt, 1.5));
        this.floorSeenAt = this.lastFrame;
      }
    }

    if (this.anchorPending && frame.createAnchor) {
      this.anchorPending = false;
      const at = new XRRigidTransform({ x: this.basePosition.x, y: this.floorY, z: this.basePosition.z });
      frame.createAnchor(at, space)?.then(
        (anchor) => {
          this.originAnchor?.delete();
          this.originAnchor = anchor;
        },
        (error) => console.warn("Could not anchor to the world", error),
      );
    }
    if (this.originAnchor && frame.trackedAnchors?.has(this.originAnchor)) {
      const pose = frame.getPose(this.originAnchor.anchorSpace, space);
      if (pose) {
        // The phone has revised where this spot is; follow it gently.
        const follow = blend(dt, 0.4);
        this.basePosition.x += (pose.transform.position.x - this.basePosition.x) * follow;
        this.basePosition.z += (pose.transform.position.z - this.basePosition.z) * follow;
      }
    }
  }

  /** Camera feed behind the scene, steered by the compass. Works where WebXR doesn't. */
  async startWindow(): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
      audio: false,
    });
    this.video.srcObject = stream;
    await this.video.play();
    this.setMode("window");
  }

  stopWindow(): void {
    (this.video.srcObject as MediaStream | null)?.getTracks().forEach((track) => track.stop());
    this.video.srcObject = null;
    this.setMode("preview");
  }

  /**
   * Re-derive north. In XR the session's axes point wherever the phone faced at
   * launch, so the feature frame is rotated until its north matches the compass.
   */
  align(): void {
    this.north.reset();
    this.clearMatches();
    if (this.mode !== "xr") {
      this.basePosition.set(0, 0, 0);
      this.baseRotation = 0;
      return;
    }
    const camera = this.renderer.xr.getCamera();
    this.baseRotation = this.northSample(camera) ?? this.sessionYaw(camera);
    // The viewer is standing at the geographic origin right now.
    const position = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    this.basePosition.set(position.x, 0, position.z);
    this.originAnchor?.delete();
    this.originAnchor = null;
    this.anchorPending = true;
    this.viewer = this.origin;
  }

  private sessionYaw(camera: THREE.Camera): number {
    const forward = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
    return Math.atan2(-forward.x, -forward.z);
  }

  /**
   * One reading of how far the feature frame must turn for its north to be
   * true north. Null when the phone points too steeply up or down for the
   * compass heading to mean much.
   */
  private northSample(camera: THREE.Camera): number | null {
    if (!this.orientation.hasReading) return null;
    const forward = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
    if (Math.hypot(forward.x, forward.z) < 0.5 || !this.orientation.headingReliable) return null;
    return Math.atan2(-forward.x, -forward.z) + THREE.MathUtils.degToRad(this.orientation.heading);
  }

  private setMode(mode: LensMode): void {
    this.mode = mode;
    this.settled = false;
    this.clearMatches();
    this.video.hidden = mode !== "window";
    this.ground.visible = mode === "preview";
    this.rings.visible = mode !== "preview";
    this.canvas.classList.toggle("preview", mode === "preview");
    this.onModeChange(mode);
  }

  // ------------------------------------------------------------ internals

  private activeCamera(): THREE.Camera {
    return this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
  }

  /** Pins of one colour share materials, one per step of fading with distance. */
  private materialFor(color: string, step: number): THREE.MeshStandardMaterial {
    const key = `${color}|${step}`;
    let material = this.materials.get(key);
    if (!material) {
      // A little glow keeps pins legible against dark or similarly coloured surroundings.
      material = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.5,
        emissive: color,
        emissiveIntensity: 0.35,
        transparent: step < OPACITY_STEPS,
        opacity: step / OPACITY_STEPS,
      });
      this.materials.set(key, material);
    }
    return material;
  }

  private local(point: LatLon, height = 0): THREE.Vector3 {
    const { east, north } = toEastNorth(point, this.origin);
    return new THREE.Vector3(east, height, -north);
  }

  private local2(point: LatLon): Point2 {
    const { east, north } = toEastNorth(point, this.origin);
    return [east, -north];
  }

  private placeMarker(marker: Marker): void {
    marker.paths = marker.feature.paths.map((path) => path.map((point) => this.local2(point)));
    marker.anchor.copy(this.local(marker.feature.position));
    marker.pin.position.copy(marker.anchor);
  }

  /** Rings on the ground around the viewer, so distances can be judged against the real world. */
  private buildRings(): void {
    const material = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false });
    for (const radius of RANGE_RINGS) {
      const points = Array.from({ length: 97 }, (_, i) => {
        const angle = (i / 96) * Math.PI * 2;
        return new THREE.Vector3(Math.sin(angle) * radius, 0.03, Math.cos(angle) * radius);
      });
      this.rings.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material));
      for (const [x, z] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
        const label = makeLabel(`${radius} m`, "", "#868e96", true);
        const height = LABEL_HEIGHT * 0.6;
        label.scale.set((label.userData.aspect as number) * height, height, 1);
        label.material.opacity = 0.8;
        label.position.set(x * radius, 0.05, z * radius);
        this.rings.add(label);
      }
    }
    this.rings.visible = false;
  }

  private clearOutlines(group: THREE.Group): void {
    for (const child of [...group.children]) {
      if (!child.userData.outline) continue;
      (child as THREE.Mesh).geometry.dispose();
      ((child as THREE.Mesh).material as THREE.Material).dispose();
      group.remove(child);
    }
  }

  /**
   * Lines become ribbons on the ground. Areas get a low wall along their
   * boundary, which can be seen from eye level where a line on the ground
   * can't, and small areas are tinted in.
   */
  private buildOutlines(group: THREE.Group, features: LensFeature[]): void {
    this.clearOutlines(group);
    const byColor = new Map<string, { edges: number[]; ribbons: number[]; walls: number[]; wallUvs: number[]; fills: number[] }>();

    for (const feature of features) {
      if (feature.paths.length === 0) continue;
      let parts = byColor.get(feature.color);
      if (!parts) byColor.set(feature.color, (parts = { edges: [], ribbons: [], walls: [], wallUvs: [], fills: [] }));
      const paths = feature.paths.map((path) => path.map((point) => this.local2(point)));
      const fill = feature.kind === "polygon" && extentOf(paths) <= FILL_LIMIT;

      for (const path of paths) {
        for (let i = 1; i < path.length; i++) {
          const [ax, az] = path[i - 1];
          const [bx, bz] = path[i];
          parts.edges.push(ax, 0.05, az, bx, 0.05, bz);
          if (feature.kind === "polygon") {
            parts.walls.push(ax, 0, az, bx, 0, bz, bx, WALL_HEIGHT, bz, ax, 0, az, bx, WALL_HEIGHT, bz, ax, WALL_HEIGHT, az);
            parts.wallUvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
          } else {
            const length = Math.hypot(bx - ax, bz - az);
            if (length === 0) continue;
            const ox = (-(bz - az) / length) * (RIBBON_WIDTH / 2);
            const oz = ((bx - ax) / length) * (RIBBON_WIDTH / 2);
            const y = 0.06;
            parts.ribbons.push(ax - ox, y, az - oz, bx - ox, y, bz - oz, bx + ox, y, bz + oz, ax - ox, y, az - oz, bx + ox, y, bz + oz, ax + ox, y, az + oz);
          }
        }
        if (fill && path.length >= 4) {
          // Rings repeat their first point at the end; the triangulator wants it once.
          const contour = path.slice(0, -1).map(([x, z]) => new THREE.Vector2(x, z));
          for (const triangle of THREE.ShapeUtils.triangulateShape(contour, [])) {
            for (const index of triangle) parts.fills.push(contour[index].x, 0.03, contour[index].y);
          }
        }
      }
    }

    const add = (object: THREE.Object3D) => {
      object.userData.outline = true;
      group.add(object);
    };
    const geometryOf = (positions: number[], uvs?: number[]) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      if (uvs) geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      return geometry;
    };
    const flat = { transparent: true, depthWrite: false, side: THREE.DoubleSide };
    for (const [color, parts] of byColor) {
      if (parts.edges.length) add(new THREE.LineSegments(geometryOf(parts.edges), new THREE.LineBasicMaterial({ color })));
      if (parts.ribbons.length) add(new THREE.Mesh(geometryOf(parts.ribbons), new THREE.MeshBasicMaterial({ color, opacity: 0.75, ...flat })));
      if (parts.fills.length) add(new THREE.Mesh(geometryOf(parts.fills), new THREE.MeshBasicMaterial({ color, opacity: 0.18, ...flat })));
      if (parts.walls.length) {
        add(new THREE.Mesh(geometryOf(parts.walls, parts.wallUvs), new THREE.MeshBasicMaterial({ color, opacity: 0.6, alphaMap: wallFade, ...flat })));
      }
    }
  }

  private disposeLabel(marker: Marker): void {
    if (!marker.label) return;
    marker.label.material.map?.dispose();
    marker.label.material.dispose();
    marker.label.removeFromParent();
    marker.label = null;
  }

  /**
   * Lines and areas are named where they come closest to the viewer, not at a
   * midpoint that may be streets away. Also works out which areas the viewer
   * is standing in.
   */
  private refreshAnchors(viewerLocal: THREE.Vector3): void {
    if (this.anchoredFrom && this.anchoredFrom.distanceTo(viewerLocal) < 1.5) return;
    this.anchoredFrom = viewerLocal.clone();
    const from: Point2 = [viewerLocal.x, viewerLocal.z];
    for (const marker of this.markers.values()) {
      if (marker.paths.length === 0) continue;
      const nearest = nearestOnPaths(from, marker.paths);
      if (nearest) marker.anchor.set(nearest.point[0], 0, nearest.point[1]);
      marker.inside = marker.feature.kind === "polygon" && insideRings(from, marker.paths);
    }
    const inside = this.inside;
    const keys = inside.map((feature) => feature.key).join("|");
    if (keys !== this.insideKeys) {
      this.insideKeys = keys;
      this.onInsideChange(inside);
    }
  }

  /** Decide which features are named: near, central, and not on top of each other. */
  private refreshLabels(camera: THREE.Camera): void {
    const lens = camera instanceof THREE.ArrayCamera && camera.cameras.length ? camera.cameras[0] : camera;
    const projection = (lens as THREE.PerspectiveCamera).projectionMatrix.elements;
    const pool = [...this.markers.values()]
      .filter((marker) => !marker.inside && (marker.distance < LABEL_RANGE || marker.feature.shape === "event" || marker.feature.emphasis))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, LABEL_POOL);

    const point = new THREE.Vector3();
    const candidates: LabelCandidate<Marker>[] = [];
    for (const marker of pool) {
      point.copy(marker.pin.position);
      point.y += 2.1 * marker.pin.scale.y;
      point.applyMatrix4(this.geoRoot.matrixWorld).project(lens);
      if (point.z > 1 || Math.abs(point.x) > 1.05 || Math.abs(point.y) > 1.05) continue;
      const detail = distanceText(marker.distance);
      const height = LABEL_HEIGHT * labelScale(marker.distance);
      const halfHeight = (height * projection[5]) / 2;
      const halfWidth = ((height * labelWidth(marker.feature.label, detail)) / 80) * projection[0] * 0.5;
      candidates.push({
        item: marker,
        distance: marker.distance,
        x: point.x,
        y: point.y + halfHeight,
        halfWidth,
        halfHeight,
        showing: marker.labelWanted,
        important: marker.feature.shape === "event" || Boolean(marker.feature.emphasis),
      });
    }

    const chosen = new Map(chooseLabels(candidates, MAX_LABELS).map((label) => [label.item, label.lift]));
    for (const marker of this.markers.values()) {
      marker.labelWanted = chosen.has(marker);
      if (!marker.labelWanted) continue;
      marker.labelLift = chosen.get(marker) ?? 0;
      const detail = distanceText(marker.distance);
      if (marker.label && detail === marker.labelDetail) continue;
      // New label, or the distance on it has changed: redraw the name plate.
      const opacity = marker.label?.material.opacity ?? 0;
      this.disposeLabel(marker);
      marker.labelDetail = detail;
      marker.label = makeLabel(marker.feature.label, detail, marker.feature.color, true);
      marker.label.material.opacity = opacity;
      marker.label.userData.key = marker.feature.key;
      marker.pin.parent?.add(marker.label);
    }
  }

  /** Where the camera is and which way it faces, eased so sensor noise doesn't shake the view. */
  private steer(dt: number): void {
    if (this.mode === "xr") {
      const camera = this.renderer.xr.getCamera();
      if (this.alignPending && camera.matrixWorld.elements[13] !== 0) {
        this.alignPending = false;
        this.align();
      }
      // Keep refining north: any single compass reading can be several degrees off.
      // Once someone has matched markers by hand, their word beats the compass.
      const sample = this.alignPending || this.matches.length ? null : this.northSample(camera);
      if (sample !== null) this.baseRotation = this.north.add(sample, dt);
      if (!this.alignPending) this.trackWorld(camera, dt);
      return;
    }

    const { east, north } = toEastNorth(this.viewer, this.origin);
    const target = new THREE.Vector3(east, EYE_HEIGHT, -north);
    const sensed = this.mode === "window" && this.orientation.hasReading;
    if (!this.settled || this.mode === "preview" || this.camera.position.distanceTo(target) > 150) {
      this.camera.position.copy(target);
      if (sensed) this.camera.quaternion.copy(this.orientation.quaternion);
      this.settled = true;
    } else {
      this.camera.position.lerp(target, blend(dt, 0.9));
    }
    if (sensed) {
      const angle = THREE.MathUtils.radToDeg(this.camera.quaternion.angleTo(this.orientation.quaternion));
      this.camera.quaternion.slerp(this.orientation.quaternion, orientationBlend(angle, dt));
    } else {
      this.camera.rotation.set(this.previewPitch, this.previewYaw, 0, "YXZ");
    }
  }

  private frame(time: number): void {
    const dt = this.lastFrame ? Math.min((time - this.lastFrame) / 1000, 0.1) : 0;
    this.lastFrame = time;

    this.steer(dt);
    this.geoRoot.rotation.y = this.baseRotation + THREE.MathUtils.degToRad(this.headingTrim) + this.matchYaw;
    this.geoRoot.position.set(this.basePosition.x + this.matchShift.x, this.floorY, this.basePosition.z + this.matchShift.z);
    this.geoRoot.updateMatrixWorld(true);

    const camera = this.activeCamera();
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const viewerLocal = this.geoRoot.worldToLocal(eye.clone());
    this.rings.position.set(viewerLocal.x, 0, viewerLocal.z);
    this.refreshAnchors(viewerLocal);

    const slide = blend(dt, 0.35);
    const fade = blend(dt, 0.12);
    for (const marker of this.markers.values()) {
      const { pin, label } = marker;
      if (marker.paths.length) pin.position.lerp(marker.anchor, dt === 0 ? 1 : slide);
      pin.visible = !marker.inside;
      marker.distance = Math.hypot(pin.position.x - viewerLocal.x, pin.position.z - viewerLocal.z);

      // Further away means smaller and fainter, so depth can be read at a glance.
      const scale = markerScale(marker.distance);
      pin.scale.setScalar(scale);
      const step = Math.max(1, Math.round(markerOpacity(marker.distance) * OPACITY_STEPS));
      if (step !== marker.opacityStep) {
        marker.opacityStep = step;
        pin.material = this.materialFor(marker.feature.color, step);
      }

      if (!label) continue;
      const wanted = marker.labelWanted && !marker.inside;
      label.material.opacity += ((wanted ? 1 : 0) - label.material.opacity) * (dt === 0 ? 1 : fade);
      if (!wanted && label.material.opacity < 0.03) {
        this.disposeLabel(marker);
        continue;
      }
      label.position.set(pin.position.x, 2.1 * scale, pin.position.z);
      const height = LABEL_HEIGHT * labelScale(marker.distance);
      label.scale.set((label.userData.aspect as number) * height, height, 1);
      // Raised labels slide up to their row rather than jumping.
      label.center.y += (-marker.labelLift * LABEL_ROW - label.center.y) * (dt === 0 ? 1 : fade);
    }

    if (time - this.lastLabelPass > LABEL_PASS_MS || this.lastLabelPass === 0) {
      this.lastLabelPass = time || 1;
      this.refreshLabels(camera);
    }

    this.renderer.render(this.scene, this.camera);
  }

  private resize(): void {
    if (this.renderer.xr.isPresenting) return;
    const { clientWidth, clientHeight } = this.canvas.parentElement!;
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.camera.aspect = clientWidth / Math.max(clientHeight, 1);
    this.camera.updateProjectionMatrix();
  }

  /** Drag to look around when there are no sensors to steer the view. */
  private bindPreviewDrag(): void {
    let last: { x: number; y: number } | null = null;
    this.canvas.addEventListener("pointerdown", (e) => {
      last = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener("pointerup", () => (last = null));
    window.addEventListener("pointermove", (e) => {
      if (!last || this.mode === "xr" || (this.mode === "window" && this.orientation.hasReading)) return;
      this.previewYaw += (e.clientX - last.x) * 0.005;
      this.previewPitch = THREE.MathUtils.clamp(this.previewPitch + (e.clientY - last.y) * 0.005, -1.2, 1.2);
      last = { x: e.clientX, y: e.clientY };
    });
  }

  /** Compass bearing the preview camera faces, for tests and the status line. */
  get previewHeading(): number {
    return THREE.MathUtils.radToDeg(-this.previewYaw);
  }
}
