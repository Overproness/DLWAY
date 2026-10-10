// @vitest-environment jsdom
//
// The Explorer's colour themes, its file icon packs, and the setting that chooses between them.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  AUTO_THEME,
  DLWAY_DARK,
  DLWAY_LIGHT,
  EXPLORER_THEMES,
  contrast,
  findExplorerTheme,
  hslTriplet,
  isThemeSetting,
  mix,
  monacoThemeData,
  resolveExplorerTheme,
  themeClassName,
  themeTokens,
  withAlpha,
} from "@/lib/studio/explorerThemes";
import { ICON_PACKS, fileIconName, folderIconName, iconSource, isIconPackId, type IconPackData } from "@/lib/studio/fileIcons";
import { DEFAULT_APPEARANCE, getExplorerAppearance, resetExplorerAppearanceCache, setExplorerAppearance, subscribeExplorerAppearance } from "@/lib/studio/explorerAppearance";
import { getActiveEditorTheme, installExtension, setActiveEditorTheme, setExtensionEnabled, uninstallExtension } from "@/lib/extension-engine";

const HEX = /^#[0-9a-f]{6}$/;
const HEX_ALPHA = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;

describe("Explorer themes", () => {
  it("has unique ids, and both schemes", () => {
    const ids = EXPLORER_THEMES.map((theme) => theme.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(EXPLORER_THEMES.filter((theme) => theme.scheme === "dark").length).toBeGreaterThanOrEqual(4);
    expect(EXPLORER_THEMES.filter((theme) => theme.scheme === "light").length).toBeGreaterThanOrEqual(3);
    expect(ids).toContain(DLWAY_DARK);
    expect(ids).toContain(DLWAY_LIGHT);
  });

  it.each(EXPLORER_THEMES.map((theme) => [theme.name, theme] as const))("%s is a complete palette", (_name, theme) => {
    for (const [role, colour] of [...Object.entries(theme.ui), ...Object.entries(theme.syntax)]) expect(colour, role).toMatch(HEX);
    for (const [role, colour] of Object.entries(theme.editor ?? {})) expect(colour, role).toMatch(HEX_ALPHA);
    expect(theme.credit).not.toBe("");
  });

  it.each(EXPLORER_THEMES.map((theme) => [theme.name, theme] as const))("%s can be read", (_name, theme) => {
    const { ui, syntax } = theme;
    // The scheme is what the background says it is.
    expect(contrast(ui.background, "#ffffff") > contrast(ui.background, "#000000")).toBe(theme.scheme === "dark");
    expect(contrast(ui.foreground, ui.background), "text").toBeGreaterThanOrEqual(4.5);
    expect(contrast(ui.foreground, ui.surface), "text on a panel").toBeGreaterThanOrEqual(4.5);
    expect(contrast(ui.muted, ui.background), "quiet text").toBeGreaterThanOrEqual(3.5);
    expect(contrast(ui.primary, ui.background), "links").toBeGreaterThanOrEqual(3);
    expect(contrast(ui.onPrimary, ui.primary), "the Run button's label").toBeGreaterThanOrEqual(4);
    expect(contrast(ui.onPrimary, ui.accent), "the Run button's label, where the gradient ends").toBeGreaterThanOrEqual(3);
    // A palette's own syntax colours are kept as its author made them; this only catches one lost in the background.
    for (const [role, colour] of Object.entries(syntax)) expect(contrast(colour, ui.background), role).toBeGreaterThanOrEqual(2);
    // A border has to show, and must not shout.
    expect(contrast(ui.border, ui.background), "border").toBeGreaterThan(1.05);
    expect(contrast(ui.border, ui.background), "border").toBeLessThan(contrast(ui.muted, ui.background));
  });

  it("resolves a setting against the Studio's mode", () => {
    expect(resolveExplorerTheme(AUTO_THEME, "dark")).toMatchObject({ scoped: false, theme: { id: DLWAY_DARK } });
    expect(resolveExplorerTheme(AUTO_THEME, "light")).toMatchObject({ scoped: false, theme: { id: DLWAY_LIGHT } });
    // A chosen theme holds whatever the Studio is set to, the Studio's own included.
    expect(resolveExplorerTheme("dracula", "light")).toMatchObject({ scoped: true, theme: { id: "dracula", scheme: "dark" } });
    expect(resolveExplorerTheme(DLWAY_LIGHT, "dark")).toMatchObject({ scoped: true, theme: { id: DLWAY_LIGHT } });
    expect(resolveExplorerTheme("no-such-theme", "dark")).toMatchObject({ scoped: false, theme: { id: DLWAY_DARK } });
    expect(isThemeSetting(AUTO_THEME)).toBe(true);
    expect(isThemeSetting("nord")).toBe(true);
    expect(isThemeSetting("no-such-theme")).toBe(false);
    expect(isThemeSetting(null)).toBe(false);
  });

  it("writes a palette as the Studio's tokens", () => {
    expect(hslTriplet("#ffffff")).toBe("0 0% 100%");
    expect(hslTriplet("#000000")).toBe("0 0% 0%");
    expect(hslTriplet("#ff0000")).toBe("0 100% 50%");
    expect(hslTriplet("#282a36")).toBe("231.4 14.9% 18.4%");
    const dracula = findExplorerTheme("dracula")!;
    const tokens = themeTokens(dracula);
    expect(tokens["--background"]).toBe(hslTriplet(dracula.ui.background));
    expect(tokens["--card"]).toBe(hslTriplet(dracula.ui.surface));
    expect(tokens["--primary-foreground"]).toBe(hslTriplet(dracula.ui.onPrimary));
    expect(tokens["--muted-foreground"]).toBe(hslTriplet(dracula.ui.muted));
    // The status tones are used whole, not as triplets.
    expect(tokens["--hub-danger"]).toBe(dracula.ui.danger);
    for (const [token, value] of Object.entries(tokens)) {
      if (token.startsWith("--hub-")) expect(value, token).toMatch(HEX);
      else expect(value, token).toMatch(/^\d+(\.\d)? \d+(\.\d)?% \d+(\.\d)?%$/);
    }
    expect(themeClassName(dracula)).toBe("explorer-theme dark");
    expect(themeClassName(findExplorerTheme("github-light")!)).toBe("explorer-theme light-tokens");
    // The Studio's own themes take the stylesheet's tokens: only the scheme is set.
    expect(themeTokens(findExplorerTheme(DLWAY_DARK)!)).toEqual({});
    expect(themeTokens(findExplorerTheme(DLWAY_LIGHT)!)).toEqual({});
  });

  it("mixes and fades colours", () => {
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mix("#102030", "#ffffff", 0)).toBe("#102030");
    expect(withAlpha("#886cf9", 0.5)).toBe("#886cf980");
    expect(withAlpha("#886cf9ff", 0)).toBe("#886cf900");
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#777777")).toBe(1);
  });

  it.each(EXPLORER_THEMES.map((theme) => [theme.name, theme] as const))("%s makes a Monaco theme", (_name, theme) => {
    const data = monacoThemeData(theme);
    expect(data.base).toBe(theme.scheme === "dark" ? "vs-dark" : "vs");
    expect(data.inherit).toBe(true);
    for (const rule of data.rules) if (rule.foreground !== undefined) expect(rule.foreground, rule.token).toMatch(/^[0-9A-F]{6}$/);
    for (const [key, colour] of Object.entries(data.colors)) expect(colour, key).toMatch(HEX_ALPHA);
    expect(data.rules.some((rule) => rule.token === "keyword")).toBe(true);
    expect(data.rules.some((rule) => rule.token === "comment")).toBe(true);
    expect(data.colors["editor.background"]).toBeDefined();
    expect(data.colors["editor.selectionBackground"]).toBeDefined();
  });

  it("builds the editor from the palette, and keeps the Studio's own as they were", () => {
    const nord = monacoThemeData(findExplorerTheme("nord")!);
    expect(nord.colors["editor.background"]).toBe("#2e3440");
    expect(nord.colors["editor.foreground"]).toBe("#d8dee9");
    expect(nord.rules.find((rule) => rule.token === "keyword")).toEqual({ token: "keyword", foreground: "81A1C1" });
    expect(nord.rules.find((rule) => rule.token === "comment")).toEqual({ token: "comment", foreground: "616E88", fontStyle: "italic" });
    expect(monacoThemeData(findExplorerTheme("github-dark")!).rules.find((rule) => rule.token === "comment")).toEqual({ token: "comment", foreground: "8B949E" });
    // A selection given with its own alpha is used as given; an opaque one fades for the unfocused editor.
    expect(monacoThemeData(findExplorerTheme("github-light")!).colors["editor.selectionBackground"]).toBe("#0969da33");
    expect(nord.colors["editor.inactiveSelectionBackground"]).toBe("#434c5e8c");
    const dlway = monacoThemeData(findExplorerTheme(DLWAY_DARK)!);
    expect(dlway.colors["editor.background"]).toBe("#0B0B0F");
    expect(dlway.rules).toContainEqual({ token: "keyword", foreground: "A897FC" });
  });
});

const pack: IconPackData = {
  name: "Test",
  version: "1",
  source: "",
  license: "MIT",
  licenseText: "",
  file: "file",
  folder: "folder",
  folderOpen: "folder-open",
  fileNames: { "package.json": "npm", dockerfile: "docker", "ghost.txt": "not-drawn" },
  fileExtensions: { py: "python", ts: "typescript", "d.ts": "typescript-def", "test.ts": "test", md: "markdown" },
  folderNames: { src: "folder-src", github: "folder-github", tests: "folder-test", models: "folder-models" },
  folderNamesOpen: { src: "folder-src-open", github: "folder-github-open" },
  light: { file: "file-light", fileExtensions: { md: "markdown-light" }, folderNames: { src: "folder-src-light" } },
  icons: Object.fromEntries(
    ["file", "file-light", "folder", "folder-open", "npm", "docker", "python", "typescript", "typescript-def", "test", "markdown", "markdown-light", "folder-src", "folder-src-open", "folder-src-light", "folder-github", "folder-github-open", "folder-test", "folder-models"].map((name) => [name, `<svg data-icon="${name}"/>`]),
  ),
};

describe("File icons", () => {
  it("reads a file's name, then its longest extension, then falls back", () => {
    expect(fileIconName(pack, "package.json", "dark")).toBe("npm");
    expect(fileIconName(pack, "app/Dockerfile", "dark")).toBe("docker");
    expect(fileIconName(pack, "src/train.py", "dark")).toBe("python");
    expect(fileIconName(pack, "src/TRAIN.PY", "dark")).toBe("python");
    expect(fileIconName(pack, "types/api.d.ts", "dark")).toBe("typescript-def");
    expect(fileIconName(pack, "a.b.test.ts", "dark")).toBe("test");
    expect(fileIconName(pack, "model.ts", "dark")).toBe("typescript");
    expect(fileIconName(pack, "weights.bin", "dark")).toBe("file");
    expect(fileIconName(pack, "LICENSE", "dark")).toBe("file");
    // A dot file is its name, not an extension of nothing.
    expect(fileIconName(pack, ".py", "dark")).toBe("python");
    // An association the pack cannot draw falls back rather than showing nothing.
    expect(fileIconName(pack, "ghost.txt", "dark")).toBe("file");
  });

  it("gives a light theme what the pack swaps for it", () => {
    expect(fileIconName(pack, "README.md", "dark")).toBe("markdown");
    expect(fileIconName(pack, "README.md", "light")).toBe("markdown-light");
    expect(fileIconName(pack, "train.py", "light")).toBe("python");
    expect(fileIconName(pack, "weights.bin", "light")).toBe("file-light");
    expect(folderIconName(pack, "src", false, "light")).toBe("folder-src-light");
  });

  it("reads a folder's name, decorated or not, open or closed", () => {
    expect(folderIconName(pack, "src", false, "dark")).toBe("folder-src");
    expect(folderIconName(pack, "app/src", true, "dark")).toBe("folder-src-open");
    expect(folderIconName(pack, ".github", false, "dark")).toBe("folder-github");
    expect(folderIconName(pack, ".github", true, "dark")).toBe("folder-github-open");
    expect(folderIconName(pack, "__tests__", false, "dark")).toBe("folder-test");
    expect(folderIconName(pack, "_models", false, "dark")).toBe("folder-models");
    // No opened drawing for a named folder: it keeps the closed one, not the plain open folder.
    expect(folderIconName(pack, "tests", true, "dark")).toBe("folder-test");
    expect(folderIconName(pack, "whatever", false, "dark")).toBe("folder");
    expect(folderIconName(pack, "whatever", true, "dark")).toBe("folder-open");
  });

  it("hands an icon over as an image source", () => {
    const source = iconSource("test-pack", pack, "python");
    expect(source).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg data-icon="python"/>')}`);
    expect(iconSource("test-pack", pack, "python")).toBe(source);
    expect(iconSource("test-pack", pack, "nothing")).toBeNull();
  });

  it("knows its packs", () => {
    expect(isIconPackId("material")).toBe(true);
    expect(isIconPackId("nope")).toBe(false);
    expect(ICON_PACKS.map((info) => info.id)).toEqual(["badges", "minimal", "material", "catppuccin", "symbols"]);
  });

  // The packs that ship: what scripts/build-icon-packs.mjs wrote to public/icon-packs/.
  const files = [...new Set(ICON_PACKS.flatMap((info) => Object.values(info.files ?? {})))];
  it.each(files)("the %s pack is whole", (file) => {
    const shipped = JSON.parse(readFileSync(join(process.cwd(), "public", "icon-packs", `${file}.json`), "utf8")) as IconPackData;
    expect(shipped.license).toBe("MIT");
    expect(shipped.licenseText).toMatch(/Permission is hereby granted/);
    for (const name of [shipped.file, shipped.folder, shipped.folderOpen]) expect(shipped.icons[name], name).toBeDefined();
    const tables = [shipped.fileNames, shipped.fileExtensions, shipped.folderNames, shipped.folderNamesOpen, shipped.light?.fileNames ?? {}, shipped.light?.fileExtensions ?? {}, shipped.light?.folderNames ?? {}, shipped.light?.folderNamesOpen ?? {}];
    for (const table of tables) for (const [key, icon] of Object.entries(table)) expect(shipped.icons[icon], `${key} → ${icon}`).toBeDefined();
    for (const [name, svg] of Object.entries(shipped.icons)) {
      expect(svg.startsWith("<svg"), name).toBe(true);
      expect(/<script|\son\w+=|javascript:/i.test(svg), name).toBe(false);
    }
    // What this Studio is for has an icon of its own in every pack.
    for (const path of ["train.py", "model.js", "app.ts", "notebook.ipynb", "data.csv", "config.json", "README.md", "style.css", "index.html"]) {
      expect(fileIconName(shipped, path, "dark"), path).not.toBe(shipped.file);
    }
    expect(folderIconName(shipped, "src", false, "dark")).not.toBe(shipped.folder);
    expect(folderIconName(shipped, "node_modules", false, "dark")).not.toBe(shipped.folder);
  });
});

describe("Explorer appearance", () => {
  beforeEach(() => {
    localStorage.clear();
    resetExplorerAppearanceCache();
  });

  it("starts as the Studio's own look", () => {
    expect(getExplorerAppearance()).toEqual(DEFAULT_APPEARANCE);
    expect(DEFAULT_APPEARANCE).toEqual({ theme: AUTO_THEME, icons: "badges" });
  });

  it("keeps a choice, tells who listens, and ignores what it does not know", () => {
    let told = 0;
    const stop = subscribeExplorerAppearance(() => told++);
    setExplorerAppearance({ theme: "tokyo-night" });
    expect(getExplorerAppearance()).toEqual({ theme: "tokyo-night", icons: "badges" });
    setExplorerAppearance({ icons: "material" });
    expect(getExplorerAppearance()).toEqual({ theme: "tokyo-night", icons: "material" });
    expect(told).toBe(2);
    // The same choice again, and a choice that does not exist, change nothing.
    setExplorerAppearance({ icons: "material" });
    setExplorerAppearance({ theme: "no-such-theme", icons: "nope" as never });
    expect(told).toBe(2);
    expect(getExplorerAppearance()).toEqual({ theme: "tokyo-night", icons: "material" });
    stop();
    // It is still there for the next visit.
    resetExplorerAppearanceCache();
    expect(getExplorerAppearance()).toEqual({ theme: "tokyo-night", icons: "material" });
  });

  it("reads what was stored defensively", () => {
    localStorage.setItem("studio:explorerAppearance", JSON.stringify({ theme: "gone", icons: 7 }));
    expect(getExplorerAppearance()).toEqual(DEFAULT_APPEARANCE);
    localStorage.setItem("studio:explorerAppearance", "{not json");
    resetExplorerAppearanceCache();
    expect(getExplorerAppearance()).toEqual(DEFAULT_APPEARANCE);
  });

  it("takes over the theme a theme extension had set", () => {
    localStorage.setItem("studio:activeEditorTheme", "night-owl");
    expect(getExplorerAppearance()).toEqual({ theme: "night-owl", icons: "badges" });
  });

  it("is what the theme and icon extensions set", async () => {
    await installExtension("theme.dracula");
    setActiveEditorTheme("dracula");
    expect(getExplorerAppearance().theme).toBe("dracula");
    expect(getActiveEditorTheme()).toBe("dracula");
    // Switched off, the extension takes its theme with it.
    setExtensionEnabled("theme.dracula", false);
    expect(getExplorerAppearance().theme).toBe(AUTO_THEME);
    expect(getActiveEditorTheme()).toBeNull();

    await installExtension("studio.material-file-icons");
    expect(getExplorerAppearance().icons).toBe("material");
    uninstallExtension("studio.material-file-icons");
    expect(getExplorerAppearance().icons).toBe("badges");
    // A theme chosen in the Explorer itself is not an extension's to report.
    setExplorerAppearance({ theme: "nord" });
    expect(getActiveEditorTheme()).toBeNull();
  });
});
