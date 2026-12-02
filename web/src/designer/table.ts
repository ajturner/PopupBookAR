/**
 * A virtual tabletop for trying the designer without a camera or printed
 * cards. It renders card faces in perspective, and that picture is fed
 * through exactly the same marker detection as a real camera frame.
 */
import * as THREE from "three";
import { drawCardFace, MARKER_CENTER_Y } from "./cardface";
import { CARD_HEIGHT, CARD_WIDTH, SITE_MARKER_ID, cardTypeForMarker, markerIdFor, type CardTypeId } from "./deck";

interface Start {
  markerId: number;
  x: number;
  z: number;
  turn: number;
}

const at = (type: CardTypeId, copy: number, x: number, z: number, turn = 0): Start => ({
  markerId: markerIdFor(type, copy),
  x,
  z,
  turn,
});

/** An opening layout with good neighbours and one conflict to fix. */
const OPENING: Start[] = [
  { markerId: SITE_MARKER_ID, x: 0, z: 0.005, turn: 0 },
  at("trees", 0, -0.17, -0.085, 0.12),
  at("benches", 0, -0.095, -0.085, -0.08),
  at("trees", 1, 0.02, -0.105, 0.3),
  at("playground", 0, 0.1, -0.085, -0.1),
  at("pond", 0, 0.18, -0.08, 0.15),
  at("path", 0, -0.15, 0.1, -0.2),
  at("lights", 0, -0.075, 0.1, 0.05),
  at("shelter", 0, 0.09, 0.105, 0.1),
  at("garden", 0, 0.168, 0.1, -0.12),
];

export class VirtualTable {
  readonly canvas = document.createElement("canvas");
  readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly cards: THREE.Mesh[] = [];
  private dragging: { card: THREE.Mesh; offset: THREE.Vector3 } | null = null;

  constructor(width: number, height: number, fovY: number) {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setSize(width, height, false);
    this.scene.background = new THREE.Color("#d9c7a8");

    const table = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshBasicMaterial({ color: "#c9b28a" }));
    table.rotation.x = -Math.PI / 2;
    table.position.y = -0.001;
    this.scene.add(table);

    // Pull the camera back until the whole layout fits, however narrow the screen.
    this.camera = new THREE.PerspectiveCamera(fovY, width / height, 0.05, 10);
    const halfWidth = Math.tan(THREE.MathUtils.degToRad(fovY) / 2) * this.camera.aspect;
    const distance = Math.max(0.56, 0.3 / halfWidth);
    this.camera.position.set(0, 0.8, 0.6).normalize().multiplyScalar(distance);
    // On a tall screen, frame the table in the upper part, clear of the score panel.
    this.camera.lookAt(0, 0, this.camera.aspect < 1 ? 0.2 : 0.01);

    for (const start of OPENING) this.addCard(start);
  }

  private addCard(start: Start): void {
    const face = document.createElement("canvas");
    drawCardFace(face, { markerId: start.markerId, type: cardTypeForMarker(start.markerId) }, 9000);
    const texture = new THREE.CanvasTexture(face);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const card = new THREE.Mesh(new THREE.PlaneGeometry(CARD_WIDTH, CARD_HEIGHT), new THREE.MeshBasicMaterial({ map: texture }));
    // Lay the card flat with the top of its face pointing away from the viewer.
    card.rotation.set(-Math.PI / 2, start.turn, 0, "YXZ");
    card.position.set(start.x, this.cards.length * 0.0002, start.z);
    card.userData.markerId = start.markerId;
    this.cards.push(card);
    this.scene.add(card);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  /** Where each card's marker truly is in the virtual camera's frame, for checking the tracker. */
  truth(): Array<{ markerId: number; position: [number, number, number] }> {
    this.camera.updateMatrixWorld();
    return this.cards.map((card) => {
      card.updateMatrixWorld();
      const markerOffset = new THREE.Vector3(0, (0.5 - MARKER_CENTER_Y) * CARD_HEIGHT, 0);
      const p = markerOffset.applyMatrix4(card.matrixWorld).applyMatrix4(this.camera.matrixWorldInverse);
      return { markerId: card.userData.markerId, position: [p.x, p.y, p.z] };
    });
  }

  /** Move a card to a spot on the table, in metres from the centre. */
  moveCard(markerId: number, x: number, z: number): void {
    const card = this.cards.find((c) => c.userData.markerId === markerId);
    card?.position.set(x, card.position.y, z);
  }

  // ------------------------------------------------------------- dragging

  private tablePoint(ndc: THREE.Vector2): THREE.Vector3 | null {
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.camera);
    return raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
  }

  /** `ndc` is the pointer in normalised device coordinates of the table picture. */
  pointerDown(ndc: THREE.Vector2): boolean {
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.camera);
    const hit = raycaster.intersectObjects(this.cards, false)[0];
    const point = this.tablePoint(ndc);
    if (!hit || !point) return false;
    const card = hit.object as THREE.Mesh;
    this.dragging = { card, offset: card.position.clone().sub(point) };
    return true;
  }

  pointerMove(ndc: THREE.Vector2): void {
    const point = this.tablePoint(ndc);
    if (!this.dragging || !point) return;
    const { card, offset } = this.dragging;
    card.position.set(point.x + offset.x, card.position.y, point.z + offset.z);
  }

  pointerUp(): void {
    this.dragging = null;
  }

  dispose(): void {
    this.renderer.dispose();
    this.canvas.remove();
  }
}
