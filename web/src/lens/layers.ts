/**
 * Loads features around the viewer from an ArcGIS feature layer.
 * The layer describes itself (geometry type, id field, display field, renderer),
 * so nothing about a layer needs to be configured by hand.
 */
import FeatureLayer from "@arcgis/core/layers/FeatureLayer.js";
import Point from "@arcgis/core/geometry/Point.js";
import type Graphic from "@arcgis/core/Graphic.js";
import * as centroidOperator from "@arcgis/core/geometry/operators/centroidOperator.js";
import { getDisplayedColor } from "@arcgis/core/symbols/support/symbolUtils.js";
import type { LatLon } from "../shared/geo";
import type { FieldType } from "./link";

const PAGE_SIZE = 500;
const MAX_FEATURES = 1500;

/** Colours assigned to layers whose own symbol colour can't be read. */
/** Bright gold: what a link is about stands out from every publisher color. */
const HIGHLIGHT = "#ffd43b";

const PALETTE = ["#2f9e44", "#e03131", "#1971c2", "#f08c00", "#9c36b5", "#0c8599", "#d6336c", "#5f3dc4"];

export type FeatureKind = "point" | "line" | "polygon";

export interface LensFeature {
  /** Unique across layers: `${layerId}:${objectId}`. */
  key: string;
  layerId: string;
  objectId: number | string;
  label: string;
  kind: FeatureKind;
  /** Where the marker and label go. */
  position: LatLon;
  /** Vertices for lines and polygon outlines. */
  paths: LatLon[][];
  color: string;
  /** The link's subject: drawn in the highlight color and named first. */
  emphasis?: boolean;
  /** Marker style; pins unless stated. */
  shape?: "pin" | "event";
  /** Shown under the name when the feature is opened, in place of its layer's name. */
  subtitle?: string;
  /** Facts to show when opened. Features without these fetch their attributes from the layer. */
  details?: Array<{ name: string; value: string }>;
}

export interface LayerSeed {
  id: string;
  title: string;
  source: string;
  url: string;
  /** Overrides the layer's own display field when that is unhelpful. */
  labelField?: string;
  /** Search radius in metres. Polygons such as wards need a wider net. */
  radius?: number;
}

function toCss(color: { r: number; g: number; b: number } | null | undefined): string | null {
  return color ? `rgb(${color.r}, ${color.g}, ${color.b})` : null;
}

export class LensLayer {
  readonly layer: FeatureLayer;
  readonly id: string;
  readonly title: string;
  readonly source: string;
  readonly radius: number;
  private readonly fallbackColor: string;
  private labelField: string | null;
  /** From a link's filters: only features matching this are drawn. */
  filterWhere: string | null = null;
  /** From a link's subject: features matching this are highlighted. */
  highlightWhere: string | null = null;

  constructor(seed: LayerSeed, index: number) {
    this.id = seed.id;
    this.title = seed.title;
    this.source = seed.source;
    this.radius = seed.radius ?? 250;
    this.labelField = seed.labelField ?? null;
    this.fallbackColor = PALETTE[index % PALETTE.length];
    this.layer = new FeatureLayer({ url: seed.url, title: seed.title, outFields: ["*"] });
  }

  get kind(): FeatureKind {
    switch (this.layer.geometryType) {
      case "polyline":
        return "line";
      case "polygon":
        return "polygon";
      default:
        return "point";
    }
  }

  async load(): Promise<void> {
    await this.layer.load();
    const fieldNames = new Set(this.layer.fields.map((f) => f.name));
    if (!this.labelField || !fieldNames.has(this.labelField)) {
      const display = this.layer.displayField;
      // Fall back to the first text field, which is usually a name or type.
      const firstText = this.layer.fields.find((f) => f.type === "string")?.name;
      this.labelField = (display && fieldNames.has(display) ? display : firstText) ?? null;
    }
  }

  get labelFieldName(): string | null {
    return this.labelField;
  }

  /** The layer's fields and what each holds, once loaded. */
  fieldTypes(): Map<string, FieldType> {
    const types = new Map<string, FieldType>();
    for (const field of this.layer.fields ?? []) {
      const t = field.type;
      types.set(
        field.name,
        t === "string" ? "string" : t === "date" || t === "date-only" || t === "timestamp-offset" ? "date"
          : ["double", "single", "integer", "small-integer", "big-integer", "long"].includes(t) ? "number" : "other",
      );
    }
    return types;
  }

  /** One attribute of one feature, for building links. */
  async valueOf(objectId: number | string, field: string): Promise<unknown> {
    const query = this.layer.createQuery();
    query.objectIds = [objectId as number];
    query.outFields = [field];
    query.returnGeometry = false;
    const result = await this.layer.queryFeatures(query);
    return result.features[0]?.attributes?.[field];
  }

  private whereClause(extra?: string | null): string {
    const parts = [this.layer.definitionExpression, this.filterWhere, extra].filter((p): p is string => Boolean(p));
    return parts.length ? parts.map((p) => (parts.length > 1 ? `(${p})` : p)).join(" AND ") : "1=1";
  }

  /** Features within this layer's radius of `center`, paged up to a safe cap. */
  async queryAround(center: LatLon): Promise<LensFeature[]> {
    const oidField = this.layer.objectIdField;
    const query = this.layer.createQuery();
    query.where = this.whereClause();
    query.geometry = new Point({ longitude: center.lon, latitude: center.lat, spatialReference: { wkid: 4326 } });
    query.distance = this.radius;
    query.units = "meters";
    query.spatialRelationship = "intersects";
    query.outFields = this.labelField ? [oidField, this.labelField] : [oidField];
    query.returnGeometry = true;
    query.outSpatialReference = { wkid: 4326 } as any;
    // Half-metre generalisation keeps outlines light without visibly moving them.
    if (this.kind !== "point") query.maxAllowableOffset = 0.000005;
    query.num = PAGE_SIZE;

    const features: LensFeature[] = [];
    for (let start = 0; start < MAX_FEATURES; start += PAGE_SIZE) {
      query.start = start;
      const page = await this.layer.queryFeatures(query);
      for (const graphic of page.features) {
        const feature = await this.toFeature(graphic, oidField);
        if (feature) features.push(feature);
      }
      if (!page.exceededTransferLimit || page.features.length === 0) break;
    }
    if (this.highlightWhere && features.length) {
      try {
        const highlight = query.clone();
        highlight.where = this.whereClause(this.highlightWhere);
        const ids = new Set(await this.layer.queryObjectIds(highlight));
        for (const feature of features) {
          if (ids.has(feature.objectId as number)) {
            feature.emphasis = true;
            feature.color = HIGHLIGHT;
          }
        }
      } catch (error) {
        console.warn(`Could not highlight in ${this.title}`, error);
      }
    }
    return features;
  }

  /** Full attribute record for one feature, fetched only when someone asks for it. */
  async attributesFor(objectId: number | string): Promise<Array<{ name: string; value: string }>> {
    const query = this.layer.createQuery();
    query.objectIds = [objectId as number];
    query.outFields = ["*"];
    query.returnGeometry = false;
    const result = await this.layer.queryFeatures(query);
    const attributes = result.features[0]?.attributes ?? {};
    return this.layer.fields
      .filter((field) => attributes[field.name] != null && attributes[field.name] !== "")
      .map((field) => ({
        name: field.alias || field.name,
        value: field.type === "date" ? new Date(attributes[field.name]).toLocaleDateString() : String(attributes[field.name]),
      }));
  }

  private async toFeature(graphic: Graphic, oidField: string): Promise<LensFeature | null> {
    const geometry = graphic.geometry;
    if (!geometry) return null;

    let position: LatLon | null = null;
    let paths: LatLon[][] = [];
    if (geometry.type === "point") {
      position = { lat: geometry.latitude ?? geometry.y, lon: geometry.longitude ?? geometry.x };
    } else if (geometry.type === "polygon") {
      const centroid = centroidOperator.execute(geometry);
      if (centroid) position = { lat: centroid.y, lon: centroid.x };
      paths = geometry.rings.map((ring) => ring.map(([lon, lat]) => ({ lat, lon })));
    } else if (geometry.type === "polyline") {
      const middle = geometry.paths[0]?.[Math.floor((geometry.paths[0]?.length ?? 0) / 2)];
      if (middle) position = { lat: middle[1], lon: middle[0] };
      paths = geometry.paths.map((path) => path.map(([lon, lat]) => ({ lat, lon })));
    }
    if (!position || !Number.isFinite(position.lat) || !Number.isFinite(position.lon)) return null;

    const objectId = graphic.attributes?.[oidField];
    const rawLabel = this.labelField ? graphic.attributes?.[this.labelField] : null;
    return {
      key: `${this.id}:${objectId}`,
      layerId: this.id,
      objectId,
      label: rawLabel != null && String(rawLabel).trim() !== "" ? String(rawLabel) : this.title,
      kind: this.kind,
      position,
      paths,
      color: await this.colorFor(graphic),
    };
  }

  private simpleColor: string | null | undefined;

  /** Use the publisher's own symbol colour so the lens matches their maps. */
  private async colorFor(graphic: Graphic): Promise<string> {
    const renderer = this.layer.renderer;
    if (renderer?.type === "simple") {
      if (this.simpleColor === undefined) this.simpleColor = toCss((renderer as any).symbol?.color);
      return this.simpleColor ?? this.fallbackColor;
    }
    try {
      return toCss(await getDisplayedColor(graphic)) ?? this.fallbackColor;
    } catch {
      return this.fallbackColor;
    }
  }
}
