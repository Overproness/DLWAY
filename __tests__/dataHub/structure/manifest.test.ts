import { describe, it, expect } from "vitest";
import { buildManifestDataFrame, extractColumnValue } from "../../../lib/dataHub/structure/manifest";
import { dataFrameToCsv } from "../../../lib/dataHub/transform/dataFrameToCsv";

describe("lib/dataHub/structure/manifest.ts", () => {
  describe("extractColumnValue", () => {
    it("returns the first capture group when the regex matches", () => {
      expect(extractColumnValue("dashcam/scene_01/frame_001.jpg", "scene_(\\d+)")).toBe("01");
    });

    it("returns null when the regex doesn't match", () => {
      expect(extractColumnValue("readme.md", "scene_(\\d+)")).toBeNull();
    });

    it("returns null for an invalid regex rather than throwing", () => {
      expect(extractColumnValue("a.jpg", "(unterminated[")).toBeNull();
    });

    it("returns null for an empty regex", () => {
      expect(extractColumnValue("a.jpg", "")).toBeNull();
    });
  });

  describe("buildManifestDataFrame", () => {
    it("builds one row per path with path/role/split/size_bytes plus every extracted column", () => {
      const df = buildManifestDataFrame({
        paths: ["scene_01/a.jpg", "scene_02/b.jpg", "readme.md"],
        sizeByPath: { "scene_01/a.jpg": 100, "scene_02/b.jpg": 200, "readme.md": 10 },
        roleByPath: { "scene_01/a.jpg": "image", "scene_02/b.jpg": "image" },
        splitByPath: { "scene_01/a.jpg": "train", "scene_02/b.jpg": "val" },
        extractedColumns: [{ id: "c1", name: "scene_id", regex: "scene_(\\d+)" }],
      });

      expect(df.rowCount).toBe(3);
      const colNames = df.columns.map((c) => c.name);
      expect(colNames).toEqual(["path", "role", "split", "size_bytes", "scene_id"]);

      const row = (i: number) => Object.fromEntries(df.columns.map((c) => [c.name, c.values[i]]));
      expect(row(0)).toEqual({ path: "scene_01/a.jpg", role: "image", split: "train", size_bytes: 100, scene_id: "01" });
      expect(row(1)).toEqual({ path: "scene_02/b.jpg", role: "image", split: "val", size_bytes: 200, scene_id: "02" });
      // readme.md has no role/split assignment and no scene match — nulls, not empty strings/0.
      expect(row(2)).toEqual({ path: "readme.md", role: null, split: null, size_bytes: 10, scene_id: null });
    });

    it("omits an extracted column with no name (not yet configured) rather than emitting a blank header", () => {
      const df = buildManifestDataFrame({
        paths: ["a.jpg"],
        sizeByPath: { "a.jpg": 1 },
        roleByPath: {},
        splitByPath: {},
        extractedColumns: [{ id: "c1", name: "", regex: "(.*)" }],
      });
      expect(df.columns.map((c) => c.name)).toEqual(["path", "role", "split", "size_bytes"]);
    });

    it("omits width/height columns entirely when dimensionsByPath is absent", () => {
      const df = buildManifestDataFrame({
        paths: ["a.jpg"],
        sizeByPath: { "a.jpg": 1 },
        roleByPath: { "a.jpg": "image" },
        splitByPath: {},
        extractedColumns: [],
      });
      expect(df.columns.map((c) => c.name)).toEqual(["path", "role", "split", "size_bytes"]);
    });

    it("omits width/height columns when dimensionsByPath is an empty object (nothing decoded yet)", () => {
      const df = buildManifestDataFrame({
        paths: ["a.jpg"],
        sizeByPath: { "a.jpg": 1 },
        roleByPath: { "a.jpg": "image" },
        splitByPath: {},
        extractedColumns: [],
        dimensionsByPath: {},
      });
      expect(df.columns.map((c) => c.name)).toEqual(["path", "role", "split", "size_bytes"]);
    });

    it("adds width/height columns once dimensionsByPath has at least one entry, with real values and nulls where absent", () => {
      const df = buildManifestDataFrame({
        paths: ["a.jpg", "b.jpg", "readme.md"],
        sizeByPath: { "a.jpg": 1, "b.jpg": 2, "readme.md": 3 },
        roleByPath: { "a.jpg": "image", "b.jpg": "image" },
        splitByPath: {},
        extractedColumns: [],
        dimensionsByPath: { "a.jpg": { width: 1024, height: 768 } },
      });
      expect(df.columns.map((c) => c.name)).toEqual(["path", "role", "split", "size_bytes", "width", "height"]);
      const row = (i: number) => Object.fromEntries(df.columns.map((c) => [c.name, c.values[i]]));
      expect(row(0)).toMatchObject({ width: 1024, height: 768 });
      expect(row(1)).toMatchObject({ width: null, height: null }); // b.jpg wasn't decoded yet
      expect(row(2)).toMatchObject({ width: null, height: null }); // readme.md was never a candidate
    });

    it("keeps a real decode failure (null) distinct from never-attempted, both rendering as null cells", () => {
      const df = buildManifestDataFrame({
        paths: ["corrupt.jpg"],
        sizeByPath: { "corrupt.jpg": 1 },
        roleByPath: { "corrupt.jpg": "image" },
        splitByPath: {},
        extractedColumns: [],
        dimensionsByPath: { "corrupt.jpg": null },
      });
      const row0 = Object.fromEntries(df.columns.map((c) => [c.name, c.values[0]]));
      expect(row0).toMatchObject({ width: null, height: null });
    });

    it("produces a DataFrame that dataFrameToCsv can serialize correctly, reusing the existing tested serializer", () => {
      const df = buildManifestDataFrame({
        paths: ["a.jpg", "b,comma.jpg"],
        sizeByPath: { "a.jpg": 5, "b,comma.jpg": 6 },
        roleByPath: { "a.jpg": "image" },
        splitByPath: {},
        extractedColumns: [],
      });
      const csv = dataFrameToCsv(df);
      expect(csv).toBe('path,role,split,size_bytes\na.jpg,image,,5\n"b,comma.jpg",,,6\n');
    });
  });
});
