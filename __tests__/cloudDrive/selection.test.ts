import { describe, expect, it } from "vitest";
import { exportChoices, unsupportedReason } from "@/lib/cloudDrive/google/exportFormats";
import { defaultLayout, importName, summarizeDrive, suggestDriveName, toImportInputs, toPicked, uniquePaths, withExport, type PickedItem } from "@/lib/cloudDrive/selection";
import type { DriveItem } from "@/lib/cloudDrive/types";

const item = (name: string, extra: Partial<DriveItem> = {}): DriveItem => ({ id: name, name, folder: false, size: 10, revision: "r1", modifiedTime: null, ...extra });
const SHEET = "application/vnd.google-apps.spreadsheet";
const DOC = "application/vnd.google-apps.document";
const account = { id: "google:p1", label: "a@example.com" };

describe("Google's own file types", () => {
  it("come in as formats Data Hub reads", () => {
    expect(exportChoices(SHEET).map((c) => c.extension)).toEqual([".xlsx", ".csv"]);
    expect(exportChoices(DOC).map((c) => c.extension)).toEqual([".docx", ".md"]);
    expect(exportChoices("application/vnd.google-apps.presentation").map((c) => c.extension)).toEqual([".pdf"]);
    expect(exportChoices("application/vnd.google-apps.drawing").map((c) => c.extension)).toEqual([".png"]);
  });

  it("say why the others can't", () => {
    expect(unsupportedReason("application/vnd.google-apps.form")).toMatch(/Responses/);
    expect(unsupportedReason("application/vnd.google-apps.site")).toMatch(/doesn't let apps/);
    expect(unsupportedReason(SHEET)).toBeNull();
    expect(unsupportedReason("text/csv")).toBeNull();
  });

  it("are named for the format they come in as, once", () => {
    expect(importName({ name: "Budget", mimeType: SHEET })).toBe("Budget.xlsx");
    expect(importName({ name: "Budget.xlsx", mimeType: SHEET })).toBe("Budget.xlsx");
    expect(importName({ name: "a/b", mimeType: "text/csv" })).toBe("a-b");
    const picked = withExport(toPicked(item("Budget", { mimeType: SHEET })), "text/csv");
    expect(picked.path).toBe("Budget.csv");
  });
});

describe("what is picked", () => {
  it("becomes one dataset per file for tables, together for pictures, documents, mixes and folders", () => {
    const tables = [toPicked(item("a.csv")), toPicked(item("b.parquet")), toPicked(item("Sheet", { mimeType: SHEET }))];
    expect(defaultLayout(tables, false)).toBe("each");
    expect(defaultLayout([toPicked(item("a.png")), toPicked(item("b.png"))], false)).toBe("folder");
    expect(defaultLayout([toPicked(item("a.csv")), toPicked(item("b.png"))], false)).toBe("folder");
    expect(defaultLayout(tables, true)).toBe("folder");
    expect(defaultLayout([toPicked(item("a.png"))], false)).toBe("each");
  });

  it("keeps two files of one name apart", () => {
    expect(uniquePaths(["a.csv", "A.csv", "a.csv", "dir/x", "dir/x"])).toEqual(["a.csv", "A (2).csv", "a (3).csv", "dir/x", "dir/x (2)"]);
  });

  it("leaves out what can't be read, and says why", () => {
    const summary = summarizeDrive([toPicked(item("ok.csv")), toPicked(item("locked.csv", { canDownload: false })), toPicked(item("Form", { mimeType: "application/vnd.google-apps.form" }))]);
    expect(summary.items.map((i) => i.name)).toEqual(["ok.csv"]);
    expect(summary.blocked.map((b) => b.item.name)).toEqual(["locked.csv", "Form"]);
    expect(summary.bytes).toBe(10);
  });

  it("suggests a name", () => {
    expect(suggestDriveName([toPicked(item("sales.csv"))], "Google Drive")).toBe("sales");
    const folder: PickedItem[] = [toPicked(item("a.jpg"), "coco"), toPicked(item("b.jpg"), "coco")];
    expect(suggestDriveName(folder, "OneDrive")).toBe("coco");
  });

  it("plans one job per file, each with its own name, and nothing secret in them", () => {
    const inputs = toImportInputs([toPicked(item("a.csv")), toPicked(item("b.csv"))], { provider: "google", account, layout: "each", datasetName: "x" });
    expect(inputs).toHaveLength(2);
    expect(inputs.map((i) => [i.layout, i.datasetName, i.items[0].path])).toEqual([
      ["single", "a", "a.csv"],
      ["single", "b", "b.csv"],
    ]);
    expect(JSON.stringify(inputs)).not.toMatch(/token|Bearer|resourceKey/i);
  });

  it("plans one job for a folder, with paths and folders relative to what was picked", () => {
    const picked = [toPicked(item("a.jpg", { path: "images/a.jpg" }), "coco"), toPicked(item("i.json", { path: "annotations/i.json" }), "coco")];
    const [input] = toImportInputs(picked, { provider: "microsoft", account, layout: "folder", datasetName: "coco", folders: [{ id: "f1", path: "coco/" }] });
    expect(input.layout).toBe("folder");
    expect(input.items.map((i) => i.path)).toEqual(["images/a.jpg", "annotations/i.json"]);
    expect(input.folders).toEqual([{ id: "f1", path: "" }]);
  });
});
