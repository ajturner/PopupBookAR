import { describe, expect, it } from "vitest";
import { arrangeByCount, eachLimited } from "./nearby";

describe("arrangeByCount", () => {
  it("puts layers with the most nearby first and separates empty and unchecked ones", () => {
    const result = arrangeByCount([
      { item: "wards", count: 1 },
      { item: "private", count: null },
      { item: "trees", count: 199 },
      { item: "marinas", count: 0 },
      { item: "permits", count: 12 },
    ]);
    expect(result.nearby.map((c) => c.item)).toEqual(["trees", "permits", "wards"]);
    expect(result.unknown.map((c) => c.item)).toEqual(["private"]);
    expect(result.empty.map((c) => c.item)).toEqual(["marinas"]);
  });
});

describe("eachLimited", () => {
  it("visits every item without exceeding the limit at once", async () => {
    let running = 0;
    let peak = 0;
    const visited: number[] = [];
    await eachLimited([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
      peak = Math.max(peak, ++running);
      await new Promise((resolve) => setTimeout(resolve, 2));
      visited.push(item);
      running--;
    });
    expect(visited.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(peak).toBe(3);
  });

  it("handles an empty list", async () => {
    await expect(eachLimited([], 3, async () => {})).resolves.toBeUndefined();
  });
});
