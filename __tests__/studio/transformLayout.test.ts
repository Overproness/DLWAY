// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Splitter, clampSize } from "@/components/studio/datahub/transform/Splitter";
import { parseLayout, stringifyLayout } from "@/components/studio/datahub/transform/transformLayout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the Transform window's remembered layout", () => {
  it("reads back the sizes that were stored", () => {
    expect(parseLayout(stringifyLayout({ left: 300, right: 280.4, steps: 120, code: 90 }))).toEqual({ left: 300, right: 280, steps: 120, code: 90 });
  });

  it("stores only the panels that have a size of their own", () => {
    expect(stringifyLayout({ left: 300, right: undefined })).toBe('{"left":300}');
    expect(stringifyLayout({})).toBe("{}");
  });

  it("ignores anything that is not a size a panel could have", () => {
    expect(parseLayout(null)).toEqual({});
    expect(parseLayout("")).toEqual({});
    expect(parseLayout("not json")).toEqual({});
    expect(parseLayout('"text"')).toEqual({});
    expect(parseLayout('{"left":"wide","right":-5,"steps":0,"code":99999,"extra":12}')).toEqual({});
    expect(parseLayout('{"left":240,"extra":12}')).toEqual({ left: 240 });
  });
});

describe("clampSize", () => {
  it("keeps a size between the smallest and the largest, and whole", () => {
    expect(clampSize(50, 100, 400)).toBe(100);
    expect(clampSize(900, 100, 400)).toBe(400);
    expect(clampSize(250.6, 100, 400)).toBe(251);
  });

  it("never goes below the smallest, even when the room left is smaller than that", () => {
    expect(clampSize(300, 100, 40)).toBe(100);
  });
});

describe("Splitter", () => {
  let root: Root;
  let container: HTMLDivElement;
  let size: number;
  let resets: number;

  const mount = (props: { orientation: "vertical" | "horizontal"; invert?: boolean; max?: number }) => {
    act(() =>
      root.render(
        createElement(Splitter, {
          orientation: props.orientation,
          label: "Resize the panel",
          invert: props.invert,
          getSize: () => size,
          onSize: (next: number) => {
            size = next;
          },
          min: 100,
          max: () => props.max ?? 400,
          onReset: () => {
            resets++;
          },
        }),
      ),
    );
    return container.querySelector('[role="separator"]') as HTMLElement;
  };
  const pointer = (el: HTMLElement, type: string, x: number, y: number) =>
    act(() => {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
      Object.defineProperty(event, "pointerId", { value: 1 });
      el.dispatchEvent(event);
    });
  const key = (el: HTMLElement, name: string, shiftKey = false) => act(() => void el.dispatchEvent(new KeyboardEvent("keydown", { key: name, shiftKey, bubbles: true })));

  beforeEach(() => {
    size = 200;
    resets = 0;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("is a labelled separator that the keyboard can reach", () => {
    const bar = mount({ orientation: "vertical" });
    expect(bar.getAttribute("aria-orientation")).toBe("vertical");
    expect(bar.getAttribute("aria-label")).toBe("Resize the panel");
    expect(bar.tabIndex).toBe(0);
  });

  it("dragging an upright bar to the right makes the panel before it wider", () => {
    const bar = mount({ orientation: "vertical" });
    pointer(bar, "pointerdown", 500, 10);
    pointer(bar, "pointermove", 560, 10);
    expect(size).toBe(260);
    pointer(bar, "pointerup", 560, 10);
    pointer(bar, "pointermove", 700, 10);
    expect(size).toBe(260); // not dragging any more
  });

  it("dragging toward the start makes a panel after the bar larger (inverted)", () => {
    const bar = mount({ orientation: "vertical", invert: true });
    pointer(bar, "pointerdown", 500, 10);
    pointer(bar, "pointermove", 450, 10);
    expect(size).toBe(250);
  });

  it("a horizontal bar changes a height, and keeps it between the limits", () => {
    const bar = mount({ orientation: "horizontal", invert: true, max: 320 });
    pointer(bar, "pointerdown", 10, 500);
    pointer(bar, "pointermove", 10, 100); // drags 400px up
    expect(size).toBe(320);
    pointer(bar, "pointermove", 10, 900); // 400px down
    expect(size).toBe(100);
  });

  it("the arrow keys resize, Shift in bigger steps, Home and End to the limits", () => {
    const bar = mount({ orientation: "vertical" });
    key(bar, "ArrowRight");
    expect(size).toBe(216);
    key(bar, "ArrowLeft", true);
    expect(size).toBe(152);
    key(bar, "End");
    expect(size).toBe(400);
    key(bar, "Home");
    expect(size).toBe(100);
  });

  it("a double-click or Enter puts the panel back to automatic", () => {
    const bar = mount({ orientation: "vertical" });
    act(() => void bar.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    key(bar, "Enter");
    expect(resets).toBe(2);
  });
});
