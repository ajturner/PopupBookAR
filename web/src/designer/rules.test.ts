import { describe, expect, it } from "vitest";
import { cardTypeForMarker, fullDeck, markerIdFor, SITE_MARKER_ID } from "./deck";
import { evaluate, type Placement } from "./rules";

const place = (type: Placement["type"], x: number, z = 0, copy = 0): Placement => ({
  markerId: markerIdFor(type, copy),
  type,
  x,
  z,
});

describe("evaluate", () => {
  it("scores an empty table as zero", () => {
    const result = evaluate([]);
    expect(result.spent).toBe(0);
    expect(result.score).toBe(0);
    expect(result.notes).toEqual([]);
  });

  it("adds up cost and each card's own contribution", () => {
    const result = evaluate([place("trees", 0), place("playground", 1)]);
    expect(result.spent).toBe(140_000);
    expect(result.indicators).toMatchObject({ nature: 3, comfort: 1, play: 4, community: 1 });
    expect(result.notes).toEqual([]);
  });

  it("rewards good neighbours only when the cards are close", () => {
    const apart = evaluate([place("trees", 0), place("benches", 0.5)]);
    const together = evaluate([place("trees", 0), place("benches", 0.08)]);
    expect(apart.indicators.comfort).toBe(3);
    expect(together.indicators.comfort).toBe(5);
    expect(together.notes.map((n) => n.reason)).toEqual(["Shaded seating"]);
  });

  it("penalises conflicts whichever order the cards were seen in", () => {
    const result = evaluate([place("playground", 0), place("pond", 0.1)]);
    expect(result.indicators.play).toBe(2);
    expect(result.notes[0]).toMatchObject({ reason: "Open water beside small children", negative: true });
    expect(evaluate([place("pond", 0.1), place("playground", 0)]).indicators.play).toBe(2);
  });

  it("applies a rule once per neighbouring pair", () => {
    const result = evaluate([place("trees", 0, 0, 0), place("trees", 0.2, 0, 1), place("benches", 0.1)]);
    expect(result.notes).toHaveLength(2);
    expect(result.indicators.comfort).toBe(1 + 1 + 2 + 2 + 2);
  });

  it("never lets an indicator go below zero", () => {
    // Neither card adds comfort, and putting them together takes two away.
    const result = evaluate([place("dogpark", 0), place("playground", 0.05)]);
    expect(result.indicators.comfort).toBe(0);
  });

  it("flags a design that costs more than the budget", () => {
    const result = evaluate([place("playground", 0), place("court", 1), place("pond", 2)], 250_000);
    expect(result.spent).toBe(310_000);
    expect(result.overBudget).toBe(true);
  });

  it("caps each indicator's share of the score at its target", () => {
    const manyTrees = Array.from({ length: 6 }, (_, i) => place("trees", i, 0, i));
    const result = evaluate(manyTrees);
    expect(result.indicators.nature).toBe(18);
    // Nature is fully met (1.0) and comfort is 6 of 8 (0.75), out of five indicators.
    expect(result.score).toBe(35);
  });
});

describe("deck", () => {
  it("maps marker ids to card types and back", () => {
    expect(cardTypeForMarker(markerIdFor("pond", 0))?.id).toBe("pond");
    expect(cardTypeForMarker(markerIdFor("lights", 9))?.id).toBe("lights");
    expect(cardTypeForMarker(SITE_MARKER_ID)).toBeNull();
  });

  it("gives every printed card a unique marker", () => {
    const ids = fullDeck().map((card) => card.markerId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe(SITE_MARKER_ID);
  });
});
