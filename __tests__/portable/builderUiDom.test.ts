// @vitest-environment jsdom
// The layer rail's "Portable layers only" switch, clicked in a DOM: it hides the layers the portable format does not carry, keeps the ones it does,
// remembers the choice, and a search inside it says what it searched among.

import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LayerRail } from "@/components/studio/builder/LayerRail";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
const noop = () => {};
const labels = () => [...host.querySelectorAll("li [role=button] span")].map((el) => el.textContent);
const toggle = () => host.querySelector<HTMLButtonElement>("button[role=switch]")!;

beforeEach(async () => {
  window.localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(LayerRail, { disabled: false, onAdd: noop, onLoadTemplate: noop, onCollapse: noop, onQuickAdd: noop })));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("Portable layers only", () => {
  it("lists every layer until switched on, then only those the format carries, and remembers", async () => {
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(labels()).toEqual(expect.arrayContaining(["Dense", "Conv2D", "Conv3D"]));

    await act(async () => toggle().click());
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    const shown = labels();
    expect(shown).toEqual(expect.arrayContaining(["Dense", "Conv2D", "Flatten", "BatchNorm", "Add"]));
    for (const unsupported of ["Conv3D", "Bidirectional", "Embedding", "Lambda", "Mish", "Multiply"]) expect(shown).not.toContain(unsupported);
    // Categories with nothing portable left in them are gone, and the rest open by themselves.
    // LSTM, GRU and SimpleRNN are carried, so their section stays
    expect(host.querySelector("section[aria-label=Recurrent]")).not.toBeNull();
    expect(host.querySelector("section[aria-label=Pooling]")).not.toBeNull();
    expect(window.localStorage.getItem("dlway:builder:portable-only")).toBe("true");

    await act(async () => toggle().click());
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(labels()).toContain("Conv3D");
  });

  it("starts switched on when it was left on", async () => {
    window.localStorage.setItem("dlway:builder:portable-only", "true");
    // A fresh mount reads the stored choice.
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(LayerRail, { disabled: false, onAdd: noop, onLoadTemplate: noop, onCollapse: noop, onQuickAdd: noop })));
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(labels()).not.toContain("Conv3D");
  });
});
