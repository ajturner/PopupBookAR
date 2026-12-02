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
import type { LensFeature } from "./layers";
import type { OrientationSensor } from "./sensors";

export type LensMode = "preview" | "window" | "xr";

const EYE_HEIGHT = 1.6;
const MAX_LABELS = 14;
const LABEL_RANGE = 120;

const pinGeometry = (() => {
  // A map pin: a ball on a tapering stem, with its tip at the origin.
  const stem = new THREE.ConeGeometry(0.18, 1.4, 12).rotateX(Math.PI).translate(0, 0.7, 0);
  const head = new THREE.SphereGeometry(0.34, 16, 12).translate(0, 1.6, 0);
  const merged = new THREE.BufferGeometry();
  const position = new Float32Array([...stem.toNonIndexed().attributes.position.array, ...head.toNonIndexed().attributes.position.array]);
  merged.setAttribute("position", new THREE.BufferAttribute(position, 3));
  merged.computeVertexNormals();
  return merged;
})();

const eventGeometry = (() => {
  // Events stand out from data: a diamond on a stem.
  const stem = new THREE.CylinderGeometry(0.06, 0.06, 1.2, 8).translate(0, 0.6, 0);
  const head = new THREE.OctahedronGeometry(0.5).translate(0, 1.7, 0);
  const merged = new THREE.BufferGeometry();
  const position = new Float32Array([...stem.toNonIndexed().attributes.position.array, ...head.toNonIndexed().attributes.position.array]);
  merged.setAttribute("position", new THREE.BufferAttribute(position, 3));
  merged.computeVertexNormals();
  return merged;
})();

function makeLabel(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = "600 44px system-ui, sans-serif";
  ctx.font = font;
  const shown = text.length > 28 ? `${text.slice(0, 27)}…` : text;
  const width = Math.ceil(ctx.measureText(shown).width) + 56;
  canvas.width = width;
  canvas.height = 80;
  ctx.font = font;
  ctx.fillStyle = "rgba(20, 24, 28, 0.86)";
  ctx.beginPath();
  ctx.roundRect(0, 0, width, 80, 18);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 12, 80);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(shown, 30, 42);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  sprite.scale.set((width / 80) * 0.7, 0.7, 1);
  sprite.center.set(0.5, 0);
  sprite.renderOrder = 10;
  sprite.userData.aspect = width / 80;
  return sprite;
}

interface Marker {
  feature: LensFeature;
  pin: THREE.Mesh;
  label: THREE.Sprite | null;
}

export class LensScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.1, 5000);
  mode: LensMode = "preview";
  /** Manual correction on top of the compass alignment, in degrees. */
  headingTrim = 0;
  onModeChange: (mode: LensMode) => void = () => {};

  private readonly scene = new THREE.Scene();
  private readonly geoRoot = new THREE.Group();
  private readonly layerGroups = new Map<string, THREE.Group>();
  private readonly markers = new Map<string, Marker>();
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly ground: THREE.Object3D;

  private origin: LatLon;
  private viewer: LatLon;
  private baseRotation = 0;
  private previewYaw = 0;
  private previewPitch = -0.08;
  private lastLabelPass = 0;
  private alignPending = false;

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
    const north = makeLabel("N", "#e03131");
    north.position.set(0, 0.2, -40);
    north.scale.multiplyScalar(3);
    this.ground = new THREE.Group().add(grid, north);
    this.geoRoot.add(this.ground);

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
    for (const marker of this.markers.values()) this.placeMarker(marker);
    for (const [layerId, group] of this.layerGroups) {
      const features = [...this.markers.values()].filter((m) => m.feature.layerId === layerId).map((m) => m.feature);
      this.buildOutlines(group, features);
    }
    this.align();
  }

  /** Update where the viewer is; in non-XR modes this moves the camera. */
  setViewer(viewer: LatLon): void {
    this.viewer = viewer;
  }

  /** Replace everything drawn for one layer. */
  setFeatures(layerId: string, features: LensFeature[]): void {
    this.removeLayer(layerId);
    const group = new THREE.Group();
    this.layerGroups.set(layerId, group);
    this.geoRoot.add(group);

    for (const feature of features) {
      const pin = new THREE.Mesh(feature.shape === "event" ? eventGeometry : pinGeometry, this.materialFor(feature.color));
      pin.userData.key = feature.key;
      const marker: Marker = { feature, pin, label: null };
      this.markers.set(feature.key, marker);
      this.placeMarker(marker);
      group.add(pin);
    }
    this.buildOutlines(group, features);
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
    group.traverse((object) => {
      if (object instanceof THREE.Line) object.geometry.dispose();
    });
    this.geoRoot.remove(group);
    this.layerGroups.delete(layerId);
  }

  get featureCount(): number {
    return this.markers.size;
  }

  /** The feature under a screen point (CSS pixels), if any. */
  pick(clientX: number, clientY: number): LensFeature | null {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.activeCamera());
    return this.pickWith(raycaster);
  }

  private pickWith(raycaster: THREE.Raycaster): LensFeature | null {
    const targets: THREE.Object3D[] = [];
    for (const marker of this.markers.values()) {
      targets.push(marker.pin);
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
  async startXR(overlay: HTMLElement, onSelect: (feature: LensFeature | null) => void): Promise<void> {
    const session = await navigator.xr!.requestSession("immersive-ar", {
      requiredFeatures: ["local-floor"],
      optionalFeatures: ["dom-overlay"],
      domOverlay: { root: overlay },
    });
    this.renderer.xr.setReferenceSpaceType("local-floor");
    await this.renderer.xr.setSession(session);
    this.setMode("xr");
    // The first frames have no pose yet, so alignment happens inside the render loop.
    this.alignPending = true;

    session.addEventListener("select", (event) => {
      const pose = event.frame.getPose(event.inputSource.targetRaySpace, this.renderer.xr.getReferenceSpace()!);
      if (!pose) return;
      const matrix = new THREE.Matrix4().fromArray(pose.transform.matrix);
      const raycaster = new THREE.Raycaster();
      raycaster.ray.origin.setFromMatrixPosition(matrix);
      raycaster.ray.direction.set(0, 0, -1).transformDirection(matrix);
      onSelect(this.pickWith(raycaster));
    });
    session.addEventListener("end", () => {
      this.setMode("preview");
      this.geoRoot.position.set(0, 0, 0);
      this.geoRoot.rotation.y = 0;
    });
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
    if (this.mode !== "xr") {
      this.geoRoot.position.set(0, 0, 0);
      this.baseRotation = 0;
      return;
    }
    const camera = this.renderer.xr.getCamera();
    const forward = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
    const sessionYaw = Math.atan2(-forward.x, -forward.z);
    const heading = this.orientation.hasReading ? THREE.MathUtils.degToRad(this.orientation.heading) : 0;
    this.baseRotation = sessionYaw + heading;
    // The viewer is standing at the geographic origin right now.
    const position = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    this.geoRoot.position.set(position.x, 0, position.z);
    this.viewer = this.origin;
  }

  private setMode(mode: LensMode): void {
    this.mode = mode;
    this.video.hidden = mode !== "window";
    this.ground.visible = mode === "preview";
    this.canvas.classList.toggle("preview", mode === "preview");
    this.onModeChange(mode);
  }

  // ------------------------------------------------------------ internals

  private activeCamera(): THREE.Camera {
    return this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
  }

  private materialFor(color: string): THREE.MeshStandardMaterial {
    let material = this.materials.get(color);
    if (!material) {
      // A little glow keeps pins legible against dark or similarly coloured surroundings.
      material = new THREE.MeshStandardMaterial({ color, roughness: 0.5, emissive: color, emissiveIntensity: 0.35 });
      this.materials.set(color, material);
    }
    return material;
  }

  private local(point: LatLon, height = 0): THREE.Vector3 {
    const { east, north } = toEastNorth(point, this.origin);
    return new THREE.Vector3(east, height, -north);
  }

  private placeMarker(marker: Marker): void {
    marker.pin.position.copy(this.local(marker.feature.position));
    marker.label?.position.copy(marker.pin.position);
  }

  /** Lines and polygon boundaries are drawn where they are, on the ground. */
  private buildOutlines(group: THREE.Group, features: LensFeature[]): void {
    for (const child of [...group.children]) {
      if (child instanceof THREE.Line) {
        child.geometry.dispose();
        group.remove(child);
      }
    }
    for (const feature of features) {
      for (const path of feature.paths) {
        if (path.length < 2) continue;
        const geometry = new THREE.BufferGeometry().setFromPoints(path.map((p) => this.local(p, 0.05)));
        group.add(new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: feature.color })));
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

  /** Only the nearest features carry a label, so a dense layer stays readable. */
  private refreshLabels(viewerLocal: THREE.Vector3): void {
    const nearest = [...this.markers.values()]
      .map((marker) => ({ marker, distance: marker.pin.position.distanceTo(viewerLocal) }))
      .sort((a, b) => a.distance - b.distance);
    nearest.forEach(({ marker, distance }, index) => {
      // Events are few and worth walking to, so they are always named.
      const wanted = marker.feature.shape === "event" || (index < MAX_LABELS && (distance < LABEL_RANGE || marker.feature.kind !== "point"));
      if (wanted && !marker.label) {
        marker.label = makeLabel(marker.feature.label, marker.feature.color);
        marker.label.userData.key = marker.feature.key;
        marker.label.position.copy(marker.pin.position);
        marker.pin.parent?.add(marker.label);
      } else if (!wanted) {
        this.disposeLabel(marker);
      }
    });
  }

  private frame(time: number): void {
    if (this.mode === "xr") {
      if (this.alignPending && this.renderer.xr.getCamera().matrixWorld.elements[13] !== 0) {
        this.alignPending = false;
        this.align();
      }
    } else {
      const { east, north } = toEastNorth(this.viewer, this.origin);
      this.camera.position.set(east, EYE_HEIGHT, -north);
      if (this.mode === "window" && this.orientation.hasReading) {
        this.camera.quaternion.copy(this.orientation.quaternion);
      } else {
        this.camera.rotation.set(this.previewPitch, this.previewYaw, 0, "YXZ");
      }
    }
    this.geoRoot.rotation.y = this.baseRotation + THREE.MathUtils.degToRad(this.headingTrim);
    this.geoRoot.updateMatrixWorld(true);

    // Grow distant markers so they hold a minimum size on screen.
    const eye = new THREE.Vector3().setFromMatrixPosition(this.activeCamera().matrixWorld);
    const viewerLocal = this.geoRoot.worldToLocal(eye.clone());
    for (const marker of this.markers.values()) {
      const distance = marker.pin.position.distanceTo(viewerLocal);
      const scale = THREE.MathUtils.clamp(distance * 0.05, 1, 60);
      marker.pin.scale.setScalar(scale);
      if (marker.label) {
        marker.label.position.y = 2.1 * scale;
        const aspect = marker.label.userData.aspect as number;
        const height = THREE.MathUtils.clamp(distance * 0.04, 0.35, 60);
        marker.label.scale.set(aspect * height, height, 1);
      }
    }
    if (time - this.lastLabelPass > 1500 || this.lastLabelPass === 0) {
      this.lastLabelPass = time || 1;
      this.refreshLabels(viewerLocal);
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
