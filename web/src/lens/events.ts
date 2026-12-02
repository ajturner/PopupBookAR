/** Upcoming public events from ArcGIS Hub that take place near the viewer. */
import { boundsAround, distanceMeters, type LatLon } from "../shared/geo";
import type { LensFeature } from "./layers";

export const EVENTS_LAYER_ID = "hub-events";
export const EVENTS_RADIUS = 3000;
const EVENT_COLOR = "#7048e8";

export interface HubEvent {
  id: string;
  title: string;
  start: Date;
  place: string;
  summary: string;
  position: LatLon;
  /** How many later dates the same event has at the same place. */
  repeats: number;
}

/**
 * Turn raw API items into events to show: only ones with a real location
 * within range, soonest first, with a recurring series collapsed to its next date.
 */
export function toEvents(items: any[], center: LatLon, radius = EVENTS_RADIUS): HubEvent[] {
  const bySeries = new Map<string, HubEvent>();
  const sorted = [...items].sort((a, b) => String(a.startDateTime).localeCompare(String(b.startDateTime)));
  for (const item of sorted) {
    const point = item.location?.geometries?.find((g: any) => g?.type === "point" && Number.isFinite(g.x) && Number.isFinite(g.y));
    const start = new Date(item.startDateTime);
    if (!point || Number.isNaN(start.getTime())) continue;
    const position = { lat: point.y, lon: point.x };
    if (distanceMeters(position, center) > radius) continue;

    const series = `${item.title}|${position.lat.toFixed(4)}|${position.lon.toFixed(4)}`;
    const existing = bySeries.get(series);
    if (existing) {
      existing.repeats++;
      continue;
    }
    bySeries.set(series, {
      id: String(item.id),
      title: String(item.title ?? "Event"),
      start,
      place: String(item.location?.placeName ?? "").trim(),
      summary: String(item.summary ?? "").trim(),
      position,
      repeats: 0,
    });
  }
  return [...bySeries.values()];
}

export async function searchEventsNear(center: LatLon, signal?: AbortSignal): Promise<HubEvent[]> {
  const [xmin, ymin, xmax, ymax] = boundsAround(center, EVENTS_RADIUS);
  const response = await fetch("https://hub.arcgis.com/api/events/v1/events/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      num: 100,
      geometry: { xmin, ymin, xmax, ymax, spatialReference: { wkid: 4326 } },
      include: ["location"],
      startDateTimeAfter: new Date().toISOString(),
      sortBy: "startDateTime",
      sortOrder: "asc",
    }),
    signal,
  });
  if (!response.ok) throw new Error(`Hub events search failed (${response.status})`);
  return toEvents((await response.json()).items ?? [], center);
}

function when(event: HubEvent): string {
  return event.start.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Events as things the lens can draw and describe. */
export function eventFeatures(events: HubEvent[]): LensFeature[] {
  return events.map((event) => ({
    key: `${EVENTS_LAYER_ID}:${event.id}`,
    layerId: EVENTS_LAYER_ID,
    objectId: event.id,
    label: event.title,
    kind: "point",
    shape: "event",
    position: event.position,
    paths: [],
    color: EVENT_COLOR,
    subtitle: "Event from ArcGIS Hub",
    details: [
      { name: "When", value: event.repeats > 0 ? `${when(event)}, and ${event.repeats} more date${event.repeats === 1 ? "" : "s"}` : when(event) },
      ...(event.place ? [{ name: "Where", value: event.place }] : []),
      ...(event.summary ? [{ name: "About", value: event.summary }] : []),
    ],
  }));
}
