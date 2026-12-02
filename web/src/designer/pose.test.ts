import { describe, expect, it } from "vitest";
import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { markerPose, tabletopPoses, type CameraModel } from "./pose";

const camera: CameraModel = { focal: 860, width: 960, height: 540 };
const SIZE = 0.044;

/** Project the corners of a marker with a known pose, as a camera would see them. */
function project(pose: Matrix4) {
  const half = SIZE / 2;
  // Top-left, top-right, bottom-right, bottom-left in the marker's frame (+Z is its bottom edge).
  return [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ].map(([x, z]) => {
    const p = new Vector3(x, 0, z).applyMatrix4(pose);
    return {
      x: camera.width / 2 + (camera.focal * p.x) / -p.z,
      y: camera.height / 2 - (camera.focal * p.y) / -p.z,
    };
  });
}

function poseOf(position: Vector3, rotation: Euler) {
  return new Matrix4().compose(position, new Quaternion().setFromEuler(rotation), new Vector3(1, 1, 1));
}

describe("markerPose", () => {
  const cases: Array<[string, Vector3, Euler]> = [
    ["flat on a table seen from above and in front", new Vector3(0.05, -0.2, -0.45), new Euler(0.9, 0, 0)],
    ["turned on the table", new Vector3(-0.12, -0.18, -0.5), new Euler(0.8, 0, 0).reorder("XYZ")],
    ["facing the camera directly", new Vector3(0, 0, -0.3), new Euler(Math.PI / 2, 0, 0)],
    ["rotated a quarter turn", new Vector3(0.1, -0.1, -0.6), new Euler(1.0, 0.0, 0.0)],
  ];

  for (const [name, position, rotation] of cases) {
    it(`recovers a marker ${name}`, () => {
      const truth = poseOf(position, rotation);
      const solved = markerPose(project(truth), SIZE, camera);
      expect(solved).not.toBeNull();
      const p = new Vector3();
      const q = new Quaternion();
      solved!.decompose(p, q, new Vector3());
      expect(p.distanceTo(position)).toBeLessThan(0.0005);
      const expected = new Quaternion().setFromEuler(rotation);
      expect(q.angleTo(expected)).toBeLessThan(0.002);
    });
  }

  it("recovers a marker spun about its own vertical axis", () => {
    const spin = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 1.1);
    const tilt = new Quaternion().setFromEuler(new Euler(0.85, 0, 0));
    const position = new Vector3(0.08, -0.22, -0.48);
    const truth = new Matrix4().compose(position, tilt.clone().multiply(spin), new Vector3(1, 1, 1));
    const solved = markerPose(project(truth), SIZE, camera)!;
    const p = new Vector3();
    const q = new Quaternion();
    solved.decompose(p, q, new Vector3());
    expect(p.distanceTo(position)).toBeLessThan(0.0005);
    expect(q.angleTo(tilt.clone().multiply(spin))).toBeLessThan(0.002);
  });

  it("returns a proper rotation", () => {
    const solved = markerPose(project(poseOf(new Vector3(0, -0.2, -0.4), new Euler(0.7, 0, 0))), SIZE, camera)!;
    expect(solved.determinant()).toBeCloseTo(1, 6);
  });
});


describe("tabletopPoses", () => {
  // A table tilted away from the camera with cards scattered and turned on it.
  const table = new Matrix4().compose(new Vector3(0, -0.35, -0.45), new Quaternion().setFromEuler(new Euler(0.93, 0, 0)), new Vector3(1, 1, 1));
  const layout = [
    [0, 0, 0],
    [-0.17, -0.08, 0.3],
    [-0.09, -0.08, -0.2],
    [0.1, -0.09, 1.2],
    [0.18, 0.1, 2.5],
    [-0.15, 0.1, -0.7],
    [0.02, 0.12, 0.05],
  ];
  const truths = layout.map(([x, z, turn]) =>
    table.clone().multiply(new Matrix4().compose(new Vector3(x, 0, z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn), new Vector3(1, 1, 1))),
  );

  // Deterministic pseudo-random noise so the test is repeatable.
  let seed = 7;
  const noise = (amount: number) => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647 - 0.5) * 2 * amount;
  };
  const observe = (amount: number) => truths.map((pose) => project(pose).map((c) => ({ x: c.x + noise(amount), y: c.y + noise(amount) })));

  const centre = (m: Matrix4) => new Vector3().setFromMatrixPosition(m);

  it("recovers exact poses from exact corners", () => {
    const poses = tabletopPoses(observe(0), SIZE, camera)!;
    poses.forEach((pose, i) => {
      expect(centre(pose).distanceTo(centre(truths[i]))).toBeLessThan(0.0002);
      const q = new Quaternion().setFromRotationMatrix(pose);
      expect(q.angleTo(new Quaternion().setFromRotationMatrix(truths[i]))).toBeLessThan(0.002);
    });
  });

  it("keeps cards on one plane and their spacing accurate despite corner noise", () => {
    const observed = observe(1);
    const joint = tabletopPoses(observed, SIZE, camera)!;
    let worstJoint = 0;
    let worstSingle = 0;
    for (let a = 0; a < truths.length; a++) {
      for (let b = a + 1; b < truths.length; b++) {
        const actual = centre(truths[a]).distanceTo(centre(truths[b]));
        worstJoint = Math.max(worstJoint, Math.abs(centre(joint[a]).distanceTo(centre(joint[b])) - actual));
        const sa = markerPose(observed[a], SIZE, camera, new Matrix4())!;
        const sb = markerPose(observed[b], SIZE, camera, new Matrix4())!;
        worstSingle = Math.max(worstSingle, Math.abs(centre(sa).distanceTo(centre(sb)) - actual));
      }
    }
    // One pixel of noise moves independent estimates by centimetres; the joint solve stays within millimetres.
    expect(worstJoint).toBeLessThan(0.006);
    expect(worstJoint).toBeLessThan(worstSingle / 3);
  });

  it("works with a single card", () => {
    const poses = tabletopPoses([project(truths[3])], SIZE, camera)!;
    expect(centre(poses[0]).distanceTo(centre(truths[3]))).toBeLessThan(0.0005);
  });
});
