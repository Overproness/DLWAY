// The dashboard editor keeps at least 30rem (480 px at 16 px) for its canvas. Widths are in rem. Its side panels sit beside the canvas while there is room for them too, and
// give way in a fixed order as the editor narrows: the palette and the field list share one rail, then Format/Filters opens over the
// canvas, then the rail does too.
import { describe, expect, it } from "vitest";
import { CANVAS_MIN, FIELDS_WIDTH, INSPECTOR_WIDTH, PALETTE_WIDTH, editorDock } from "@/components/studio/dashboard/editorDock";

describe("where the dashboard editor's side panels go", () => {
  it("is laid out as on a wide screen until the editor has been measured", () => {
    expect(editorDock(0, true)).toEqual({ left: "split", leftDocked: true, inspectorDocked: true });
  });

  it("keeps every panel beside the canvas while all of them and the canvas fit", () => {
    const all = PALETTE_WIDTH + FIELDS_WIDTH + INSPECTOR_WIDTH + CANVAS_MIN;
    expect(editorDock(all, true)).toEqual({ left: "split", leftDocked: true, inspectorDocked: true });
    expect(editorDock(90, true)).toEqual({ left: "split", leftDocked: true, inspectorDocked: true });
  });

  it("with a visual selected, gives way in order: one rail with tabs, then Format over the canvas, then the rail over it too", () => {
    expect(editorDock(69, true)).toEqual({ left: "tabs", leftDocked: true, inspectorDocked: true });
    expect(editorDock(FIELDS_WIDTH + INSPECTOR_WIDTH + CANVAS_MIN, true)).toEqual({ left: "tabs", leftDocked: true, inspectorDocked: true });
    expect(editorDock(56, true)).toEqual({ left: "tabs", leftDocked: true, inspectorDocked: false });
    expect(editorDock(47.5, true)).toEqual({ left: "tabs", leftDocked: true, inspectorDocked: false });
    expect(editorDock(35, true)).toEqual({ left: "tabs", leftDocked: false, inspectorDocked: false });
  });

  it("whatever the width, the canvas never gets less than its minimum from the panels that stay beside it", () => {
    for (let width = 18; width <= 100; width += 0.25) {
      for (const selected of [true, false]) {
        const dock = editorDock(width, selected);
        const left = !dock.leftDocked ? 0 : dock.left === "split" ? PALETTE_WIDTH + (selected ? FIELDS_WIDTH : 0) : selected ? FIELDS_WIDTH : PALETTE_WIDTH;
        const right = selected && dock.inspectorDocked ? INSPECTOR_WIDTH : 0;
        if (dock.leftDocked) expect(width - left - right).toBeGreaterThanOrEqual(CANVAS_MIN);
      }
    }
  });

  it("without a selection there is only the palette: beside the canvas while it fits, over it otherwise", () => {
    expect(editorDock(PALETTE_WIDTH + CANVAS_MIN, false)).toMatchObject({ leftDocked: true });
    expect(editorDock(PALETTE_WIDTH + CANVAS_MIN - 1, false)).toMatchObject({ leftDocked: false });
  });
});
