import { describe, it, expect } from "vitest";
import { detectTemplates } from "../../../lib/dataHub/structure/detectTemplate";

describe("lib/dataHub/structure/detectTemplate.ts", () => {
  it("detects ImageFolder from >=2 class-labeled subfolders of only-image files", () => {
    const paths = [
      "train/cats/0001.jpg",
      "train/cats/0002.jpg",
      "train/dogs/0001.jpg",
      "train/dogs/0002.jpg",
    ];
    const results = detectTemplates(paths);
    const imagefolder = results.find((r) => r.templateId === "imagefolder");
    expect(imagefolder).toBeDefined();
    expect(imagefolder!.confidence).toBe(1); // every file in the tree is in a qualifying class dir
    expect(imagefolder!.suggestedRules).toEqual([{ id: "imagefolder-0", role: "image", pattern: "**/*.jpg" }]);
  });

  it("does not detect ImageFolder when only one subfolder qualifies", () => {
    const results = detectTemplates(["train/cats/0001.jpg", "notes.txt"]);
    expect(results.find((r) => r.templateId === "imagefolder")).toBeUndefined();
  });

  it("does not detect ImageFolder when a class dir has a non-image file mixed in", () => {
    const paths = ["train/cats/0001.jpg", "train/cats/label.txt", "train/dogs/0001.jpg"];
    expect(detectTemplates(paths).find((r) => r.templateId === "imagefolder")).toBeUndefined();
  });

  it("detects COCO from a JSON file alongside images, with a capped, disclosed-heuristic confidence", () => {
    const paths = ["images/0001.jpg", "images/0002.jpg", "annotations.json"];
    const results = detectTemplates(paths);
    const coco = results.find((r) => r.templateId === "coco");
    expect(coco).toBeDefined();
    expect(coco!.confidence).toBeLessThan(0.7); // path-only heuristic, not content-verified
    expect(coco!.suggestedRules).toEqual([
      { id: "coco-json", role: "annotation", pattern: "annotations.json" },
      { id: "coco-image-0", role: "image", pattern: "**/*.jpg" },
    ]);
  });

  it("prefers a filename containing 'annotation' when multiple JSON files exist", () => {
    const results = detectTemplates(["images/0001.jpg", "meta.json", "annotations.json"]);
    const coco = results.find((r) => r.templateId === "coco");
    expect(coco!.suggestedRules[0]).toEqual({ id: "coco-json", role: "annotation", pattern: "**/*.json" });
  });

  it("detects YOLO from images/ files with a real matching labels/ .txt at the derived path", () => {
    const paths = [
      "ds/images/train/0001.jpg",
      "ds/images/train/0002.jpg",
      "ds/labels/train/0001.txt",
      "ds/labels/train/0002.txt",
    ];
    const results = detectTemplates(paths);
    const yolo = results.find((r) => r.templateId === "yolo");
    expect(yolo).toBeDefined();
    expect(yolo!.confidence).toBe(1); // every image has a real matching label file
    expect(yolo!.suggestedRules).toEqual([
      { id: "yolo-image-0", role: "image", pattern: "**/*.jpg" },
      { id: "yolo-label", role: "label", pattern: "**/*.txt" },
    ]);
  });

  it("computes a real, non-1.0 YOLO confidence when only some images have a matching label file", () => {
    const paths = ["images/0001.jpg", "images/0002.jpg", "images/0003.jpg", "labels/0001.txt"];
    const yolo = detectTemplates(paths).find((r) => r.templateId === "yolo");
    expect(yolo!.confidence).toBeCloseTo(1 / 3, 2);
  });

  it("does not detect YOLO when an images/ dir exists but no label file matches by derived path", () => {
    const paths = ["images/0001.jpg", "labels/9999.txt"]; // a labels dir exists, but nothing corresponds
    expect(detectTemplates(paths).find((r) => r.templateId === "yolo")).toBeUndefined();
  });

  it("does not detect YOLO when there's no images/ directory segment at all", () => {
    expect(detectTemplates(["train/0001.jpg", "labels/0001.txt"]).find((r) => r.templateId === "yolo")).toBeUndefined();
  });

  it("detects Pascal VOC from JPEGImages/ files with a real matching Annotations/ .xml by basename", () => {
    const paths = [
      "VOCdevkit/VOC2012/JPEGImages/0001.jpg",
      "VOCdevkit/VOC2012/JPEGImages/0002.jpg",
      "VOCdevkit/VOC2012/Annotations/0001.xml",
      "VOCdevkit/VOC2012/Annotations/0002.xml",
    ];
    const results = detectTemplates(paths);
    const voc = results.find((r) => r.templateId === "voc");
    expect(voc).toBeDefined();
    expect(voc!.confidence).toBe(1);
    expect(voc!.suggestedRules).toEqual([
      { id: "voc-xml", role: "annotation", pattern: "**/*.xml" },
      { id: "voc-image-0", role: "image", pattern: "**/*.jpg" },
    ]);
  });

  it("computes a real, non-1.0 VOC confidence when only some images have a matching annotation", () => {
    const paths = [
      "JPEGImages/0001.jpg",
      "JPEGImages/0002.jpg",
      "Annotations/0001.xml",
    ];
    const voc = detectTemplates(paths).find((r) => r.templateId === "voc");
    expect(voc!.confidence).toBeCloseTo(0.5, 2);
  });

  it("does not detect VOC when JPEGImages/ exists but no Annotations/ .xml matches by basename", () => {
    const paths = ["JPEGImages/0001.jpg", "Annotations/9999.xml"];
    expect(detectTemplates(paths).find((r) => r.templateId === "voc")).toBeUndefined();
  });

  it("does not detect VOC for a generically-named images/annotations layout (JPEGImages/Annotations naming matters)", () => {
    const paths = ["images/0001.jpg", "annotations/0001.xml"];
    expect(detectTemplates(paths).find((r) => r.templateId === "voc")).toBeUndefined();
  });

  it("detects HuggingFace from data/<split>-*.parquet files named for a recognized split", () => {
    const paths = ["data/train-00000-of-00001.parquet", "data/validation-00000-of-00001.parquet"];
    const results = detectTemplates(paths);
    const hf = results.find((r) => r.templateId === "huggingface");
    expect(hf).toBeDefined();
    expect(hf!.confidence).toBe(1);
    expect(hf!.reason).toContain("train");
    expect(hf!.reason).toContain("validation");
    expect(hf!.suggestedRules).toEqual([{ id: "huggingface-data-0", role: "data", pattern: "**/*.parquet" }]);
    expect(hf!.suggestedExtractedColumns).toEqual([{ name: "split", regex: "(train|validation|val|test)[._-]" }]);
    // The regex extraction claim needs to actually hold, not just be present as text — confirm it
    // extracts the real split name from a realistic HF Hub filename.
    const match = "data/train-00000-of-00001.parquet".match(new RegExp(hf!.suggestedExtractedColumns![0].regex));
    expect(match?.[1]).toBe("train");
  });

  it("computes a real, non-1.0 HuggingFace confidence when some data/ parquet files aren't split-named", () => {
    const paths = ["data/train.parquet", "data/validation.parquet", "data/other.parquet"];
    const hf = detectTemplates(paths).find((r) => r.templateId === "huggingface");
    expect(hf!.confidence).toBeCloseTo(2 / 3, 2);
  });

  it("does not detect HuggingFace when a data/ dir has parquet files but none are split-named", () => {
    expect(detectTemplates(["data/shard-0001.parquet"]).find((r) => r.templateId === "huggingface")).toBeUndefined();
  });

  it("does not detect HuggingFace for split-named parquet files outside a data/ directory", () => {
    expect(detectTemplates(["train.parquet", "validation.parquet"]).find((r) => r.templateId === "huggingface")).toBeUndefined();
  });

  it("detects Hive partitioning from key=value directory segments", () => {
    const paths = ["sales/year=2023/month=01/part-00000.parquet", "sales/year=2023/month=02/part-00001.parquet"];
    const results = detectTemplates(paths);
    const hive = results.find((r) => r.templateId === "hive-partition");
    expect(hive).toBeDefined();
    expect(hive!.confidence).toBe(1);
    expect(hive!.reason).toContain("year");
    expect(hive!.suggestedRules).toEqual([{ id: "hive-data-0", role: "data", pattern: "**/*.parquet" }]);
    expect(hive!.suggestedExtractedColumns).toEqual([{ name: "year", regex: "year=([^/]+)" }, { name: "month", regex: "month=([^/]+)" }]);
    // Confirm the suggested regex genuinely extracts the real partition value, not just a
    // plausible-looking string.
    const match = "sales/year=2023/month=01/part-00000.parquet".match(new RegExp(hive!.suggestedExtractedColumns![0].regex));
    expect(match?.[1]).toBe("2023");
  });

  it("computes a real, non-1.0 Hive confidence when only some files sit under partition folders", () => {
    const paths = ["logs/year=2023/a.parquet", "logs/year=2023/b.parquet", "logs/notes.txt"];
    const hive = detectTemplates(paths).find((r) => r.templateId === "hive-partition");
    expect(hive!.confidence).toBeCloseTo(2 / 3, 2);
  });

  it("does not detect Hive partitioning when no directory segment matches key=value", () => {
    expect(detectTemplates(["logs/2023/report.parquet"]).find((r) => r.templateId === "hive-partition")).toBeUndefined();
  });

  it("does not treat a filename containing '=' as a Hive partition segment", () => {
    // The "=" appears in the filename, not a directory segment — hivePartitionKeysOf only looks at dirs.
    expect(detectTemplates(["logs/report=final.parquet"]).find((r) => r.templateId === "hive-partition")).toBeUndefined();
  });

  it("leaves suggestedExtractedColumns absent (not an empty array) for detectors with no real column payload to suggest", () => {
    const paths = ["train/cats/0001.jpg", "train/cats/0002.jpg", "train/dogs/0001.jpg"];
    const imagefolder = detectTemplates(paths).find((r) => r.templateId === "imagefolder");
    expect(imagefolder!.suggestedExtractedColumns).toBeUndefined();
  });

  it("detects nothing for a flat pile of unrelated files", () => {
    expect(detectTemplates(["report.pdf", "notes.txt", "data.csv"])).toEqual([]);
  });

  it("returns an empty array for an empty tree", () => {
    expect(detectTemplates([])).toEqual([]);
  });

  it("sorts multiple detections highest-confidence first", () => {
    const paths = [
      "train/cats/0001.jpg", "train/cats/0002.jpg", "train/dogs/0001.jpg", "train/dogs/0002.jpg",
      "annotations.json",
    ];
    const results = detectTemplates(paths);
    expect(results.length).toBe(2);
    expect(results[0].confidence).toBeGreaterThanOrEqual(results[1].confidence);
  });
});
