/**
 * Pop-up models for each card, built from simple shapes so the prototype has
 * no art pipeline. Sizes are in metres: a model stands on a card about 6 cm wide.
 */
import * as THREE from "three";
import type { CardTypeId } from "./deck";

const materials = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: string): THREE.MeshStandardMaterial {
  let material = materials.get(color);
  if (!material) {
    material = new THREE.MeshStandardMaterial({ color, roughness: 0.75, flatShading: true });
    materials.set(color, material);
  }
  return material;
}

function box(w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
  mesh.position.set(x, y + h / 2, z);
  return mesh;
}

function cylinder(radius: number, height: number, color: string, x = 0, y = 0, z = 0, segments = 12): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, segments), mat(color));
  mesh.position.set(x, y + height / 2, z);
  return mesh;
}

function tree(x: number, z: number, height: number): THREE.Group {
  const group = new THREE.Group();
  group.add(cylinder(0.0022, height * 0.45, "#7a5230", 0, 0, 0, 6));
  const canopy = new THREE.Mesh(new THREE.IcosahedronGeometry(height * 0.38, 0), mat("#2f9e44"));
  canopy.position.y = height * 0.68;
  group.add(canopy);
  group.position.set(x, 0, z);
  return group;
}

const builders: Record<CardTypeId, () => THREE.Object3D[]> = {
  trees: () => [tree(-0.014, -0.008, 0.042), tree(0.012, -0.012, 0.05), tree(0.004, 0.014, 0.036)],
  playground: () => [
    // Swing frame.
    box(0.002, 0.026, 0.002, "#e03131", -0.02, 0, -0.012),
    box(0.002, 0.026, 0.002, "#e03131", -0.002, 0, -0.012),
    box(0.022, 0.002, 0.002, "#e03131", -0.011, 0.025, -0.012),
    box(0.005, 0.001, 0.003, "#1c7ed6", -0.011, 0.009, -0.012),
    // Slide tower and chute.
    box(0.012, 0.018, 0.012, "#f08c00", 0.014, 0, 0.006),
    (() => {
      const chute = box(0.008, 0.0015, 0.026, "#fab005", 0.014, 0.008, -0.012);
      chute.rotation.x = -0.6;
      return chute;
    })(),
  ],
  benches: () =>
    [-0.012, 0.012].flatMap((x) => [
      box(0.016, 0.0015, 0.006, "#8d6e53", x, 0.005, 0),
      box(0.016, 0.006, 0.0012, "#8d6e53", x, 0.0065, -0.003),
      box(0.0015, 0.005, 0.005, "#495057", x - 0.006, 0, 0),
      box(0.0015, 0.005, 0.005, "#495057", x + 0.006, 0, 0),
    ]),
  pond: () => [
    cylinder(0.024, 0.0012, "#1c7ed6", 0, 0, 0, 20),
    cylinder(0.0008, 0.012, "#5c940d", 0.016, 0, 0.012, 5),
    cylinder(0.0008, 0.015, "#5c940d", 0.019, 0, 0.009, 5),
    cylinder(0.0008, 0.01, "#5c940d", -0.018, 0, -0.01, 5),
  ],
  garden: () =>
    [-0.014, 0, 0.014].flatMap((x) => [
      box(0.01, 0.004, 0.034, "#8d6e53", x, 0, 0),
      box(0.008, 0.003, 0.032, "#74b816", x, 0.004, 0),
    ]),
  court: () => [
    box(0.05, 0.001, 0.03, "#e8590c"),
    box(0.0008, 0.0012, 0.03, "#ffffff"),
    box(0.0015, 0.022, 0.0015, "#495057", -0.024, 0, 0),
    box(0.006, 0.005, 0.0008, "#ffffff", -0.022, 0.018, 0),
    box(0.0015, 0.022, 0.0015, "#495057", 0.024, 0, 0),
    box(0.006, 0.005, 0.0008, "#ffffff", 0.022, 0.018, 0),
  ],
  path: () => {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.014, 0.021, 28), mat("#ced4da"));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.0012;
    return [ring, box(0.006, 0.0012, 0.024, "#ced4da", 0.024, 0, 0)];
  },
  shelter: () => {
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.012, 4), mat("#c2255c"));
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 0.03;
    const posts = [-1, 1].flatMap((sx) => [-1, 1].map((sz) => box(0.0018, 0.024, 0.0018, "#495057", sx * 0.016, 0, sz * 0.016)));
    return [...posts, roof, box(0.018, 0.006, 0.008, "#8d6e53", 0, 0, 0)];
  },
  dogpark: () => {
    const fence = Array.from({ length: 14 }, (_, i) => {
      const angle = (i / 14) * Math.PI * 2;
      return box(0.0012, 0.008, 0.0012, "#7048e8", Math.cos(angle) * 0.024, 0, Math.sin(angle) * 0.024);
    });
    return [
      ...fence,
      box(0.012, 0.005, 0.004, "#a0703c", 0, 0.004, 0),
      box(0.004, 0.004, 0.004, "#a0703c", 0.008, 0.007, 0),
      ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => box(0.001, 0.004, 0.001, "#a0703c", sx * 0.004, 0, sz * 0.0015))),
    ];
  },
  lights: () =>
    [-0.014, 0.014].flatMap((x) => {
      const lamp = new THREE.Mesh(
        new THREE.SphereGeometry(0.004, 10, 8),
        new THREE.MeshStandardMaterial({ color: "#fff3bf", emissive: "#fab005", emissiveIntensity: 1.2 }),
      );
      lamp.position.set(x, 0.04, 0);
      return [cylinder(0.001, 0.038, "#343a40", x, 0, 0, 6), lamp];
    }),
};

/** The model for one card, with its base at the card's surface. */
export function buildModel(type: CardTypeId, color: string): THREE.Group {
  const group = new THREE.Group();
  // A thin plinth in the card's colour ties the model to its card.
  const plinth = cylinder(0.03, 0.0008, color, 0, 0, 0, 28);
  (plinth.material as THREE.MeshStandardMaterial) = new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.55 });
  group.add(plinth, ...builders[type]());
  return group;
}

/** Lawn shown around the site card. */
export function buildSite(): THREE.Group {
  const group = new THREE.Group();
  const lawn = new THREE.Mesh(
    new THREE.PlaneGeometry(0.5, 0.36),
    new THREE.MeshStandardMaterial({ color: "#8fd19e", transparent: true, opacity: 0.16, depthWrite: false }),
  );
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.y = -0.0005;
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(lawn.geometry), new THREE.LineBasicMaterial({ color: "#2b8a3e" }));
  edge.rotation.copy(lawn.rotation);
  group.add(lawn, edge);
  return group;
}
