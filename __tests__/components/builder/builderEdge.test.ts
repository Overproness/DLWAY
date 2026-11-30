// @vitest-environment jsdom
// What a connection shows of the shape engine: its shape on hover, red or amber and dashed when something is wrong, and a mark that says why and applies a fix.
// React Flow's own pieces are stood in for (it needs a laid-out canvas); what is tested is BuilderEdge's drawing and its fix buttons.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BuilderEdgeData } from "@/components/studio/builder/BuilderEdge";

vi.mock("@xyflow/react", () => ({
  BaseEdge: ({ style }: { style: Record<string, unknown> }) => createElement("path", { "data-testid": "edge", "data-stroke": String(style.stroke), "data-dash": String(style.strokeDasharray ?? "") }),
  EdgeLabelRenderer: ({ children }: { children: unknown }) => createElement("div", { "data-testid": "labels" }, children as never),
  getBezierPath: () => ["M0,0 L10,10", 5, 5],
}));

const { BuilderEdge } = await import("@/components/studio/builder/BuilderEdge");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
const noop = () => {};
const props = (data: BuilderEdgeData) => ({ id: "c1", data, sourceX: 0, sourceY: 0, targetX: 100, targetY: 200, sourcePosition: "bottom", targetPosition: "top", selected: false, markerEnd: undefined }) as never;
const mount = async (data: BuilderEdgeData) => act(async () => root.render(createElement(BuilderEdge, props(data))));
const edge = () => host.querySelector<SVGPathElement>("[data-testid=edge]")!;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = "";
});

describe("a connection", () => {
  it("draws in the usual colour with no shape until it is hovered, unless every shape is asked for", async () => {
    await mount({ editable: true, onDelete: noop, onInsert: noop, info: { shape: "13×13×32", issues: [] } });
    expect(edge().dataset.stroke).toContain("--primary");
    expect(host.textContent).not.toContain("13×13×32");
    await mount({ editable: true, onDelete: noop, onInsert: noop, showShapes: true, info: { shape: "13×13×32", issues: [] } });
    expect(host.textContent).toContain("13×13×32");
  });

  it("turns red and dashed for an error, says its shape, and has a mark that names the problem", async () => {
    await mount({
      editable: true,
      onDelete: noop,
      onInsert: noop,
      info: { shape: "7×7×64", severity: "error", issues: [{ id: "E6:out:c1", severity: "error", message: "The model ends in 7 × 7 × 10 numbers per example, but target “label” needs 10.", fixes: [] }] },
    });
    expect(edge().dataset.stroke).toBe("var(--hub-danger)");
    expect(edge().dataset.dash).toBe("6 4");
    expect(host.textContent).toContain("7×7×64");
    const mark = host.querySelector<HTMLButtonElement>("button[aria-label^='A problem with this connection']")!;
    expect(mark.getAttribute("aria-label")).toContain("target “label” needs 10");
  });

  it("is amber and solid for a warning", async () => {
    await mount({ editable: true, onDelete: noop, onInsert: noop, info: { shape: "7×7×64", severity: "warning", issues: [{ id: "E2:d1:c1", severity: "warning", message: "Dense 1 gets a grid.", fixes: [] }] } });
    expect(edge().dataset.stroke).toBe("var(--hub-warn)");
    expect(edge().dataset.dash).toBe("");
  });

  it("opens the problem, with its fixes, and applies the one pressed", async () => {
    const applied: string[] = [];
    await mount({
      editable: true,
      onDelete: noop,
      onInsert: noop,
      info: {
        shape: "7×7×64",
        severity: "warning",
        issues: [
          {
            id: "E2:d1:c1",
            severity: "warning",
            message: "Dense 1 gets a 7 × 7 grid with 64 channels.",
            detail: "It works on each position.",
            fixes: [
              { label: "Insert Flatten", apply: () => applied.push("flatten") },
              { label: "Insert GlobalAvgPool2D", apply: () => applied.push("gap") },
            ],
          },
        ],
      },
    });
    await act(async () => host.querySelector<HTMLButtonElement>("button[aria-label^='A problem']")!.click());
    const popover = document.body.textContent ?? "";
    expect(popover).toContain("Dense 1 gets a 7 × 7 grid with 64 channels.");
    expect(popover).toContain("It works on each position.");
    const fix = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Insert Flatten")!;
    await act(async () => fix.click());
    expect(applied).toEqual(["flatten"]);
  });

  it("shows the problem but offers no fix when the canvas cannot be edited", async () => {
    await mount({
      editable: false,
      onDelete: noop,
      onInsert: noop,
      info: { shape: "5", severity: "error", issues: [{ id: "E1", severity: "error", message: "Conv2D needs an image.", fixes: [{ label: "Insert Reshape", apply: noop }] }] },
    });
    await act(async () => host.querySelector<HTMLButtonElement>("button[aria-label^='A problem']")!.click());
    expect(document.body.textContent).toContain("Conv2D needs an image.");
    expect([...document.body.querySelectorAll("button")].some((b) => b.textContent === "Insert Reshape")).toBe(false);
  });
});
