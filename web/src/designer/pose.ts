/**
 * Recovers where a flat square marker is in 3D from its four corners in an
 * image, by decomposing the homography between the marker and the image.
 */
import { Matrix4 } from "three";

export interface Corner {
  x: number;
  y: number;
}

type Vec3 = [number, number, number];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const normalize = (a: Vec3): Vec3 => scale(a, 1 / length(a));

/** Solve A·x = b by Gaussian elimination with partial pivoting. */
function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let row = col + 1; row < n; row++) {
      const factor = m[row][col] / m[col][col];
      for (let k = col; k <= n; k++) m[row][k] -= factor * m[col][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = m[row][n];
    for (let k = row + 1; k < n; k++) sum -= m[row][k] * x[k];
    x[row] = sum / m[row][row];
  }
  return x;
}

export interface CameraModel {
  /** Focal length in pixels. */
  focal: number;
  width: number;
  height: number;
}

/**
 * Pose of a square marker as a three.js matrix in camera space (camera at the
 * origin looking down -Z). The marker's local frame is +X toward its right
 * edge, +Y out of its face, +Z toward its bottom edge.
 *
 * `corners` are the marker's own top-left, top-right, bottom-right and
 * bottom-left corners in image pixels.
 */
export function markerPose(corners: Corner[], size: number, camera: CameraModel, target = new Matrix4()): Matrix4 | null {
  const half = size / 2;
  const model = [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ];

  // Homography from marker-plane coordinates to normalised image coordinates.
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [X, Y] = model[i];
    const u = (corners[i].x - camera.width / 2) / camera.focal;
    const v = (corners[i].y - camera.height / 2) / camera.focal;
    a.push([X, Y, 1, 0, 0, 0, -u * X, -u * Y]);
    b.push(u);
    a.push([0, 0, 0, X, Y, 1, -v * X, -v * Y]);
    b.push(v);
  }
  const h = solve(a, b);
  if (!h) return null;

  // With intrinsics removed the homography is [r1 r2 t] up to scale.
  let r1: Vec3 = [h[0], h[3], h[6]];
  let r2: Vec3 = [h[1], h[4], h[7]];
  let t: Vec3 = [h[2], h[5], 1];
  const lambda = 2 / (length(r1) + length(r2));
  r1 = scale(r1, lambda);
  r2 = scale(r2, lambda);
  t = scale(t, lambda);
  if (t[2] <= 0) return null; // Behind the camera.

  // Noise leaves r1 and r2 slightly non-orthogonal; square them up.
  r1 = normalize(r1);
  r2 = normalize(sub(r2, scale(r1, dot(r1, r2))));
  const r3 = cross(r1, r2);

  // Image space is x-right, y-down, z-forward; three.js is x-right, y-up, z-back.
  // prettier-ignore
  return target.set(
     r1[0], -r3[0],  r2[0],  t[0],
    -r1[1],  r3[1], -r2[1], -t[1],
    -r1[2],  r3[2], -r2[2], -t[2],
     0,      0,      0,      1,
  );
}

// ---------------------------------------------------------------- tabletop

/** Direction from the camera through a pixel, in three.js camera space. */
function ray(corner: Corner, camera: CameraModel): Vec3 {
  return [(corner.x - camera.width / 2) / camera.focal, -(corner.y - camera.height / 2) / camera.focal, -1];
}

/** Where a pixel's ray meets the plane w·X = 1. */
function onPlane(direction: Vec3, w: Vec3): Vec3 {
  return scale(direction, 1 / dot(w, direction));
}

/** How far each marker's edges and diagonals are from their true length on a candidate plane. */
function sizeResiduals(rays: Vec3[][], w: Vec3, size: number): number[] {
  const residuals: number[] = [];
  for (const marker of rays) {
    const p = marker.map((direction) => onPlane(direction, w));
    for (let i = 0; i < 4; i++) residuals.push(length(sub(p[i], p[(i + 1) % 4])) - size);
    residuals.push(length(sub(p[0], p[2])) - size * Math.SQRT2, length(sub(p[1], p[3])) - size * Math.SQRT2);
  }
  return residuals;
}

/**
 * Poses for a set of markers known to lie flat on one surface.
 *
 * A small marker fixes its direction from the camera well but its distance
 * poorly (several percent), which would scatter cards above and below the
 * table. Solving for the single plane on which every marker comes out the
 * right size uses all the cards together, then each card is placed where its
 * corners meet that plane.
 */
export function tabletopPoses(markers: Corner[][], size: number, camera: CameraModel): Matrix4[] | null {
  // Start from the average of the independent single-marker estimates.
  const normalSum: Vec3 = [0, 0, 0];
  const centers: Vec3[] = [];
  const single = new Matrix4();
  for (const corners of markers) {
    if (!markerPose(corners, size, camera, single)) continue;
    const e = single.elements;
    normalSum[0] += e[4];
    normalSum[1] += e[5];
    normalSum[2] += e[6];
    centers.push([e[12], e[13], e[14]]);
  }
  if (centers.length === 0) return null;
  const normal = normalize(normalSum);
  const offset = centers.reduce((sum, c) => sum + dot(normal, c), 0) / centers.length;
  if (Math.abs(offset) < 1e-6) return null;
  let w = scale(normal, 1 / offset);

  // Gauss–Newton refinement of the plane's three parameters.
  const rays = markers.map((corners) => corners.map((corner) => ray(corner, camera)));
  for (let iteration = 0; iteration < 10; iteration++) {
    const r0 = sizeResiduals(rays, w, size);
    const jacobian: number[][] = [];
    for (let k = 0; k < 3; k++) {
      const step = 1e-5 * Math.max(1, Math.abs(w[k]));
      const moved: Vec3 = [...w];
      moved[k] += step;
      const r1 = sizeResiduals(rays, moved, size);
      jacobian.push(r1.map((value, i) => (value - r0[i]) / step));
    }
    const jtj = [0, 1, 2].map((a) => [0, 1, 2].map((b) => jacobian[a].reduce((sum, v, i) => sum + v * jacobian[b][i], 0)));
    const jtr = [0, 1, 2].map((a) => -jacobian[a].reduce((sum, v, i) => sum + v * r0[i], 0));
    // A little damping keeps a single, nearly face-on marker from destabilising the solve.
    for (let k = 0; k < 3; k++) jtj[k][k] *= 1.001;
    const delta = solve(jtj, jtr);
    if (!delta) break;
    const next: Vec3 = [w[0] + delta[0], w[1] + delta[1], w[2] + delta[2]];
    const before = r0.reduce((sum, v) => sum + v * v, 0);
    const after = sizeResiduals(rays, next, size).reduce((sum, v) => sum + v * v, 0);
    if (!(after < before)) break;
    w = next;
    if (before - after < 1e-14) break;
  }

  // The surface normal that faces the camera (the camera is at the origin).
  const up = normalize(scale(w, -1));
  return rays.map((marker) => {
    const [tl, tr, br, bl] = marker.map((direction) => onPlane(direction, w));
    const center = scale([tl[0] + tr[0] + br[0] + bl[0], tl[1] + tr[1] + br[1] + bl[1], tl[2] + tr[2] + br[2] + bl[2]], 0.25);
    let right = sub([tr[0] + br[0], tr[1] + br[1], tr[2] + br[2]], [tl[0] + bl[0], tl[1] + bl[1], tl[2] + bl[2]]);
    right = normalize(sub(right, scale(up, dot(right, up))));
    const down = cross(right, up);
    // prettier-ignore
    return new Matrix4().set(
      right[0], up[0], down[0], center[0],
      right[1], up[1], down[1], center[1],
      right[2], up[2], down[2], center[2],
      0,        0,     0,       1,
    );
  });
}
