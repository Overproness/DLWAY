// Runs the code a chart generator makes — the same code the dashboard puts in its sandboxed iframe — against a DOM (jsdom) with the d3 modules the project already has, so a test can read the marks it draws: the heights of bars,
// the points of a line, the slices of a pie, the labels. Axes are drawn only as labels (the tick text), which is all a test needs of them. Charts that need d3 modules this project does not have (hierarchy, geo, force) are not
// run: `renderChart` reports them with `unsupported`.
import { JSDOM } from "jsdom";
import * as selection from "d3-selection";
import * as scale from "d3-scale";
import * as shape from "d3-shape";
import * as array from "d3-array";
import * as format from "d3-format";
import * as color from "d3-color";
import * as interpolate from "d3-interpolate";
import * as timeFormat from "d3-time-format";
import * as time from "d3-time";
import { buildFmtSnippet } from "../../../components/studio/dashboard/chartGenerators/shared/format";
import { getGenerator } from "../../../components/studio/dashboard/chartGenerators";
import type { ChartDataRow, VisualChartConfig } from "../../../components/studio/dashboard/chartGenerators/types";

/** d3.axisBottom / axisLeft / axisRight: enough to draw tick labels (the domain of a band or point scale, or the ticks of a continuous one). Every setter can be chained and does nothing. */
function axis(orientation: "bottom" | "left" | "right"): (scaleArg: scale.ScaleBand<string> & { ticks?: (n?: number) => unknown[]; domain: () => unknown[]; bandwidth?: () => number }) => unknown {
  return (scaleArg) => {
    let tickCount = 5;
    let tickFormatter: ((v: unknown) => string) | null = null;
    let tickValues: unknown[] | null = null;
    const draw = (g: selection.Selection<SVGGElement, unknown, null, undefined>): void => {
      const values = tickValues ?? (typeof scaleArg.bandwidth === "function" || typeof scaleArg.ticks !== "function" ? scaleArg.domain() : (scaleArg.ticks as (n: number) => unknown[])(tickCount));
      const ticks = g.selectAll("g.tick").data(values as unknown[]).join("g").attr("class", "tick");
      ticks.append("text").text((d) => (tickFormatter ? tickFormatter(d) : String(d)));
      g.attr("data-axis", orientation);
    };
    const proxy: unknown = new Proxy(draw, {
      get(target, prop) {
        if (prop === "ticks") return (n?: number) => ((tickCount = n ?? tickCount), proxy);
        if (prop === "tickFormat") return (f: (v: unknown) => string) => ((tickFormatter = f), proxy);
        if (prop === "tickValues") return (v: unknown[]) => ((tickValues = v), proxy);
        if (typeof prop === "symbol") return Reflect.get(target, prop);
        if (prop === "call" || prop === "apply" || prop === "bind" || prop === "length" || prop === "name" || prop === "prototype") return Reflect.get(target, prop);
        return () => proxy;
      },
    });
    return proxy;
  };
}

const d3 = { ...selection, ...scale, ...shape, ...array, ...format, ...color, ...interpolate, ...timeFormat, ...time, axisBottom: axis("bottom"), axisLeft: axis("left"), axisRight: axis("right"), axisTop: axis("bottom") };

export interface RenderedChart {
  svg: SVGSVGElement | null;
  body: HTMLElement;
  /** The error the chart code threw, if it did. */
  error?: string;
  /** Set when the code needs a d3 module this harness does not have. */
  unsupported?: string;
  html: string;
}

export interface RenderOptions {
  width?: number;
  height?: number;
  records?: Record<string, unknown>[];
}

// d3 modules this project does not have: hierarchies (treemap, pack), geography, force layouts, and the colour schemes.
const NEEDS_MISSING_MODULES = /d3\.(hierarchy|treemap|pack|geo[A-Za-z]*|force[A-Za-z]*|linkHorizontal|interpolateRdBu|interpolateRdYlGn|interpolateBlues|schemeCategory10|interpolateViridis)\b/;

// A transition applies at once: the marks are what a test reads, not the animation.
const proto = selection.selection.prototype as unknown as Record<string, unknown>;
proto.transition = function (this: unknown): unknown {
  return this;
};
for (const name of ["duration", "delay", "ease"]) proto[name] = function (this: unknown): unknown {
  return this;
};

/** Renders the chart for `type` over `data`. `config` follows VisualChartConfig; the measure keys must be set. */
export function renderChart(type: string, data: ChartDataRow[], config: Partial<VisualChartConfig> & { measureKeys: string[] }, options: RenderOptions = {}): RenderedChart {
  const cfg = { groupByKey: "name", ...config } as VisualChartConfig;
  const generator = getGenerator(type);
  if (!generator) throw new Error(`There is no chart generator "${type}".`);
  const code = generator(data, options.records ?? [], cfg);
  return renderCode(code, options);
}

export function renderCode(code: string, options: RenderOptions = {}): RenderedChart {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="scroll-container"><div id="chart-inner"><svg id="chart"></svg></div></div></body></html>', { pretendToBeVisual: true });
  const { window } = dom;
  const document = window.document;
  const svg = document.getElementById("chart") as unknown as SVGSVGElement;
  const width = options.width ?? 800;
  const height = options.height ?? 480;
  const container = document.getElementById("scroll-container") as HTMLElement;
  Object.defineProperty(container, "clientWidth", { value: width });
  Object.defineProperty(container, "clientHeight", { value: height });
  // jsdom has no layout, so getBBox and the like are given a size.
  const svgProto = window.SVGElement.prototype as unknown as Record<string, unknown>;
  svgProto.getBBox = () => ({ x: 0, y: 0, width: 40, height: 12 });
  svgProto.getComputedTextLength = () => 40;
  svgProto.getTotalLength = () => 100;
  const globals = globalThis as unknown as Record<string, unknown>;
  const saved: Record<string, unknown> = {};
  const install: Record<string, unknown> = { document, window, XMLSerializer: window.XMLSerializer, navigator: window.navigator, Blob: window.Blob, getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: (f: () => void) => setTimeout(f, 0) };
  for (const [k, v] of Object.entries(install)) {
    saved[k] = globals[k];
    Object.defineProperty(globals, k, { value: v, configurable: true, writable: true });
  }
  let error: string | undefined;
  let unsupported: string | undefined;
  const missing = NEEDS_MISSING_MODULES.exec(code);
  if (missing) unsupported = `needs d3.${missing[1]}`;
  if (!unsupported) {
    try {
      const body = `const container = document.getElementById("scroll-container"); const svg = document.getElementById("chart"); let width = ${width}; let height = ${height};\n${code}`;
      new Function("d3", "topojson", "L", "window", "document", body)(d3 as unknown, undefined, undefined, window, document);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  for (const k of Object.keys(install)) {
    if (saved[k] === undefined) delete globals[k];
    else Object.defineProperty(globals, k, { value: saved[k], configurable: true, writable: true });
  }
  return { svg, body: document.body, error, unsupported, html: document.body.innerHTML };
}

/** The marks of one kind as plain numbers, for assertions. */
export function marks(chart: RenderedChart, selector: string, attributes: string[]): Record<string, string | null>[] {
  return [...chart.body.querySelectorAll(selector)].map((el) => Object.fromEntries(attributes.map((a) => [a, el.getAttribute(a)])));
}

/** The text of every label drawn (axis ticks, data labels, titles). */
export function texts(chart: RenderedChart, selector = "text"): string[] {
  return [...chart.body.querySelectorAll(selector)].map((el) => (el.textContent ?? "").trim()).filter(Boolean);
}

/** The value formatter a chart uses for a display unit and number format (the `fmt` the generator defines). */
export function formatter(displayUnit: "auto" | "none" | "K" | "M" | "B", numberFormat: "number" | "currency"): (v: number) => string {
  return new Function("d3", `${buildFmtSnippet(displayUnit, numberFormat)}; return fmt;`)(d3 as unknown) as (v: number) => string;
}
