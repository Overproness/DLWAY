// @vitest-environment jsdom
// The model pivot's panel (components/studio/datahub/erd/ModelPivotPanel.tsx): what it asks of `run` for the picks it is given, what stops it from asking, and how it shows the answer.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelPivotPanel, type PivotAnswer } from "@/components/studio/datahub/erd/ModelPivotPanel";
import type { ModelPivotSpec } from "@/components/studio/dashboard/modelPivot";
import { columnReference } from "@/components/studio/dashboard/modelPivot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
const body = () => document.body.textContent ?? "";
const pill = (group: string, text: string) => [...document.body.querySelectorAll(`[role="group"][aria-label="${group}"] button`)].find((b) => b.textContent === text) as HTMLButtonElement;
const run = () => [...document.body.querySelectorAll("button")].find((b) => /Run pivot/.test(b.textContent ?? "")) as HTMLButtonElement;
const click = async (el: HTMLElement) => act(async () => void el.click());

const columns = [columnReference("Customer", "region"), columnReference("Order lines", "year"), columnReference("Customer", "tier")];
const measures = ["Revenue", "Orders"];
const answer = (over: Partial<PivotAnswer> = {}): PivotAnswer => ({
  chartData: [{ name: "North", Revenue: 1234.5, Orders: 3 }, { name: "South", Revenue: 99, Orders: 1 }],
  measureKeys: ["Revenue", "Orders"],
  hasConfig: true,
  dax: ["EVALUATE SUMMARIZECOLUMNS(Customer[region], \"Revenue\", [Revenue])"],
  formats: { Revenue: "#,0.00", Orders: "0" },
  via: "sql",
  ...over,
});

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
let mounts = 0;
/** A fresh panel each time (a new key), so a second mount in one test does not keep the first one's picks. */
const mount = async (runPivot: (spec: ModelPivotSpec) => Promise<PivotAnswer>) => act(async () => root.render(createElement(ModelPivotPanel, { key: ++mounts, columns, measures, run: runPivot })));

describe("the model pivot panel", () => {
  it("quotes a table name that is not an identifier, as the spec reads it", () => {
    expect(columns).toEqual(["Customer[region]", "'Order lines'[year]", "Customer[tier]"]);
  });

  it("does not ask until there is something to show, and says what is missing", async () => {
    const asked = vi.fn(async () => answer());
    await mount(asked);
    expect(run().disabled).toBe(true);
    expect(body()).toContain("Pick at least one measure");
    await click(pill("Measures", "Revenue"));
    expect(run().disabled).toBe(true);
    expect(body()).toContain("Pick a column for the rows or for the columns");
    await click(pill("Columns down the side", "Customer[region]"));
    expect(run().disabled).toBe(false);
    await click(pill("Column across the top", "'Order lines'[year]"));
    await click(pill("Measures", "Orders"));
    expect(run().disabled).toBe(true);
    expect(body()).toContain("A column across the top needs exactly one measure");
    expect(asked).not.toHaveBeenCalled();
  });

  it("asks for the rows, the column and the measures that were picked, and shows the answer with how it was worked out", async () => {
    const asked = vi.fn<(spec: ModelPivotSpec) => Promise<PivotAnswer>>(async () => answer());
    await mount(asked);
    await click(pill("Columns down the side", "Customer[region]"));
    await click(pill("Columns down the side", "Customer[tier]"));
    await click(pill("Measures", "Revenue"));
    await click(pill("Measures", "Orders"));
    await click(run());
    expect(asked).toHaveBeenCalledWith({ rows: ["Customer[region]", "Customer[tier]"], measures: ["Revenue", "Orders"] });
    const table = document.body.querySelector('table[aria-label="Pivot result"]')!;
    expect([...table.querySelectorAll("th")].map((th) => th.textContent)).toEqual(["Customer[region] · Customer[tier]", "Revenue", "Orders"]);
    expect([...table.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent))).toEqual([["North", "1,234.5", "3"], ["South", "99", "1"]]);
    expect(body()).toContain("Worked out in the data engine.");
    expect(body()).toContain("EVALUATE SUMMARIZECOLUMNS");

    await click(pill("Columns down the side", "Customer[region]"));
    await click(pill("Columns down the side", "Customer[tier]"));
    await click(pill("Column across the top", "'Order lines'[year]"));
    await click(pill("Measures", "Orders"));
    await click(run());
    expect(asked).toHaveBeenLastCalledWith({ columns: "'Order lines'[year]", measures: ["Revenue"] });
  });

  it("says when the engine could not take it, when the tables were cut, and when every cell was empty", async () => {
    await mount(async () => answer({ via: "interpreter", refused: "CALCULATE with a time function", truncated: true }));
    await click(pill("Columns down the side", "Customer[region]"));
    await click(pill("Measures", "Revenue"));
    await click(run());
    expect(body()).toContain("Worked out by the model's own evaluator (the engine could not take it: CALCULATE with a time function)");
    expect(body()).toContain("Over the first rows of each table.");

    await mount(async () => answer({ chartData: [] }));
    await click(pill("Columns down the side", "Customer[region]"));
    await click(pill("Measures", "Revenue"));
    await click(run());
    expect(body()).toContain("every cell was empty");
  });

  it("shows the reason when the pivot cannot be worked out", async () => {
    await mount(async () => {
      throw new Error("Measure [Revenue] needs the Customer table.");
    });
    await click(pill("Columns down the side", "Customer[region]"));
    await click(pill("Measures", "Revenue"));
    await click(run());
    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe("Measure [Revenue] needs the Customer table.");
  });
});
