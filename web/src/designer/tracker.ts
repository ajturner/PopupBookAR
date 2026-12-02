/** Finds card markers in a camera frame. */
import type { Corner } from "./pose";
// js-aruco2 is written as classic scripts that attach their API to `this`,
// which bundlers don't translate reliably. Its two source files are loaded as
// text and run against a private scope instead of the global object.
import cvSource from "js-aruco2/src/cv.js?raw";
import arucoSource from "js-aruco2/src/aruco.js?raw";

const library: any = {};
new Function(cvSource).call(library);
new Function("require", arucoSource).call(library, () => library);
const AR = library.AR;
const DICTIONARY = "ARUCO_MIP_36h12";

export interface DetectedMarker {
  id: number;
  /** Marker's own top-left, top-right, bottom-right, bottom-left, in image pixels. */
  corners: Corner[];
}

let dictionary: any;

/** The marker's pattern as rows of bits (1 is white), excluding its black border. */
export function markerBits(id: number): number[][] {
  dictionary ??= new AR.Dictionary(DICTIONARY);
  const code: string | undefined = dictionary.codeList[id];
  if (!code) throw new Error(`Marker ${id} is not in the ${DICTIONARY} dictionary`);
  const side = Math.sqrt(code.length);
  return Array.from({ length: side }, (_, y) => Array.from({ length: side }, (_, x) => Number(code[y * side + x])));
}

export class MarkerTracker {
  // The library's default tolerance (12 wrong bits of 36) reads table clutter
  // and partly hidden cards as valid markers. A strict match avoids phantom cards.
  private readonly detector = new AR.Detector({ dictionaryName: DICTIONARY, maxHammingDistance: 2 });

  /** @param validIds Markers that exist in the deck; anything else is ignored. */
  constructor(private readonly validIds: Set<number>) {}

  detect(image: ImageData): DetectedMarker[] {
    const markers: Array<{ id: number; corners: Corner[] }> = this.detector.detect(image);
    // The same id can only be one physical card; keep the first sighting.
    const seen = new Set<number>();
    return markers.filter((marker) => this.validIds.has(marker.id) && !seen.has(marker.id) && seen.add(marker.id));
  }
}
