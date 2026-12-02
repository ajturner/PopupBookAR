/**
 * How features look depending on how far away they are, and which of them get
 * a label when there isn't room for all.
 */

/** Distances as written on labels: rounder the further away, so they don't flicker. */
export function distanceText(meters: number): string {
  if (meters < 10) return `${Math.max(1, Math.round(meters))} m`;
  if (meters < 100) return `${Math.round(meters / 5) * 5} m`;
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

const FULL_SIZE_WITHIN = 15;

/**
 * Marker size multiplier. True perspective makes anything past 50 m a speck;
 * holding size constant removes all sense of depth. This shrinks markers with
 * distance, but more gently than perspective would.
 */
export function markerScale(distance: number): number {
  return distance <= FULL_SIZE_WITHIN ? 1 : Math.pow(distance / FULL_SIZE_WITHIN, 0.55);
}

const SOLID_WITHIN = 30;
const FAINTEST = 0.4;

/** Markers fade with distance, down to a floor at `range` metres. */
export function markerOpacity(distance: number, range = 250): number {
  if (distance <= SOLID_WITHIN) return 1;
  const t = Math.min(1, (distance - SOLID_WITHIN) / Math.max(range - SOLID_WITHIN, 1));
  return 1 - (1 - FAINTEST) * t;
}

/** Labels are a little larger close up and smaller far away. */
export function labelScale(distance: number): number {
  if (distance <= 15) return 1.2;
  if (distance >= 120) return 0.85;
  return 1.2 - (0.35 * (distance - 15)) / 105;
}

export interface LabelCandidate<T> {
  item: T;
  /** Metres from the viewer. */
  distance: number;
  /** Centre of the label on screen, -1..1 across each axis. */
  x: number;
  y: number;
  /** Half the label's size on screen, in the same units. */
  halfWidth: number;
  halfHeight: number;
  /** Already showing: kept in preference, so labels don't flicker. */
  showing: boolean;
  /** Worth naming even when further away, e.g. events. */
  important: boolean;
}

/** Lower is better: near, in the middle of the view, already on screen. */
export function labelPriority(candidate: LabelCandidate<unknown>): number {
  const offCentre = Math.hypot(candidate.x, candidate.y);
  let score = candidate.distance * (1 + 1.5 * offCentre);
  if (candidate.showing) score *= 0.75;
  if (candidate.important) score *= 0.4;
  return score;
}

export interface PlacedLabel<T> {
  item: T;
  /** Rows the label is raised above its marker to clear a neighbour. */
  lift: number;
}

/** Labels sit this many label-heights apart when stacked. */
export const LABEL_ROW = 1.2;

/**
 * Pick the labels to show: the best first. One that would cover a label
 * already chosen is raised a row or two; if it still doesn't fit, it's skipped.
 */
export function chooseLabels<T>(candidates: LabelCandidate<T>[], limit: number, rows = 3): PlacedLabel<T>[] {
  const placed: Array<{ x: number; y: number; halfWidth: number; halfHeight: number }> = [];
  const chosen: PlacedLabel<T>[] = [];
  const ranked = [...candidates].sort((a, b) => labelPriority(a) - labelPriority(b));
  for (const candidate of ranked) {
    if (chosen.length >= limit) break;
    for (let lift = 0; lift < rows; lift++) {
      const y = candidate.y + lift * LABEL_ROW * 2 * candidate.halfHeight;
      const overlaps = placed.some(
        (other) => Math.abs(candidate.x - other.x) < candidate.halfWidth + other.halfWidth && Math.abs(y - other.y) < candidate.halfHeight + other.halfHeight,
      );
      if (overlaps) continue;
      placed.push({ x: candidate.x, y, halfWidth: candidate.halfWidth, halfHeight: candidate.halfHeight });
      chosen.push({ item: candidate.item, lift });
      break;
    }
  }
  return chosen;
}
