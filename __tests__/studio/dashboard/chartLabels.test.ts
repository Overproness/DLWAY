// Every chart calls its values by the names the person sees on the shelves ("Sum of fare", "Number of rows"), never by the keys
// the data carries them under (a field id, "__rows__"). Each chart is drawn, every mark is hovered and clicked, and the text that
// shows (the svg's labels, its aria-label, the tooltip) is searched for a key.
import { describe, expect, it } from "vitest";
import { renderChart } from "../../parity/harness/chartRender";
import type { ChartDataRow } from "../../../components/studio/dashboard/chartGenerators/types";

const KEYS = ["m__alpha_sum", "m__beta_avg"];
const LABELS = { m__alpha_sum: "Alpha total", m__beta_avg: "Beta average" };
const RAW = /m__(alpha|beta)/;

const rows: ChartDataRow[] = ["North", "South", "East", "West", "Centre", "Coast"].map((name, i) => ({
  name,
  m__alpha_sum: 10 + i * 7,
  m__beta_avg: 3 + ((i * 5) % 11),
})) as unknown as ChartDataRow[];

/** Hovers, moves over and clicks every element that listens for it, and keeps the tooltip's text after each. */
function interact(body: HTMLElement): string[] {
  const seen: string[] = [];
  const view = body.ownerDocument.defaultView as unknown as typeof globalThis & { MouseEvent: typeof MouseEvent };
  const listening = [...body.querySelectorAll("*")].filter((el) => (el as unknown as { __on?: unknown[] }).__on?.length);
  for (const el of listening.slice(0, 60)) {
    for (const type of ["mouseover", "mouseenter", "mousemove", "click"]) {
      try {
        el.dispatchEvent(new view.MouseEvent(type, { bubbles: true, clientX: 120, clientY: 90 }));
      } catch {
        // a handler that needs layout jsdom does not have; the text it got to is still read below
      }
      for (const tip of body.querySelectorAll(".d3-tooltip")) seen.push(`tooltip: ${(tip.textContent ?? "").replace(/\s+/g, " ").trim()}`);
    }
  }
  return seen;
}

function shownText(body: HTMLElement): string[] {
  const out: string[] = [];
  for (const el of body.querySelectorAll("text, title, desc")) out.push(`${el.tagName.toLowerCase()}: ${el.textContent ?? ""}`);
  for (const el of body.querySelectorAll("[aria-label]")) out.push(`aria-label: ${el.getAttribute("aria-label") ?? ""}`);
  return out;
}

const TYPES = [
  "line",
  "column",
  "bar",
  "clustered-column",
  "clustered-bar",
  "dual-line",
  "combo",
  "bullet",
  "donut",
  "stacked-column",
  "stacked-column-100",
  "stacked-bar-100",
  "stacked-area",
  "funnel",
  "waterfall",
  "scatter",
  "histogram",
  "boxplot",
  "violin",
  "heatmap",
  "gauge",
  "card",
  "kpi",
  "multi-row-card",
  "word-cloud",
  "symbol-map",
  "radar",
  "lollipop",
  "dumbbell",
  "slope",
  "bump",
  "butterfly",
  "marimekko",
  "parallel-coordinates",
  "scatter-matrix",
];

/** What the chart copies when the dashboard asks for its table as csv. */
function copiedCsv(chart: ReturnType<typeof renderChart>): string | null {
  const view = chart.body.ownerDocument.defaultView as unknown as Window & typeof globalThis;
  let copied: string | null = null;
  const globals = globalThis as unknown as Record<string, unknown>;
  const saved = Object.getOwnPropertyDescriptor(globals, "navigator");
  Object.defineProperty(globals, "navigator", { value: { clipboard: { writeText: (text: string) => ((copied = text), Promise.resolve()) } }, configurable: true, writable: true });
  try {
    view.dispatchEvent(new view.MessageEvent("message", { data: "export-csv" }));
  } finally {
    if (saved) Object.defineProperty(globals, "navigator", saved);
    else delete globals.navigator;
  }
  return copied;
}

describe("charts name their values as the shelves do", () => {
  for (const type of TYPES) {
    it(type, () => {
      const chart = renderChart(type, rows, { measureKeys: KEYS, measureLabels: LABELS, showLegend: true, showTooltip: true });
      if (chart.unsupported) return;
      expect(chart.error).toBeUndefined();
      const text = [...shownText(chart.body), ...interact(chart.body)];
      const leaks = [...new Set(text.filter((t) => RAW.test(t)))];
      expect(leaks).toEqual([]);
    });
  }

  for (const type of ["line", "clustered-column", "stacked-area", "radar", "slope", "bump", "parallel-coordinates"]) {
    it(`${type} copies its table under the shelves' names`, () => {
      const chart = renderChart(type, rows, { measureKeys: KEYS, measureLabels: LABELS });
      const csv = copiedCsv(chart);
      expect(csv).not.toBeNull();
      const header = (csv ?? "").split("\n")[0];
      expect(header).toContain("Alpha total");
      expect(header).not.toMatch(RAW);
    });
  }

  it("a tooltip shows a name from the data as text, never as markup", () => {
    const hostile = [{ name: '<img src=x onerror="alert(1)">', m__alpha_sum: 4, m__beta_avg: 2 }, ...rows.slice(1)] as unknown as ChartDataRow[];
    for (const type of ["line", "clustered-column", "stacked-area", "radar"]) {
      const chart = renderChart(type, hostile, { measureKeys: KEYS, measureLabels: LABELS });
      interact(chart.body);
      for (const tip of chart.body.querySelectorAll(".d3-tooltip")) expect(tip.querySelector("img")).toBeNull();
    }
  });

  it("with tooltips turned off a chart still draws, names its series and shows no tooltip", () => {
    for (const type of ["line", "clustered-column", "combo", "dual-line", "radar", "scatter"]) {
      const chart = renderChart(type, rows, { measureKeys: KEYS, measureLabels: LABELS, showTooltip: false, showLegend: true });
      expect(chart.error).toBeUndefined();
      interact(chart.body);
      expect(chart.body.querySelectorAll(".d3-tooltip")).toHaveLength(0);
      expect(shownText(chart.body).filter((t) => RAW.test(t))).toEqual([]);
    }
  });
});
