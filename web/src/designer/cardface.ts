/** Draws the printed face of a card: title, marker, and what it costs and gives. */
import { CARD_HEIGHT, CARD_WIDTH, INDICATORS, MARKER_SIZE, formatCost, type DeckCard } from "./deck";
import { markerBits } from "./tracker";

/** Marker centre as a fraction of the card's height from the top. */
export const MARKER_CENTER_Y = 0.5;

export function drawCardFace(canvas: HTMLCanvasElement, card: DeckCard, pixelsPerMetre: number): void {
  const w = Math.round(CARD_WIDTH * pixelsPerMetre);
  const h = Math.round(CARD_HEIGHT * pixelsPerMetre);
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const unit = w / 63; // One millimetre.
  const color = card.type?.color ?? "#00734c";

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);

  // Title band.
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, 13 * unit);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${5.2 * unit}px system-ui, sans-serif`;
  // The cost sits at the right; the title is squeezed if needed so they never collide.
  const cost = card.type ? formatCost(card.type.cost) : "";
  const costWidth = cost ? ctx.measureText(cost).width + 3 * unit : 0;
  ctx.fillText(card.type?.title ?? "Park site", 4 * unit, 6.8 * unit, w - 8 * unit - costWidth);
  if (cost) {
    ctx.textAlign = "right";
    ctx.fillText(cost, w - 4 * unit, 6.8 * unit);
    ctx.textAlign = "left";
  }

  // Marker: a black square holding a grid of bits, with white space around it.
  const bits = markerBits(card.markerId);
  const cells = bits.length + 2;
  const size = MARKER_SIZE * pixelsPerMetre;
  const cell = size / cells;
  const left = (w - size) / 2;
  const top = h * MARKER_CENTER_Y - size / 2;
  ctx.fillStyle = "#000000";
  ctx.fillRect(left, top, size, size);
  ctx.fillStyle = "#ffffff";
  bits.forEach((row, y) =>
    row.forEach((bit, x) => {
      // Overdraw slightly so no hairline gaps appear between white cells.
      if (bit) ctx.fillRect(left + (x + 1) * cell - 0.5, top + (y + 1) * cell - 0.5, cell + 1, cell + 1);
    }),
  );

  // Footer: description and effects.
  ctx.fillStyle = "#1f2933";
  ctx.font = `500 ${3.6 * unit}px system-ui, sans-serif`;
  ctx.fillText(card.type?.description ?? "Place first. Your design is built around it.", 4 * unit, h - 12.5 * unit, w - 8 * unit);
  if (card.type) {
    const effects = INDICATORS.filter((i) => card.type!.effects[i.id]).map((i) => `${i.label} +${card.type!.effects[i.id]}`);
    ctx.fillStyle = color;
    ctx.font = `700 ${3.6 * unit}px system-ui, sans-serif`;
    ctx.fillText(effects.join("   "), 4 * unit, h - 6 * unit, w - 8 * unit);
  }

  ctx.strokeStyle = "#c5ccd3";
  ctx.lineWidth = Math.max(1, unit * 0.3);
  ctx.strokeRect(0, 0, w, h);
}
