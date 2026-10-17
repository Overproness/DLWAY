// @vitest-environment jsdom
// A calculation typed on a chart shelf: the plan (checked against the rows, named from its formula, reused when the same formula is typed again) and the box on the shelf (ƒx, type, Enter), with real events on the real component.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Shelf } from "@/components/studio/dashboard/Shelf";
import { adHocName, planAdHocCalculation } from "@/components/studio/dashboard/adHocCalc";
import type { CalculatedField } from "@/components/studio/dashboard/types";

const rows = [
  { region: "East", city: "Boston", qty: 2, unit_price: 10 },
  { region: "West", city: "Seattle", qty: 3, unit_price: 5 },
];
const fieldNames = ["region", "city", "qty", "unit_price"];
const base = { datasetId: "d1", sampleRows: rows, existing: [] as CalculatedField[], fieldNames };

let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

describe("a calculation typed on a shelf", () => {
  it("makes a calculated field from a formula over numbers, or over text", () => {
    const measure = planAdHocCalculation("[qty] * [unit_price]", { ...base, acceptType: "measure" });
    expect(measure.ok && [measure.field.type, measure.field.name, measure.created?.expression, measure.field.calc]).toEqual(["measure", "[qty] * [unit_price]", "[qty] * [unit_price]", true]);
    const dimension = planAdHocCalculation("= [region] & \"-\" & [city]", { ...base, acceptType: "dimension" });
    expect(dimension.ok && [dimension.field.type, dimension.created?.expression]).toEqual(["dimension", '[region] & "-" & [city]']);
    expect(planAdHocCalculation("SUM([qty]) / COUNT([qty])", { ...base }).ok).toBe(true);
  });

  it("says what is wrong, in a sentence", () => {
    expect(planAdHocCalculation("  ", base)).toEqual({ ok: false, error: "Type a formula, such as [Sales] * 2." });
    expect(planAdHocCalculation("[nope] * 2", base)).toEqual({ ok: false, error: "There is no field called “nope” in this data." });
    const syntax = planAdHocCalculation("[qty] * (", base);
    expect(syntax.ok).toBe(false);
    const wrongShelf = planAdHocCalculation("[qty] * 2", { ...base, acceptType: "dimension" });
    expect(wrongShelf).toEqual({ ok: false, error: "This formula gives a number for each bar, not a category. Put it on a value shelf." });
  });

  it("reuses the field a formula already made, and gives a new one a name that is not taken", () => {
    const first = planAdHocCalculation("[qty] * 2", base);
    expect(first.ok && first.created).toBeTruthy();
    const existing = [first.ok ? first.created! : (null as never)];
    const again = planAdHocCalculation("[qty] * 2", { ...base, existing });
    expect(again.ok && again.created).toBeNull();
    expect(again.ok && again.field.id).toBe(first.ok ? first.field.id : "");
    expect(adHocName("qty", new Set(fieldNames))).toBe("qty (2)");
    expect(adHocName("x".repeat(60), new Set())).toHaveLength(36);
    expect(adHocName("a + b", new Set(["a + b", "a + b (2)"]))).toBe("a + b (3)");
  });

  it("is typed on the shelf: ƒx opens a box, Enter hands the formula over, a sentence shows when it is refused, Escape closes", async () => {
    const onAddCalculation = vi.fn<(expression: string) => string | null>((e) => (e.includes("bad") ? "There is no field called “bad” in this data." : null));
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(createElement(Shelf, { label: "Rows", shelfRole: "rows", fields: [], onDrop: () => {}, onRemove: () => {}, onAddCalculation }));
    });
    const open = host.querySelector<HTMLButtonElement>('button[aria-label="Type a calculation on Rows"]')!;
    expect(open).toBeTruthy();
    await act(async () => open.click());
    const box = host.querySelector<HTMLInputElement>('input[aria-label="Calculation for Rows"]')!;
    expect(box).toBeTruthy();
    const type = async (value: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(box, value);
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const press = async (key: string) => act(async () => void box.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
    await type("[bad] + 1");
    await press("Enter");
    expect(onAddCalculation).toHaveBeenCalledWith("[bad] + 1");
    expect(host.textContent).toContain("There is no field called “bad” in this data.");
    expect(host.querySelector('input[aria-label="Calculation for Rows"]')).toBeTruthy(); // still open, to be corrected
    await type("[qty] * 2");
    await press("Enter");
    expect(onAddCalculation).toHaveBeenLastCalledWith("[qty] * 2");
    expect(host.querySelector('input[aria-label="Calculation for Rows"]')).toBeNull(); // accepted: closed again
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Type a calculation on Rows"]')!.click());
    await act(async () => void host.querySelector<HTMLInputElement>('input[aria-label="Calculation for Rows"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector('input[aria-label="Calculation for Rows"]')).toBeNull();
  });
});
