import "@esri/calcite-components/components/calcite-button";
import { drawCardFace } from "../designer/cardface";
import { fullDeck } from "../designer/deck";

/** 300 dots per inch. */
const PRINT_RESOLUTION = 300 / 0.0254;

const deck = document.getElementById("deck")!;
for (const card of fullDeck()) {
  const canvas = document.createElement("canvas");
  drawCardFace(canvas, card, PRINT_RESOLUTION);
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", card.type ? `${card.type.title} card` : "Park site card");
  deck.append(canvas);
}

document.getElementById("print")!.addEventListener("click", () => window.print());
