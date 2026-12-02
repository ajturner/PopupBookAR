/** Device location and compass-referenced orientation. */
import { Euler, MathUtils, Quaternion, Vector3 } from "three";
import { normalizeDegrees, type LatLon } from "../shared/geo";

export interface LocationFix extends LatLon {
  accuracy: number;
}

export function watchLocation(onFix: (fix: LocationFix) => void, onError: (message: string) => void): () => void {
  if (!("geolocation" in navigator)) {
    onError("This browser has no location service");
    return () => {};
  }
  const id = navigator.geolocation.watchPosition(
    (p) => onFix({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }),
    (e) => onError(e.code === e.PERMISSION_DENIED ? "Location permission was denied" : "Location is unavailable"),
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}

const Z_AXIS = new Vector3(0, 0, 1);
// Rotates from the device frame (screen facing up) to a camera looking out the back.
const SCREEN_TO_CAMERA = new Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);

/**
 * Tracks which way the device's back camera points, in a world frame where
 * +X is east, +Y is up and -Z is true north.
 */
export class OrientationSensor {
  /** Camera orientation in the east/up/north frame. */
  readonly quaternion = new Quaternion();
  /** True once a compass-referenced reading has arrived. */
  hasReading = false;

  private readonly euler = new Euler();
  private readonly screenRotation = new Quaternion();
  private listening = false;

  /** Must be called from a tap: iOS only grants motion access on a user gesture. */
  async start(): Promise<boolean> {
    if (this.listening) return true;
    if (typeof DeviceOrientationEvent === "undefined") return false;

    const request = (DeviceOrientationEvent as any).requestPermission;
    if (typeof request === "function") {
      try {
        if ((await request.call(DeviceOrientationEvent)) !== "granted") return false;
      } catch {
        return false;
      }
    }

    // Chrome reports compass-referenced angles on a separate event; Safari
    // adds webkitCompassHeading to the ordinary one.
    const absoluteEvent = "ondeviceorientationabsolute" in window ? "deviceorientationabsolute" : "deviceorientation";
    window.addEventListener(absoluteEvent, this.onOrientation as EventListener);
    this.listening = true;
    return true;
  }

  stop(): void {
    window.removeEventListener("deviceorientationabsolute", this.onOrientation as EventListener);
    window.removeEventListener("deviceorientation", this.onOrientation as EventListener);
    this.listening = false;
    this.hasReading = false;
  }

  /** Compass heading of the back camera in degrees clockwise from true north. */
  get heading(): number {
    const forward = new Vector3(0, 0, -1).applyQuaternion(this.quaternion);
    return normalizeDegrees(MathUtils.radToDeg(Math.atan2(forward.x, -forward.z)));
  }

  /** False when the camera points nearly straight up or down, where a compass heading is meaningless. */
  get headingReliable(): boolean {
    const forward = new Vector3(0, 0, -1).applyQuaternion(this.quaternion);
    return Math.hypot(forward.x, forward.z) > 0.5;
  }

  private onOrientation = (event: DeviceOrientationEvent): void => {
    if (event.alpha == null || event.beta == null || event.gamma == null) return;

    let alpha = event.alpha;
    const compass = (event as any).webkitCompassHeading;
    if (typeof compass === "number") {
      alpha = 360 - compass;
    } else if (!event.absolute) {
      // Angles relative to an arbitrary start direction can't be tied to north.
      return;
    }

    const screenAngle = MathUtils.degToRad(screen.orientation?.angle ?? 0);
    this.euler.set(MathUtils.degToRad(event.beta), MathUtils.degToRad(alpha), -MathUtils.degToRad(event.gamma), "YXZ");
    this.quaternion
      .setFromEuler(this.euler)
      .multiply(SCREEN_TO_CAMERA)
      .multiply(this.screenRotation.setFromAxisAngle(Z_AXIS, -screenAngle));
    this.hasReading = true;
  };
}
