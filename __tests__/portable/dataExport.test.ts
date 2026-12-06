import { parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { describe, expect, it } from "vitest";
import { HOLD_OUT_HELPER } from "@/components/studio/builder/tfCodeGenerator";
import { exportDatasetVersion, type KnownImage } from "@/lib/portable/data/exportVersion";
import { assignSplit, holdOutPositions } from "@/lib/portable/data/split";
import { canonicalJson, sha256 } from "@/lib/portable/hash";
import { fromBuilderGraph } from "@/lib/portable/ir/fromBuilderGraph";
import { datasetManifestSchema, type Ir } from "@/lib/portable/schema";
import { chain, classificationHead, images, tabular, withNode } from "./graphs";

const browserHoldOut = new Function(`${HOLD_OUT_HELPER}; return __holdOut;`)() as (rows: Record<string, unknown>[], column: string | null, fraction: number) => { train: Record<string, unknown>[]; val: Record<string, unknown>[] };
const buffer = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
const read = (bytes: Uint8Array) => parquetReadObjects({ file: buffer(bytes), compressors });

describe("the split every runtime reads", () => {
  const sorted = (perClass: number, classes: string[]) => classes.flatMap((label, k) => Array.from({ length: perClass }, (_, i) => ({ id: k * perClass + i, label })));

  it("holds out exactly the rows the generated code's own hold-out helper holds out", () => {
    const cases: [Record<string, unknown>[], string | null, number][] = [
      [sorted(30, ["a", "b", "c"]), "label", 0.2],
      [sorted(7, ["x", "y"]), "label", 0.2],
      [sorted(1, ["x", "y", "z"]), "label", 0.2],
      [sorted(50, ["only"]), "label", 0.3],
      [sorted(10, ["a", "b"]), null, 0.2],
      [[...sorted(3, ["a"]), ...sorted(40, ["b"]), ...sorted(2, ["c"])].map((r, i) => ({ ...r, id: i })), "label", 0.25],
      [[], "label", 0.2],
    ];
    for (const [rows, column, fraction] of cases) {
      const held = holdOutPositions(rows, column, fraction);
      const browser = browserHoldOut(rows, column, fraction);
      expect(rows.filter((_, i) => held.has(i)).map((r) => r.id)).toEqual(browser.val.map((r) => r.id));
      expect(rows.filter((_, i) => !held.has(i)).map((r) => r.id)).toEqual(browser.train.map((r) => r.id));
    }
  });

  it("splits a table with no split column 80/20 from every class, and never starves a class's training", () => {
    const records = sorted(30, ["a", "b", "c"]);
    const labels = assignSplit({ records, headers: ["id", "label"], holdOutColumn: "label", image: false });
    const count = (cls: string, split: string) => labels.filter((l, i) => l === split && records[i].label === cls).length;
    for (const cls of ["a", "b", "c"]) expect([count(cls, "train"), count(cls, "validation"), count(cls, "test")]).toEqual([24, 6, 0]);
  });

  it("follows a split column: train, val (as validation) and test, the rest unused, and holds out only when there is no val", () => {
    const records = ["train", "train", "val", "test", "other", "train", "train", "train"].map((split, id) => ({ id, label: id % 2 ? "a" : "b", split }));
    const headers = ["id", "label", "split"];
    expect(assignSplit({ records, headers, holdOutColumn: "label", image: false })).toEqual(["train", "train", "validation", "test", "excluded", "train", "train", "train"]);
    const noVal = records.map((r) => (r.split === "val" ? { ...r, split: "train" } : r));
    const labels = assignSplit({ records: noVal, headers, holdOutColumn: "label", image: false });
    expect(labels.filter((l) => l === "validation").length).toBeGreaterThan(0);
    expect(labels[3]).toBe("test");
    expect(labels[4]).toBe("excluded");
  });

  it("holds nothing out of an image dataset by itself", () => {
    const records = Array.from({ length: 20 }, (_, id) => ({ id, label: id % 2 ? "a" : "b" }));
    expect(new Set(assignSplit({ records, headers: ["id", "label"], holdOutColumn: "label", image: true }))).toEqual(new Set(["train"]));
  });
});

/** An IR compiled from a canvas graph and a table, so the data section is the compiler's. */
function irFor(dataset: ReturnType<typeof tabular>, features = 3): Ir {
  const g = withNode(chain(["input", { shape: String(features) }], ["dense", { units: 2, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n1"]);
  const result = fromBuilderGraph({ graph: g, designId: "mg_t", graphHash: `sha256:${"0".repeat(64)}`, dataset });
  if (!result.ok) throw new Error(result.diagnostics.map((d) => d.message).join("; "));
  return result.ir;
}

describe("exporting a tabular dataset version", () => {
  const dataset = { ...tabular(3, ["b", "a", "b", "a", "b", "a", "b", "a", "b", "a"]), datasetId: "ds_x", versionId: "dsv_9", versionNumber: 4, treeId: "tree_7" };
  dataset.records[2].f1 = "n/a"; // not a number: the browser reads it as 0

  it("writes data.parquet and a manifest that agree, with the columns the IR names", async () => {
    const ir = irFor(dataset);
    const out = await exportDatasetVersion({ ir, dataset, slug: "iris" });
    expect(out.files.map((f) => f.path)).toEqual(["dlway/datasets/iris/v4/data.parquet"]);
    const rows = await read(out.files[0].bytes);
    expect(rows).toHaveLength(10);
    expect(Object.keys(rows[0])).toEqual(["f0", "f1", "f2", "label", "__split"]);
    expect(rows[2].f1).toBe(0);
    expect(rows[0]).toMatchObject({ f0: 0, f1: 1, f2: 2, label: "b" });
    expect(rows.map((r) => r.label)).toEqual(dataset.records.map((r) => String(r.label)));
    expect(new Set(rows.map((r) => r.__split))).toEqual(new Set(["train", "validation"]));
    expect(rows.filter((r) => r.__split === "validation")).toHaveLength(2);
  });

  it("describes it in a manifest the schema accepts, with true hashes and the content hash of the spec", async () => {
    const ir = irFor(dataset);
    const { manifest, files, contentHash } = await exportDatasetVersion({ ir, dataset, slug: "iris" });
    expect(datasetManifestSchema.safeParse(manifest).success).toBe(true);
    expect(manifest).toMatchObject({ datasetId: "ds_x", versionId: "dsv_9", versionNumber: 4, treeId: "tree_7", rows: 10, classes: ["a", "b"], roles: { features: ["f0", "f1", "f2"], target: "label", split: "__split" } });
    expect(manifest.schema.map((c) => [c.name, c.type])).toEqual([["f0", "double"], ["f1", "double"], ["f2", "double"], ["label", "string"], ["__split", "string"]]);
    expect(manifest.files[0]).toEqual({ path: files[0].path, sha256: `sha256:${await sha256(files[0].bytes)}`, bytes: files[0].bytes.byteLength });
    expect(contentHash).toBe(`sha256:${await sha256(canonicalJson([[manifest.files[0].path, manifest.files[0].sha256]]))}`);
  });

  it("is deterministic, and a changed cell changes the content hash", async () => {
    const ir = irFor(dataset);
    const a = await exportDatasetVersion({ ir, dataset, slug: "iris" });
    const b = await exportDatasetVersion({ ir, dataset, slug: "iris" });
    expect(Buffer.from(a.files[0].bytes).equals(Buffer.from(b.files[0].bytes))).toBe(true);
    expect(b.contentHash).toBe(a.contentHash);
    const edited = { ...dataset, records: dataset.records.map((r, i) => (i === 5 ? { ...r, f0: 99 } : r)) };
    expect((await exportDatasetVersion({ ir, dataset: edited, slug: "iris" })).contentHash).not.toBe(a.contentHash);
  });

  it("makes up ids when the dataset has none, and refuses what cannot be exported", async () => {
    const bare = tabular(3, ["a", "b", "a", "b"]);
    const out = await exportDatasetVersion({ ir: irFor(bare), dataset: bare, slug: "bare" });
    expect(out.manifest.datasetId).toBe("ds_bare");
    expect(out.manifest.versionId).toMatch(/^dsv_[0-9a-f]{16}$/);
    expect(out.manifest.versionNumber).toBe(1);
    await expect(exportDatasetVersion({ ir: irFor(bare), dataset: { ...bare, records: [] }, slug: "x" })).rejects.toThrow(/no rows/);
    await expect(exportDatasetVersion({ ir: irFor(bare), dataset: { ...bare, headers: ["label"], records: bare.records }, slug: "x" })).rejects.toThrow(/has no column “f0”, “f1”, “f2”, which the model reads/);
  });
});

const png = (n: number) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n, n, n, n]);

describe("exporting an image dataset version", () => {
  const labels = ["0", "1", "0", "1", "0", "1"];
  const dataset = images(labels, [8, 8, 1]);
  const g = withNode(chain(["input", { shape: "8,8,1" }], ["flatten"], ["dense", { units: 2, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n2"]);
  const result = fromBuilderGraph({ graph: g, designId: "mg_t", graphHash: `sha256:${"0".repeat(64)}`, dataset });
  if (!result.ok) throw new Error(result.diagnostics.map((d) => d.message).join("; "));
  const ir = result.ir;

  it("writes no sample_id column for pictures that have none", async () => {
    const bare = { ...dataset, headers: dataset.headers.filter((h) => h !== "sample_id") };
    const out = await exportDatasetVersion({ ir, dataset: bare, slug: "digits", readImage: async (ref) => png(Number(ref.slice(1))) });
    expect(Object.keys((await read(out.files.at(-1)!.bytes))[0])).toEqual(["path", "label", "__split"]);
    expect(out.manifest.schema.map((c) => c.name)).toEqual(["path", "label", "__split"]);
  });

  it("copies the images untouched under images/ and writes labels.parquet with their paths", async () => {
    const seen: string[] = [];
    const out = await exportDatasetVersion({
      ir, dataset, slug: "digits",
      readImage: async (ref) => {
        seen.push(ref);
        return png(Number(ref.slice(1)));
      },
    });
    expect(seen).toEqual(["m0", "m1", "m2", "m3", "m4", "m5"]);
    expect(out.files.map((f) => f.path)).toEqual([...Array.from({ length: 6 }, (_, i) => `dlway/datasets/digits/v1/images/00000${i}.png`), "dlway/datasets/digits/v1/labels.parquet"]);
    expect(Array.from(out.files[3].bytes)).toEqual(Array.from(png(3)));
    const rows = await read(out.files.at(-1)!.bytes);
    // The Data Hub's sample id travels with each picture's row, between the path and the label.
    expect(Object.keys(rows[0])).toEqual(["path", "sample_id", "label", "__split"]);
    expect(rows[0]).toEqual({ path: "images/000000.png", sample_id: "s0", label: "0", __split: "train" });
    expect(rows.map((r) => r.sample_id)).toEqual(["s0", "s1", "s2", "s3", "s4", "s5"]);
    expect(out.manifest.schema.map((c) => c.name)).toEqual(["path", "sample_id", "label", "__split"]);
    expect(datasetManifestSchema.safeParse(out.manifest).success).toBe(true);
    expect(out.manifest.roles.features).toEqual(["path"]);
    expect(out.manifest.files).toHaveLength(7);
    // An image dataset holds nothing out by itself: every row trains.
    expect(out.splits).toEqual({ train: 6, validation: 0, test: 0, excluded: 0 });
  });

  describe("pictures that are known without being read", () => {
    const hex = (bytes: Uint8Array) => sha256(bytes);
    const factsOf = async (refs: string[], skip: string[] = []) => {
      const known = new Map<string, KnownImage>();
      for (const ref of refs) if (!skip.includes(ref)) known.set(ref, { sha256: await hex(png(Number(ref.slice(1)))), size: png(Number(ref.slice(1))).byteLength, extension: "png" });
      return known;
    };

    it("records the same index and manifest as reading them, and reads none", async () => {
      const read: string[] = [];
      const reference = await exportDatasetVersion({ ir, dataset, slug: "digits", readImage: async (ref) => png(Number(ref.slice(1))) });
      const asked: string[][] = [];
      const lazy = await exportDatasetVersion({
        ir, dataset, slug: "digits",
        readImage: async (ref) => {
          read.push(ref);
          return png(Number(ref.slice(1)));
        },
        knownImages: async (refs) => {
          asked.push(refs);
          return factsOf(refs);
        },
      });
      expect(read).toEqual([]);
      expect(asked).toEqual([["m0", "m1", "m2", "m3", "m4", "m5"]]);
      // Only the labels file is in `files`; the pictures are references with their paths, hashes and sizes.
      expect(lazy.files.map((f) => f.path)).toEqual(["dlway/datasets/digits/v1/labels.parquet"]);
      expect(lazy.references.map((r) => r.path)).toEqual(reference.files.slice(0, 6).map((f) => f.path));
      expect(lazy.references.map((r) => r.mediaRef)).toEqual(["m0", "m1", "m2", "m3", "m4", "m5"]);
      // The version is the same version: same content hash, same manifest files, same id.
      expect(lazy.contentHash).toBe(reference.contentHash);
      expect(lazy.versionId).toBe(reference.versionId);
      expect(lazy.manifest).toEqual(reference.manifest);
      expect(Array.from(lazy.files[0].bytes)).toEqual(Array.from(reference.files.at(-1)!.bytes));
    });

    it("reads the pictures it was not told about, and names a known picture that is not an image", async () => {
      const read: string[] = [];
      const reference = await exportDatasetVersion({ ir, dataset, slug: "digits", readImage: async (ref) => png(Number(ref.slice(1))) });
      const mixed = await exportDatasetVersion({
        ir, dataset, slug: "digits",
        readImage: async (ref) => {
          read.push(ref);
          return png(Number(ref.slice(1)));
        },
        knownImages: (refs) => factsOf(refs, ["m1", "m4"]),
      });
      expect(read).toEqual(["m1", "m4"]);
      expect(mixed.references.map((r) => r.mediaRef)).toEqual(["m0", "m2", "m3", "m5"]);
      expect(mixed.files.map((f) => f.path)).toEqual(["dlway/datasets/digits/v1/images/000001.png", "dlway/datasets/digits/v1/images/000004.png", "dlway/datasets/digits/v1/labels.parquet"]);
      expect(mixed.contentHash).toBe(reference.contentHash);
      await expect(
        exportDatasetVersion({ ir, dataset, slug: "d", readImage: async () => png(0), knownImages: async () => new Map([["m2", { sha256: "0".repeat(64), size: 4, extension: null }]]) }),
      ).rejects.toThrow(/Row 3 of .* \(m2\) is not a PNG, JPEG/);
    });
  });

  it("refuses a file that is not an image, or a missing reader", async () => {
    await expect(exportDatasetVersion({ ir, dataset, slug: "d", readImage: async () => Uint8Array.from([1, 2, 3, 4]) })).rejects.toThrow(/not a PNG, JPEG/);
    await expect(exportDatasetVersion({ ir, dataset, slug: "d" })).rejects.toThrow(/way to read its images/);
  });
});
