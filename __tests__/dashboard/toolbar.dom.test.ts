// @vitest-environment jsdom
// The strip of tools above the dashboard: grouped, never hidden behind the canvas, one row that never wraps — groups with no room fold into a
// "More tools" tray — every button named for a screen reader and drawn as an icon unless it is a main one.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Check, Eye, Gauge, Layers, Link2, Sparkles } from "lucide-react";
import { DashboardToolbar, ExportMenu, ToolDivider, ToolGroup } from "@/components/studio/dashboard/toolbar/DashboardToolbar";
import { ToolButton } from "@/components/studio/dashboard/toolbar/ToolButton";

let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  document.body.innerHTML = "";
});

async function draw(node: React.ReactElement): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  return host;
}

describe("the dashboard toolbar", () => {
  it("is one row of named groups that never wraps, and is not a layer over the page", async () => {
    const host = await draw(
      createElement(
        DashboardToolbar,
        { notice: createElement("p", { role: "alert" }, "The PDF could not be made.") },
        createElement(ToolGroup, { label: "Build" }, createElement(ToolButton, { icon: Gauge, label: "Performance", hint: "Time each visual" })),
        createElement(ToolDivider),
        createElement(ToolGroup, { label: "Export", end: true }, createElement(ToolButton, { icon: Check, label: "Apply", primary: true })),
      ),
    );
    const bar = host.querySelector('[role="toolbar"]')!;
    expect(bar.getAttribute("aria-label")).toBe("Dashboard tools");
    expect(bar.querySelector(".flex-wrap")).toBeNull();
    expect(bar.querySelector(".flex-nowrap")).not.toBeNull();
    expect([...bar.querySelectorAll('[role="group"]')].map((g) => g.getAttribute("aria-label"))).toEqual(["Build", "Export"]);
    expect(bar.querySelector('[role="group"][aria-label="Export"]')!.className).toContain("ml-auto");
    expect(bar.querySelector('[role="alert"]')!.textContent).toBe("The PDF could not be made.");
    // not a layer over the page: nothing is fixed or absolute
    expect(bar.className).not.toMatch(/fixed|absolute/);
  });

  it("draws a button as an icon with a name unless it is a main one, and as pressed when it is a switch that is on", async () => {
    const host = await draw(
      createElement(
        DashboardToolbar,
        null,
        createElement(ToolGroup, { label: "g" }, createElement(ToolButton, { icon: Gauge, label: "Performance" }), createElement(ToolButton, { icon: Eye, label: "Reading view", pressed: true }), createElement(ToolButton, { icon: Check, label: "Templates", showLabel: true })),
      ),
    );
    const [performance, reading, templates] = [...host.querySelectorAll("button")];
    expect(performance.getAttribute("aria-label")).toBe("Performance");
    expect(performance.textContent).toBe("");
    expect(performance.getAttribute("aria-pressed")).toBeNull();
    expect(reading.getAttribute("aria-pressed")).toBe("true");
    expect(templates.textContent).toBe("Templates");
    expect(performance.className).toContain("w-8");
    expect(templates.className).not.toContain("w-8");
  });

  it("folds the groups with the lowest priority into a \"More tools\" tray when the row is too narrow, and lists them there by name", async () => {
    const widths: Record<string, number> = { History: 100, Build: 150, Explore: 120, Export: 90 };
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const label = this.getAttribute("role") === "group" ? this.getAttribute("aria-label") : null;
      const width = label ? (widths[label] ?? 0) : this.parentElement?.getAttribute("role") === "toolbar" ? 300 : 0;
      return { width, height: 32, x: 0, y: 0, top: 0, left: 0, right: width, bottom: 32, toJSON: () => ({}) } as DOMRect;
    });
    try {
      const host = await draw(
        createElement(
          DashboardToolbar,
          null,
          createElement(ToolGroup, { label: "History", priority: 90 }, createElement(ToolButton, { icon: Layers, label: "Versions" })),
          createElement(ToolGroup, { label: "Build", priority: 70 }, createElement(ToolButton, { icon: Gauge, label: "Templates" })),
          createElement(ToolGroup, { label: "Explore", priority: 50 }, createElement(ToolButton, { icon: Sparkles, label: "Ask" }), createElement(ToolButton, { icon: Link2, label: "Inspect" })),
          createElement(ToolGroup, { label: "Export", end: true }, createElement(ToolButton, { icon: Check, label: "Export", primary: true })),
        ),
      );
      // 100 + 150 + 120 + 90 does not fit in 300: Explore goes first, then Build; History and Export stay, with the tray between them
      const row = () => [...host.querySelectorAll('[role="toolbar"] [role="group"]')].map((g) => g.getAttribute("aria-label"));
      expect(row()).toEqual(["History", "Export"]);
      const more = host.querySelector<HTMLButtonElement>('button[aria-label="More tools"]')!;
      expect(more).not.toBeNull();
      await act(async () => {
        more.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
        more.click();
      });
      const sections = [...document.querySelectorAll("section[aria-label]")];
      expect(sections.map((x) => x.getAttribute("aria-label"))).toEqual(["Build", "Explore"]);
      // in the tray a tool shows its name beside its icon, as a menu does
      const ask = sections[1].querySelector<HTMLButtonElement>('button[aria-label="Ask"]')!;
      expect(ask.textContent).toBe("Ask");
      expect(ask.className).toContain("w-full");
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("puts the exports in one menu, a disabled button when there is nothing to export, and a PDF of every page only when there are several", async () => {
    const bar = (menu: React.ReactElement) => createElement(DashboardToolbar, null, createElement(ToolGroup, { label: "Export", end: true }, menu));
    const onPng = vi.fn();
    const onPdf = vi.fn();
    const empty = await draw(bar(createElement(ExportMenu, { disabled: true, busy: false, pageCount: 1, onPng, onPdf, onPptx: vi.fn() })));
    expect(empty.querySelector("button")!.disabled).toBe(true);
    expect(empty.querySelector("button")!.textContent).toBe("Export");
    await act(async () => root!.unmount());
    const busy = await draw(bar(createElement(ExportMenu, { disabled: false, busy: true, pageCount: 2, onPng, onPdf, onPptx: vi.fn() })));
    expect(busy.querySelector("button")!.textContent).toBe("Exporting…");
    expect(busy.querySelector("button")!.disabled).toBe(true);
    await act(async () => root!.unmount());
    // opened: one page offers the page as a picture and a PDF; several pages add a PDF of every page
    const items = async (pageCount: number) => {
      const ready = await draw(bar(createElement(ExportMenu, { disabled: false, busy: false, pageCount, onPng, onPdf, onPptx: vi.fn() })));
      const trigger = ready.querySelector("button")!;
      await act(async () => {
        trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      const names = [...document.querySelectorAll('[role="menuitem"]')].map((i) => (i.textContent ?? "").trim());
      await act(async () => root!.unmount());
      document.body.innerHTML = "";
      return names;
    };
    expect(await items(1)).toEqual(["Picture (PNG)", "PDF", "Slide (PowerPoint)"]);
    expect(await items(3)).toEqual(["Picture (PNG)", "PDF", "One PDF", "Slides (PowerPoint)"]);
  });
});
