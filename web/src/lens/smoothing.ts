/**
 * Steadying noisy sensors. A phone's compass wobbles by a few degrees and its
 * GPS wanders by a few metres even when held still; drawn directly, that makes
 * everything in the lens shake.
 */
import { distanceMeters, type LatLon } from "../shared/geo";

/** How far to move toward a new value after `dt` seconds, for a filter that settles in about `timeConstant` seconds. */
export function blend(dt: number, timeConstant: number): number {
  if (timeConstant <= 0) return 1;
  return 1 - Math.exp(-Math.max(dt, 0) / timeConstant);
}

const STILL_ANGLE = 2;
const TURNING_ANGLE = 15;
const STILL_TIME = 0.4;
const TURNING_TIME = 0.06;

/**
 * Blend for an orientation that is `angle` degrees from where the sensor says
 * it should be. Small differences are mostly noise and are followed slowly;
 * large ones mean the phone is really turning and are followed at once.
 */
export function orientationBlend(angle: number, dt: number): number {
  const t = Math.min(Math.max((angle - STILL_ANGLE) / (TURNING_ANGLE - STILL_ANGLE), 0), 1);
  return blend(dt, STILL_TIME + (TURNING_TIME - STILL_TIME) * t);
}

/**
 * A running average of an angle in radians, which can't be averaged like an
 * ordinary number because it wraps around. The first samples count fully so
 * it starts out right, then it settles into a slow average.
 */
export class AngleAverage {
  private x = 0;
  private y = 0;
  private seconds = 0;

  constructor(private readonly timeConstant: number) {}

  get ready(): boolean {
    return this.seconds > 0;
  }

  get value(): number {
    return Math.atan2(this.y, this.x);
  }

  add(angle: number, dt: number): number {
    this.seconds += Math.max(dt, 1e-3);
    // Behaves as a plain mean until it has seen a time constant's worth of samples.
    const weight = Math.max(blend(dt, this.timeConstant), Math.min(1, Math.max(dt, 1e-3) / this.seconds));
    this.x += (Math.cos(angle) - this.x) * weight;
    this.y += (Math.sin(angle) - this.y) * weight;
    return this.value;
  }

  reset(): void {
    this.x = this.y = this.seconds = 0;
  }
}

/**
 * Steadies location fixes. A fix that lands within its own margin of error of
 * where we already think we are barely moves us; one clearly outside it does.
 */
export class PositionFilter {
  private current: LatLon | null = null;

  update(fix: LatLon & { accuracy: number }): LatLon {
    if (!this.current) return (this.current = { lat: fix.lat, lon: fix.lon });
    const moved = distanceMeters(this.current, fix);
    const noise = Math.max(3, fix.accuracy * 0.6);
    const weight = moved <= noise ? 0.08 : Math.min(0.7, moved / (moved + noise));
    this.current = {
      lat: this.current.lat + (fix.lat - this.current.lat) * weight,
      lon: this.current.lon + (fix.lon - this.current.lon) * weight,
    };
    return this.current;
  }

  reset(): void {
    this.current = null;
  }
}
