// @vitest-environment jsdom
// A field dragged into the formula box: the box takes a drag that carries fields (not one that carries only text), puts [name] at the caret with a space ahead of it when needed, and the column headers of the grid and the
// field list of the calculated field dialog start such a drag. Real events on the real component in a DOM.
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { FormulaEditor } from "@/components/studio/formula/FormulaEditor";
import { FIELD_DRAG_TYPE, fieldsFromDrag, insertFields, isFieldDrag, setFieldDrag, type DragData } from "@/lib/formula/dragFields";

let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

function fakeTransfer(entries: Record<string, string>): DragData {
  const store = { ...entries };
  return { get types() { return Object.keys(store); }, getData: (t: string) => store[t] ?? "", setData: (t: string, v: string) => void (store[t] = v) } as unknown as DragData;
}

async function mount(initial: string) {
  let latest = initial;
  function Harness() {
    const [value, setValue] = useState(initial);
    latest = value;
    return createElement(FormulaEditor, { value, onChange: setValue, columns: [{ name: "Sales", kind: "column", type: "number" }, { name: "Order Date", kind: "column", type: "date" }, { name: "Region", kind: "column", type: "string" }] as never, ariaLabel: "Formula" });
  }
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(createElement(Harness)); });
  return { box: host.querySelector("textarea")!, value: () => latest };
}

function dispatch(target: Element, type: "dragover" | "drop" | "dragleave", dataTransfer: DragData) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  target.dispatchEvent(event);
  return event;
}

describe("dragging fields into a formula", () => {
  it("carries the names under its own type and as text, and reads them back", () => {
    const data = fakeTransfer({});
    setFieldDrag(data as never, ["Sales", "Odd]Name"]);
    expect(isFieldDrag(data)).toBe(true);
    expect(data.getData("text/plain")).toBe("[Sales], [Odd]]Name]");
    expect(fieldsFromDrag(data)).toEqual(["Sales", "Odd]Name"]);
    expect(fieldsFromDrag(fakeTransfer({ "text/plain": "hello" }))).toBeNull();
    expect(fieldsFromDrag(fakeTransfer({ [FIELD_DRAG_TYPE]: "not json" }))).toBeNull();
    expect(fieldsFromDrag(fakeTransfer({ [FIELD_DRAG_TYPE]: "[]" }))).toBeNull();
  });

  it("puts the field at the caret, a space ahead of it when it would run into the word before", () => {
    expect(insertFields("", 0, 0, ["Sales"])).toEqual({ text: "[Sales]", caret: 7 });
    expect(insertFields("SUM(", 4, 4, ["Sales"])).toEqual({ text: "SUM([Sales]", caret: 11 });
    expect(insertFields("[Sales] *", 9, 9, ["Region"])).toEqual({ text: "[Sales] *[Region]", caret: 17 });
    expect(insertFields("[Sales]", 7, 7, ["Region"])).toEqual({ text: "[Sales] [Region]", caret: 16 });
    expect(insertFields("a  b", 1, 3, ["X"])).toEqual({ text: "a [X]b", caret: 5 }); // over a selection
    expect(insertFields("f(", 2, 2, ["A", "B"])).toEqual({ text: "f([A], [B]", caret: 10 });
  });

  it("accepts a field dropped on the formula box and writes [name] at the caret", async () => {
    const { box, value } = await mount("[Sales] * 2 + ");
    box.focus();
    box.setSelectionRange(14, 14);
    const data = fakeTransfer({});
    setFieldDrag(data as never, ["Order Date"]);
    const over = dispatch(box, "dragover", data);
    expect(over.defaultPrevented).toBe(true); // the box takes it
    await act(async () => void dispatch(box, "drop", data));
    expect(value()).toBe("[Sales] * 2 + [Order Date]");
  });

  it("leaves a plain text drag to the box itself", async () => {
    const { box, value } = await mount("1 + ");
    const over = dispatch(box, "dragover", fakeTransfer({ "text/plain": "Sales" }));
    expect(over.defaultPrevented).toBe(false);
    await act(async () => void dispatch(box, "drop", fakeTransfer({ "text/plain": "Sales" })));
    expect(value()).toBe("1 + ");
  });

  it("replaces a selection with the dropped field", async () => {
    const { box, value } = await mount("[Sales] + OLD");
    box.focus();
    box.setSelectionRange(10, 13);
    const data = fakeTransfer({});
    setFieldDrag(data as never, ["Region"]);
    await act(async () => void dispatch(box, "drop", data));
    expect(value()).toBe("[Sales] + [Region]");
  });
});
