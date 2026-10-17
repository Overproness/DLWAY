import { describe, it, expect } from "vitest";
import "../../../lib/ml/preprocessing/transforms";
import { DATA_HUB_TRANSFORM_IDS, dataHubLabel, getDataHubRibbon } from "../../../lib/ml/preprocessing/surfaces";
import { RIBBON_LAYOUT, mergeRibbonCommands, resolveRibbon } from "../../../lib/dataHub/transform/ribbonLayout";
import { RIBBON_PRESETS } from "../../../lib/dataHub/transform/ribbonPresets";
import { PRESET_ICONS, TRANSFORM_ICONS } from "../../../components/studio/datahub/transform/ribbonIcons";

describe("ribbon icons", () => {
  it("gives every tool of the Transform window an icon of its own", () => {
    for (const id of DATA_HUB_TRANSFORM_IDS) expect(TRANSFORM_ICONS[id], `${id} has an icon`).toBeDefined();
    const byIcon = new Map<unknown, string[]>();
    for (const [id, icon] of Object.entries(TRANSFORM_ICONS)) byIcon.set(icon, [...(byIcon.get(icon) ?? []), id]);
    const shared = [...byIcon.values()].filter((ids) => ids.length > 1);
    expect(shared, "tools drawing the same icon").toEqual([]);
  });

  it("has no icon for a tool the window does not offer", () => {
    for (const id of Object.keys(TRANSFORM_ICONS)) expect(DATA_HUB_TRANSFORM_IDS.has(id), id).toBe(true);
  });

  it("has an icon for each preset", () => {
    for (const preset of RIBBON_PRESETS) expect(PRESET_ICONS[preset.icon], preset.id).toBeDefined();
  });
});

// A tab is about as wide as its large buttons (68px each) plus its columns of small ones (three to a column; a
// column is as wide as its longest name). Window commands and the presets of a tool are counted too, so a tab that
// grows past a screen is noticed here and not by whoever has to scroll it.
const LARGE_PX = 70;
const GROUP_PX = 24;
const smallColumnPx = (labels: string[]) => 36 + Math.max(...labels.map((label) => label.length)) * 5.4;
const TAB_BUDGET_PX = 1550;
// The commands the window adds that are not presets: caption → large buttons, by tab.
const WINDOW_COMMANDS: Record<string, { caption: string; large: number }[]> = {
  home: [{ caption: "Query", large: 1 }],
  transform: [{ caption: "Any column", large: 1 }],
  "add-column": [{ caption: "From scratch", large: 1 }],
};

describe("ribbon tabs stay short", () => {
  const tabs = resolveRibbon(Object.values(getDataHubRibbon()).flat());
  const width = (tabId: string) => {
    const tab = tabs.find((t) => t.id === tabId)!;
    const groups = new Map(tab.groups.map((g) => [g.caption, { large: g.items.length, small: g.compactItems.map((t) => dataHubLabel(t)) }]));
    const add = (caption: string, large: number, small: string[]) => {
      const group = groups.get(caption) ?? { large: 0, small: [] };
      groups.set(caption, { large: group.large + large, small: [...group.small, ...small] });
    };
    for (const preset of RIBBON_PRESETS) if (preset.tabId === tabId) add(preset.caption, 0, [preset.label]);
    for (const command of WINDOW_COMMANDS[tabId] ?? []) add(command.caption, command.large, []);
    let total = 0;
    for (const { large, small } of groups.values()) {
      total += GROUP_PX + large * LARGE_PX;
      for (let i = 0; i < small.length; i += 3) total += smallColumnPx(small.slice(i, i + 3));
    }
    return total;
  };

  for (const tab of RIBBON_LAYOUT) {
    it(`${tab.label} fits a screen without scrolling`, () => {
      expect(Math.round(width(tab.id))).toBeLessThanOrEqual(TAB_BUDGET_PX);
    });
  }

  it("keeps the rarely used tools small, not every tool large", () => {
    for (const tab of tabs) {
      const small = tab.groups.reduce((n, g) => n + g.compactItems.length, 0);
      if (["home", "transform", "analyze", "time-series", "text-and-map", "reshape"].includes(tab.id)) expect(small, tab.id).toBeGreaterThan(0);
    }
  });

  it("puts a tool on only one side of a group: large or small", () => {
    for (const tab of RIBBON_LAYOUT) {
      for (const group of tab.groups) {
        const both = group.transformIds.filter((id) => group.compactIds?.includes(id));
        expect(both, `${tab.id}/${group.caption}`).toEqual([]);
      }
    }
  });
});

describe("merging the window's commands into a tab", () => {
  type Command = { id: string; small?: boolean };
  const merge = (groups: Parameters<typeof mergeRibbonCommands<string, Command>>[0], commandGroups: { caption: string; commands: Command[] }[]) => mergeRibbonCommands<string, Command>(groups, commandGroups);
  const groups = [
    { caption: "Numbers", items: ["round"], compactItems: [] as string[] },
    { caption: "Text", items: ["trim"], compactItems: ["format"] },
  ];

  it("puts a command in the group of the same caption, large or small by its flag", () => {
    const merged = merge(groups, [{ caption: "Numbers", commands: [{ id: "up", small: true }, { id: "detect" }] }]);
    expect(merged.map((g) => g.caption)).toEqual(["Numbers", "Text"]);
    expect(merged[0].compactCommands.map((c) => c.id)).toEqual(["up"]);
    expect(merged[0].commands.map((c) => c.id)).toEqual(["detect"]);
    expect(merged[1].commands).toEqual([]);
  });

  it("gives a command whose caption matches no group a group after the others", () => {
    const merged = merge(groups, [{ caption: "Query", commands: [{ id: "refresh" }] }]);
    expect(merged.map((g) => g.caption)).toEqual(["Numbers", "Text", "Query"]);
    expect(merged[2].commands.map((c) => c.id)).toEqual(["refresh"]);
  });

  it("joins presets of two captions' worth of one group once", () => {
    const merged = merge(groups, [
      { caption: "Numbers", commands: [{ id: "a", small: true }] },
      { caption: "Numbers", commands: [{ id: "b", small: true }] },
    ]);
    expect(merged.filter((g) => g.caption === "Numbers")).toHaveLength(1);
    expect(merged[0].compactCommands.map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("the presets and window commands each land in a group that exists on their tab", () => {
    const tabsById = new Map(resolveRibbon(Object.values(getDataHubRibbon()).flat()).map((t) => [t.id, t.groups.map((g) => g.caption)]));
    for (const preset of RIBBON_PRESETS) expect(tabsById.get(preset.tabId), `${preset.id}: ${preset.caption}`).toContain(preset.caption);
    for (const [tabId, commands] of Object.entries(WINDOW_COMMANDS)) {
      for (const command of commands) if (command.caption !== "Query") expect(tabsById.get(tabId), command.caption).toContain(command.caption);
    }
  });
});
