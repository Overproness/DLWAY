import { describe, expect, it } from "vitest";
import { isStudioView, moduleOf, parseStudioPath, studioPath, type StudioView } from "../../lib/studio/views";

const VIEWS: StudioView[] = [
  "projects",
  "code",
  "search",
  "git",
  "copilot",
  "model",
  "experiments",
  "data",
  "connections",
  "prepflow",
  "pipelines",
  "research",
  "dashboard",
  "deploy",
  "finetune",
  "settings",
];

describe("Studio view addresses", () => {
  it("every view has an address that parses back to it", () => {
    for (const view of VIEWS) {
      expect(parseStudioPath(studioPath(view))).toEqual({ view, rest: null });
    }
  });

  it("a module's tools live under the module's address", () => {
    expect(studioPath("search")).toBe("/studio/explorer/search");
    expect(studioPath("git")).toBe("/studio/explorer/source-control");
    expect(studioPath("copilot")).toBe("/studio/explorer/copilot");
    expect(studioPath("connections")).toBe("/studio/datahub/connections");
    expect(studioPath("prepflow")).toBe("/studio/datahub/prepflow");
    // The tool, not the module with "search" left over.
    expect(parseStudioPath("/studio/explorer/search")).toEqual({ view: "search", rest: null });
    expect(parseStudioPath("/studio/datahub/prepflow")).toEqual({ view: "prepflow", rest: null });
  });

  it("carries the open section of Settings", () => {
    expect(studioPath("settings", "editor")).toBe("/studio/settings/editor");
    expect(parseStudioPath("/studio/settings/editor")).toEqual({ view: "settings", rest: "editor" });
    expect(parseStudioPath("/studio/settings")).toEqual({ view: "settings", rest: null });
  });

  it("names no view for the bare root, an unknown path, or a path outside Studio", () => {
    expect(parseStudioPath("/studio")).toBeNull();
    expect(parseStudioPath("/studio/")).toBeNull();
    expect(parseStudioPath("/studio/nowhere")).toBeNull();
    expect(parseStudioPath("/docs")).toBeNull();
    expect(parseStudioPath(null)).toBeNull();
  });

  it("tolerates a trailing slash and keeps the old account address working", () => {
    expect(parseStudioPath("/studio/datahub/")).toEqual({ view: "data", rest: null });
    expect(parseStudioPath("/studio/account")).toEqual({ view: "settings", rest: "profile" });
  });

  it("groups each tool under its sidebar module", () => {
    expect(moduleOf("search")).toBe("code");
    expect(moduleOf("git")).toBe("code");
    expect(moduleOf("copilot")).toBe("code");
    expect(moduleOf("connections")).toBe("data");
    expect(moduleOf("prepflow")).toBe("data");
    expect(moduleOf("pipelines")).toBe("pipelines");
  });

  it("recognises view ids arriving from other modules", () => {
    expect(isStudioView("deploy")).toBe(true);
    expect(isStudioView("user")).toBe(false);
    expect(isStudioView("toString")).toBe(false);
    expect(isStudioView(undefined)).toBe(false);
  });
});
