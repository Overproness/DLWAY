import { describe, expect, it } from "vitest";
import { fitItems, type FitInput } from "../../components/studio/shell/fit";

const GAP = 8;
const MORE = 28;

// A header like the Model Builder's: the name and Train never give way.
const items: FitInput[] = [
  { id: "name", priority: 95, full: 160 },
  { id: "training", priority: 50, full: 90, compact: 30, menu: true },
  { id: "json", priority: 40, full: 70, compact: 30, menu: true },
  { id: "status", priority: 10, full: 120, compact: 30, drop: true },
  { id: "train", priority: 100, full: 80 },
];
const fullWidth = 160 + 90 + 70 + 120 + 80 + 4 * GAP;

describe("fitItems", () => {
  it("keeps every item in full when there is room", () => {
    expect(fitItems(items, fullWidth, GAP, MORE)).toEqual({ name: "full", training: "full", json: "full", status: "full", train: "full" });
  });

  it("compacts the lowest priority first", () => {
    const modes = fitItems(items, fullWidth - 50, GAP, MORE);
    expect(modes.status).toBe("compact");
    expect(modes.json).toBe("full");
    expect(modes.training).toBe("full");
  });

  it("compacts everything that can be compacted before moving anything to the menu", () => {
    const compacted = 160 + 30 + 30 + 30 + 80 + 4 * GAP;
    const modes = fitItems(items, compacted, GAP, MORE);
    expect(modes).toEqual({ name: "full", training: "compact", json: "compact", status: "compact", train: "full" });
  });

  it("then drops or moves items to the menu, lowest priority first, and counts the More button", () => {
    const modes = fitItems(items, 160 + 30 + 80 + 2 * GAP + 1, GAP, MORE);
    expect(modes.status).toBe("hidden");
    expect(modes.json).toBe("menu");
    // name + training + More + train = 160 + 30 + 28 + 80 + 3 gaps = 322 > 287, so training goes too.
    expect(modes.training).toBe("menu");
    expect(modes.name).toBe("full");
    expect(modes.train).toBe("full");
  });

  it("never removes an item that has neither a menu entry nor permission to be dropped", () => {
    const modes = fitItems(items, 10, GAP, MORE);
    expect(modes.name).toBe("full");
    expect(modes.train).toBe("full");
  });

  it("among equal priorities, the later item gives way first", () => {
    const pair: FitInput[] = [
      { id: "a", priority: 1, full: 100, menu: true },
      { id: "b", priority: 1, full: 100, menu: true },
    ];
    expect(fitItems(pair, 150, 0, 20)).toEqual({ a: "full", b: "menu" });
  });
});
