// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NodeConfigPanel } from "../../components/studio/PrepFlowPanel/canvas/NodeConfigPanel";
import { usePrepFlowStore } from "../../lib/ml/preprocessing/prepFlowStore";

let root: Root;
let container: HTMLDivElement;
let trigger: HTMLButtonElement;

function Editor({ nodeId }: { nodeId: string }) {
  const [open, setOpen] = useState(true);
  return createElement(NodeConfigPanel, {
    nodeId: open ? nodeId : null,
    onClose: () => setOpen(false),
  });
}

function clickButton(label: string) {
  const button = Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  expect(button, `Button: ${label}`).toBeDefined();
  act(() => button!.click());
}

function editName() {
  const input = document.querySelector<HTMLInputElement>('input[type="text"]')!;
  expect(input).not.toBeNull();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      "Updated count",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function mountStep(params?: Record<string, unknown>) {
  const store = usePrepFlowStore.getState();
  store.attachDataset("data", "Data");
  const id = store.insertStep("count-rows", "source-data")!;
  if (params) store.configureNode(id, params);
  act(() => root.render(createElement(Editor, { nodeId: id })));
  return id;
}

function step(id: string) {
  return usePrepFlowStore.getState().graph!.nodes.find((node) => node.id === id);
}

describe("discarding step settings", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    usePrepFlowStore.setState({
      graph: null,
      nodeResults: {},
      attachedDatasetIds: [],
      availableDatasets: [],
      graphPast: [],
      graphFuture: [],
      selectedNodeId: null,
      focusRequest: null,
    });
    container = document.createElement("div");
    trigger = document.createElement("button");
    document.body.append(container, trigger);
    trigger.focus();
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    container.remove();
    trigger.remove();
    vi.unstubAllGlobals();
  });

  it.each(["Cancel", "Close", "Escape"])(
    "removes an untouched new step when dismissed with %s",
    (action) => {
      const id = mountStep();
      if (action === "Escape") {
        act(() => {
          document.activeElement!.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
          );
        });
      } else clickButton(action);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(step(id)).toBeUndefined();
      expect(usePrepFlowStore.getState().graph!.edges).toEqual([]);
      expect(usePrepFlowStore.getState().selectedNodeId).toBeNull();
      expect(step("source-data")).toBeDefined();
    },
  );

  it("removes a new step and its connection after confirming discard", () => {
    const id = mountStep();
    editName();
    clickButton("Cancel");
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(step(id)).toBeDefined();
    clickButton("Discard changes");
    expect(step(id)).toBeUndefined();
    expect(usePrepFlowStore.getState().graph!.edges).toEqual([]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("keeps a new step and its draft when choosing Keep editing", () => {
    const id = mountStep();
    editName();
    clickButton("Cancel");
    clickButton("Keep editing");
    expect(step(id)).toBeDefined();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.querySelector<HTMLInputElement>('input[type="text"]')!.value)
      .toBe("Updated count");
  });

  it.each([{ outputName: "Saved count" }, {}])(
    "keeps a configured step and its saved settings when edits are discarded (%j)",
    (params) => {
      const id = mountStep(params);
      editName();
      clickButton("Cancel");
      clickButton("Discard changes");
      expect(step(id)?.data).toMatchObject({ status: "configured", params });
      expect(usePrepFlowStore.getState().graph!.edges).toHaveLength(1);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    },
  );

  it("keeps a new step when its settings are applied", () => {
    const id = mountStep();
    editName();
    clickButton("Apply settings");
    expect(step(id)?.data).toMatchObject({
      status: "configured",
      params: { outputName: "Updated count" },
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
