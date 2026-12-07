import { describe, expect, it } from "vitest";
import { FakeDirectory } from "../helpers/fakeFolder";
import { buildPortableProject, toSlug, type BuiltProject, type ExportInput } from "@/lib/portable/export";
import { RUNNER_FILES } from "@/lib/portable/runner/files.generated";
import { crc32, readZipDirectory, entryText } from "@/lib/dataHub/bundle/zip";
import { sha256 } from "@/lib/portable/hash";
import { PortableWriteError, planWrite, readProjectIndex, writePortableProject } from "@/lib/portable/write";
import { planZip, writeProjectZip } from "@/lib/portable/zip";
import { datasetManifestSchema, irSchema, projectConsistencyProblems, projectSchema, runConfigSchema } from "@/lib/portable/schema";
import { chain, classificationHead, images, tabular, withNode } from "./graphs";

const graph = withNode(chain(["input", { shape: "3" }], ["dense", { units: 4 }], ["dense", { units: 2, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n2"]);
const input = (over: Partial<ExportInput> = {}): ExportInput => ({
  projectId: "proj_1", projectName: "Demo", design: { id: "mg_1", name: "My First Model!", graph, training: { epochs: 3 } }, dataset: tabular(3, ["a", "b", "a", "b", "a", "b"]),
  now: new Date("2026-11-01T10:00:00.000Z"), runId: "run_1", ...over,
});
const built = async (over: Partial<ExportInput> = {}): Promise<BuiltProject> => {
  const result = await buildPortableProject(input(over));
  if (!result.ok) throw new Error(result.diagnostics.map((d) => d.message).join("; "));
  return result;
};
const asDir = (fake: FakeDirectory) => fake as unknown as FileSystemDirectoryHandle;
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const fileOf = (b: BuiltProject, path: string) => b.files.find((f) => f.path === path)!;

describe("a project whose pictures are known without being read", () => {
  const picture = (n: number) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n, n, n, n]);
  const pictures = chain(["input", { shape: "8,8,1" }], ["flatten"], ["dense", { units: 2, activation: "softmax" }]);
  const imageGraph = withNode(pictures, { id: "out", type: "output", config: classificationHead() }, ["n2"]);
  const imageInput = (over: Partial<ExportInput> = {}): ExportInput =>
    input({ design: { id: "mg_1", name: "Digits", graph: imageGraph, training: {} }, dataset: images(["0", "1", "0", "1"], [8, 8, 1]), readImage: async (ref) => picture(Number(ref.slice(1))), ...over });

  it("is the same project as one that read them: the same index, the same hashes, the pictures as references", async () => {
    const read = await buildPortableProject(imageInput());
    const known = await buildPortableProject(
      imageInput({
        readImage: async () => {
          throw new Error("a known picture was read");
        },
        knownImages: async (refs) => new Map(await Promise.all(refs.map(async (ref) => [ref, { sha256: await sha256(picture(Number(ref.slice(1)))), size: picture(0).byteLength, extension: "png" }] as const))),
      }),
    );
    if (!read.ok || !known.ok) throw new Error("the build failed");
    expect(known.project).toEqual(read.project);
    expect(known.references.map((r) => r.path)).toEqual(read.files.filter((f) => f.path.includes("/images/")).map((f) => f.path));
    expect(known.files.map((f) => f.path)).toEqual(read.files.filter((f) => !f.path.includes("/images/")).map((f) => f.path));
    expect(read.references).toEqual([]);
    expect(projectConsistencyProblems(known.project)).toEqual([]);
    // The index records every picture, and what the version weighs.
    for (const reference of known.references) expect(known.project.files[reference.path]).toBe(`sha256:${reference.sha256}`);
    expect(known.project.datasets[0].versions[0].bytes).toBe(read.project.datasets[0].versions[0].bytes);
  });
});

describe("toSlug", () => {
  it("makes a folder name that is lowercase, safe and never empty", () => {
    expect(toSlug("My First Model!", "x")).toBe("my-first-model");
    expect(toSlug("Café déjà vu", "x")).toBe("cafe-deja-vu");
    expect(toSlug("../../etc/passwd", "x")).toBe("etc-passwd");
    expect(toSlug("日本語", "design")).toBe("design");
    expect(toSlug("", "dataset")).toBe("dataset");
  });
});

describe("building the portable project", () => {
  it("makes every file of the layout, valid under the schemas, with an index that is true of them", async () => {
    const b = await built();
    expect(b.designSlug).toBe("my-first-model");
    const paths = b.files.map((f) => f.path);
    expect(paths).toEqual(expect.arrayContaining([
      "dlway.json", "dlway/designs/my-first-model/graph.json", "dlway/designs/my-first-model/ir.json", "dlway/designs/my-first-model/pytorch/model.py",
      "dlway/designs/my-first-model/pytorch/requirements.txt", "dlway/designs/my-first-model/pytorch/README.md", "dlway/env/environment.json",
      "dlway/runs/run_1/config.json", "dlway/datasets/table/v1/data.parquet", "dlway/datasets/table/v1/manifest.json",
      ...Object.keys(RUNNER_FILES).map((n) => `dlway/designs/my-first-model/pytorch/runner/${n}`),
    ]));
    expect(paths.at(-1)).toBe("dlway.json");
    expect(new Set(paths).size).toBe(paths.length);
    expect(irSchema.safeParse(JSON.parse(text(fileOf(b, "dlway/designs/my-first-model/ir.json").bytes))).success).toBe(true);
    expect(datasetManifestSchema.safeParse(JSON.parse(text(fileOf(b, "dlway/datasets/table/v1/manifest.json").bytes))).success).toBe(true);
    expect(runConfigSchema.safeParse(JSON.parse(text(fileOf(b, "dlway/runs/run_1/config.json").bytes))).success).toBe(true);
    const index = projectSchema.parse(JSON.parse(text(fileOf(b, "dlway.json").bytes)));
    expect(projectConsistencyProblems(index)).toEqual([]);
    expect(index).toMatchObject({ format: "dlway-project", id: "proj_1", name: "Demo", revision: 1, designs: [{ id: "mg_1", slug: "my-first-model", portable: true, notPortable: [] }] });
    // Every file but the index is listed with the hash of its bytes.
    expect(Object.keys(index.files).sort()).toEqual(paths.filter((p) => p !== "dlway.json").sort());
    for (const f of b.files.filter((f) => f.path !== "dlway.json")) expect(index.files[f.path]).toBe(`sha256:${await sha256(f.bytes)}`);
    expect(index.designs[0].irHash).toBe(b.irHash);
  });

  it("is deterministic: the same design, data and clock make the same bytes", async () => {
    const [a, b] = await Promise.all([built(), built()]);
    expect(a.files.map((f) => f.path)).toEqual(b.files.map((f) => f.path));
    for (const f of a.files) expect(Buffer.from(f.bytes).equals(Buffer.from(fileOf(b, f.path).bytes)), f.path).toBe(true);
  });

  it("stamps model.py with the design's name and the IR's hash, and writes the commands to start a run", async () => {
    const b = await built();
    const model = text(fileOf(b, "dlway/designs/my-first-model/pytorch/model.py").bytes);
    expect(model).toContain("Design: My First Model!");
    expect(model).toContain(`ir.json: ${b.irHash}`);
    expect(b.commands).toEqual([
      "python -m pip install -r dlway/designs/my-first-model/pytorch/requirements.txt",
      "python dlway/designs/my-first-model/pytorch/runner/self_check.py --design dlway/designs/my-first-model",
      "python dlway/designs/my-first-model/pytorch/runner/train.py --run dlway/runs/run_1",
    ]);
    expect(text(fileOf(b, "dlway/designs/my-first-model/pytorch/README.md").bytes)).toContain("train.py --run dlway/runs/run_1");
  });

  it("can leave the pending run out", async () => {
    const b = await built({ createRun: false });
    expect(b.run).toBeNull();
    expect(b.files.some((f) => f.path.startsWith("dlway/runs/"))).toBe(false);
  });

  it("keeps what the project already had when exporting another design, and bumps the revision", async () => {
    const first = await built();
    const second = await built({ previous: first.project, design: { id: "mg_2", name: "Second", graph, training: {} }, dataset: tabular(3, ["x", "y", "x", "y"]), runId: "run_2" });
    expect(second.project.revision).toBe(2);
    expect(second.project.designs.map((d) => d.id)).toEqual(["mg_1", "mg_2"]);
    // The same dataset (same folder, same version number) is replaced by the new rows, not listed twice.
    expect(second.project.datasets.map((d) => [d.id, d.versions.length])).toEqual([["ds_table", 1]]);
    expect(second.project.datasets[0].versions[0].contentHash).not.toBe(first.project.datasets[0].versions[0].contentHash);
    // The first design's files are still recorded, with the hashes they were written with.
    for (const [path, hash] of Object.entries(first.project.files)) if (path.startsWith("dlway/designs/my-first-model/")) expect(second.project.files[path]).toBe(hash);
  });

  it("returns the compiler's diagnostics, and no files, for a design that is not portable", async () => {
    const lstm = withNode(graph, { id: "lstm1", type: "lambda", config: {} }, ["n1"]);
    const result = await buildPortableProject(input({ design: { id: "mg_1", name: "x", graph: lstm, training: {} } }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics.map((d) => [d.nodeId, d.code])).toEqual([["lstm1", "unsupported-layer"]]);
  });
});

describe("writing to a folder", () => {
  it("writes every file into an empty folder, indexes last, and reads each back", async () => {
    const b = await built();
    const fake = new FakeDirectory();
    const plan = await planWrite(asDir(fake), b, null);
    expect(plan.files.every((f) => f.status === "new")).toBe(true);
    const order: string[] = [];
    const report = await writePortableProject(asDir(fake), b, null, {}, (_d, _t, path) => order.push(path));
    expect(report.written.map((w) => w.path)).toEqual([...b.files.filter((f) => f.path !== "dlway.json").map((f) => f.path), "dlway.json"]);
    expect(order.at(-1)).toBe("dlway.json");
    expect(report.kept).toEqual([]);
    const index = await readProjectIndex(asDir(fake));
    expect(index?.revision).toBe(1);
    expect(index?.designs[0].slug).toBe("my-first-model");
  });

  it("writes nothing the second time, because nothing changed", async () => {
    const b = await built();
    const fake = new FakeDirectory();
    await writePortableProject(asDir(fake), b, null);
    const previous = await readProjectIndex(asDir(fake));
    const again = await built({ previous });
    const report = await writePortableProject(asDir(fake), again, previous);
    expect(report.written.map((w) => w.path)).toEqual(["dlway.json"]);
    expect(report.unchanged.length).toBe(b.files.length - 1);
    expect((await readProjectIndex(asDir(fake)))?.revision).toBe(2);
  });

  describe("an edited file", () => {
    const setup = async () => {
      const first = await built();
      const fake = new FakeDirectory();
      await writePortableProject(asDir(fake), first, null);
      const model = await (await (await (await (await fake.getDirectoryHandle("dlway")).getDirectoryHandle("designs")).getDirectoryHandle("my-first-model")).getDirectoryHandle("pytorch")).getFileHandle("model.py");
      const writable = await model.createWritable();
      await writable.write("# edited by hand\n");
      await writable.close();
      const previous = await readProjectIndex(asDir(fake));
      // A change to the design (more units) so the exporter has a new model.py to write.
      const changed = withNode(chain(["input", { shape: "3" }], ["dense", { units: 6 }], ["dense", { units: 2, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n2"]);
      const second = await built({ previous, design: { id: "mg_1", name: "My First Model!", graph: changed, training: { epochs: 3 } } });
      return { fake, previous, second, model };
    };
    const MODEL = "dlway/designs/my-first-model/pytorch/model.py";

    it("is reported as edited, and kept when nobody decides", async () => {
      const { fake, previous, second, model } = await setup();
      const plan = await planWrite(asDir(fake), second, previous);
      expect(plan.conflicts.map((c) => [c.path, c.status])).toEqual([[MODEL, "edited"]]);
      const report = await writePortableProject(asDir(fake), second, previous);
      expect(report.kept).toEqual([MODEL]);
      expect(text(new Uint8Array(await (await model.getFile()).arrayBuffer()))).toBe("# edited by hand\n");
      // The index still records the old hash, so the file is still "edited" next time.
      const index = await readProjectIndex(asDir(fake));
      expect(index?.files[MODEL]).toBe(previous?.files[MODEL]);
    });

    it("is replaced when the person says Replace", async () => {
      const { fake, previous, second, model } = await setup();
      const report = await writePortableProject(asDir(fake), second, previous, { [MODEL]: "replace" });
      expect(report.written.map((w) => w.path)).toContain(MODEL);
      expect(text(new Uint8Array(await (await model.getFile()).arrayBuffer()))).toContain("nn.Linear(3, 6");
      expect((await readProjectIndex(asDir(fake)))?.files[MODEL]).toBe(`sha256:${await sha256(fileOf(second, MODEL).bytes)}`);
    });

    it("is kept beside the new one when the person says Keep both", async () => {
      const { fake, previous, second, model } = await setup();
      const report = await writePortableProject(asDir(fake), second, previous, { [MODEL]: "keep-both" });
      expect(report.keptBoth).toEqual([[MODEL, "dlway/designs/my-first-model/pytorch/model (2).py"]]);
      expect(text(new Uint8Array(await (await model.getFile()).arrayBuffer()))).toBe("# edited by hand\n");
      expect((await readProjectIndex(asDir(fake)))?.files[MODEL]).toBe(previous?.files[MODEL]);
    });
  });

  it("treats a file that was there before, and not ours, as a conflict too", async () => {
    const b = await built();
    const fake = new FakeDirectory();
    const readme = await (await (await (await (await fake.getDirectoryHandle("dlway", { create: true })).getDirectoryHandle("designs", { create: true })).getDirectoryHandle("my-first-model", { create: true })).getDirectoryHandle("pytorch", { create: true })).getFileHandle("README.md", { create: true });
    const writable = await readme.createWritable();
    await writable.write("mine");
    await writable.close();
    const plan = await planWrite(asDir(fake), b, null);
    expect(plan.conflicts.map((c) => [c.path, c.status])).toEqual([["dlway/designs/my-first-model/pytorch/README.md", "foreign"]]);
  });

  it("refuses to build on a dlway.json that is not ours, or is newer, or changed since it was read", async () => {
    const b = await built();
    const broken = new FakeDirectory();
    const file = await broken.getFileHandle("dlway.json", { create: true });
    const w = await file.createWritable();
    await w.write("{ not json");
    await w.close();
    await expect(writePortableProject(asDir(broken), b, null)).rejects.toMatchObject({ code: "INDEX_INVALID" });
    expect(await (await broken.getFileHandle("dlway.json")).getFile().then((f) => f.text())).toBe("{ not json");

    const newer = new FakeDirectory();
    const nf = await newer.getFileHandle("dlway.json", { create: true });
    const nw = await nf.createWritable();
    await nw.write(JSON.stringify({ format: "dlway-project", formatVersion: 2 }));
    await nw.close();
    await expect(writePortableProject(asDir(newer), b, null)).rejects.toMatchObject({ code: "INDEX_NEWER" });

    const fake = new FakeDirectory();
    await writePortableProject(asDir(fake), b, null);
    // Another app wrote the project after this one read it (it read `null`, the folder now has revision 1).
    await expect(writePortableProject(asDir(fake), await built(), null)).rejects.toMatchObject({ code: "INDEX_STALE" });
  });

  it("says which file failed and what had landed, and leaves the old index alone", async () => {
    const b = await built();
    const fake = new FakeDirectory();
    fake.failures.set("model.py", "throw");
    const error = await writePortableProject(asDir(fake), b, null).catch((e) => e);
    expect(error).toBeInstanceOf(PortableWriteError);
    expect(error.code).toBe("WRITE_FAILED");
    expect(error.message).toMatch(/dlway\/designs\/my-first-model\/pytorch\/model\.py was not written: The disk is full/);
    expect(error.written.length).toBeGreaterThan(0);
    expect(await readProjectIndex(asDir(fake))).toBeNull();
    const short = new FakeDirectory();
    short.failures.set("ir.json", "short");
    await expect(writePortableProject(asDir(short), b, null)).rejects.toThrow(/written incompletely/);
  });
});

describe("the zip", () => {
  const collect = () => {
    const chunks: Uint8Array[] = [];
    return { sink: async (c: Uint8Array) => void chunks.push(c.slice()), blob: () => new Blob(chunks as BlobPart[]) };
  };

  it("holds every file, and opens in any unzip: names, sizes and CRCs are right", async () => {
    const b = await built();
    const out = collect();
    const result = await writeProjectZip(b, out.sink);
    expect(result.excluded).toEqual([]);
    const blob = out.blob();
    const entries = await readZipDirectory(blob);
    expect(entries.map((e) => e.name).sort()).toEqual(b.files.map((f) => f.path).sort());
    expect(await entryText(blob, entries.find((e) => e.name === "dlway.json")!)).toBe(text(fileOf(b, "dlway.json").bytes));
    for (const entry of entries) {
      const file = fileOf(b, entry.name);
      expect(entry.size).toBe(file.bytes.byteLength);
      expect(entry.crc).toBe(crc32(file.bytes));
      expect(entry.method).toBe(0);
    }
  });

  it("leaves a dataset over the size limit out, and says in dlway.json that it is stored outside", async () => {
    const b = await built();
    const plan = await planZip(b, { dataBytes: 10 });
    expect(plan.excluded).toHaveLength(1);
    expect(plan.excluded[0].path).toBe("dlway/datasets/table/v1");
    expect(plan.excluded[0].reason).toMatch(/GB is more than the/);
    expect(plan.files.some((f) => f.path.startsWith("dlway/datasets/"))).toBe(false);
    const index = projectSchema.parse(JSON.parse(text(plan.files.at(-1)!.bytes)));
    expect(index.datasets[0].versions[0].storage).toBe("external");
    expect(Object.keys(index.files).some((p) => p.startsWith("dlway/datasets/"))).toBe(false);
    expect(projectConsistencyProblems(index)).toEqual([]);
    // The project on disk is untouched by the zip's plan.
    expect(b.project.datasets[0].versions[0].storage).toBe("folder");
  });

  it("leaves a dataset out when it has more files than a zip holds", async () => {
    const plan = await planZip(await built(), { entries: 5 });
    expect(plan.excluded[0].reason).toMatch(/more than a zip can hold/);
  });
});
