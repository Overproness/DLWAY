// A project whose data file is not in the page: the engine wrote it to the browser's disk (a table too big for the page's memory) and the export holds it as a Blob reference.
// The zip streams it in, a piece at a time, and a folder is written from it the same way; what either holds is the project that has the bytes in hand, entry for entry.
import { describe, expect, it } from "vitest";
import { FakeDirectory } from "../helpers/fakeFolder";
import { buildPortableProject, type BuiltProject, type ExportInput } from "@/lib/portable/export";
import { crc32, entryBlob, readZipDirectory, entryText, ZipWriter } from "@/lib/dataHub/bundle/zip";
import { createBlobSink } from "@/lib/portable/blobSink";
import { sha256 } from "@/lib/portable/hash";
import { sha256Blob } from "@/lib/portable/sha256Stream";
import { planWrite, readProjectIndex, writePortableProject } from "@/lib/portable/write";
import { planZip, writeProjectZip, zipContentHash } from "@/lib/portable/zip";
import { projectConsistencyProblems, projectSchema } from "@/lib/portable/schema";
import { buildScript } from "@/lib/export/script";
import { buildNotebook } from "@/lib/export/notebook";
import { chain, classificationHead, tabular, withNode } from "./graphs";

const graph = withNode(chain(["input", { shape: "3" }], ["dense", { units: 4 }], ["dense", { units: 2, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n2"]);
const input = (): ExportInput => ({
  projectId: "proj_1", projectName: "Demo", design: { id: "mg_1", name: "My First Model!", graph, training: { epochs: 3 } }, dataset: tabular(3, ["a", "b", "a", "b", "a", "b"]),
  now: new Date("2026-11-01T10:00:00.000Z"), runId: "run_1",
});
const built = async (): Promise<BuiltProject> => {
  const result = await buildPortableProject(input());
  if (!result.ok) throw new Error(result.diagnostics.map((d) => d.message).join("; "));
  return result;
};

/** The same project with its data file taken out of `files` and held as a Blob reference. */
async function withBlobData(released: string[] = []) {
  const whole = await built();
  const data = whole.files.find((f) => f.path.endsWith("/data.parquet"))!;
  const blob = new Blob([data.bytes as BlobPart]);
  const reference = { path: data.path, sha256: await sha256(data.bytes), size: data.bytes.byteLength, mediaRef: `disk:${data.path}`, blob, release: async () => void released.push(data.path) };
  const onDisk: BuiltProject = { ...whole, files: whole.files.filter((f) => f !== data), references: [reference] };
  return { whole, onDisk, data, reference };
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("a data file held as a Blob on the browser's disk", () => {
  it("goes into the zip as the entry the bytes would be: same names, sizes and CRCs, data before dlway.json", async () => {
    const { whole, onDisk, data } = await withBlobData();
    const sink = createBlobSink(64);
    const result = await writeProjectZip(onDisk, sink.sink);
    expect(result.excluded).toEqual([]);
    const zip = sink.finish();
    const entries = await readZipDirectory(zip);
    expect(entries.map((e) => e.name).sort()).toEqual(whole.files.map((f) => f.path).sort());
    expect(entries.at(-1)!.name, "dlway.json is last").toBe("dlway.json");
    const entry = entries.find((e) => e.name === data.path)!;
    expect(entry.size).toBe(data.bytes.byteLength);
    expect(entry.crc).toBe(crc32(data.bytes));
    expect(await sha256Blob(await entryBlob(zip, entry))).toBe(await sha256(data.bytes));
    // the zip of the project that has the bytes in hand is the same, entry for entry
    const plain = createBlobSink(64);
    await writeProjectZip(whole, plain.sink);
    const same = await readZipDirectory(plain.finish());
    expect(new Map(entries.map((e) => [e.name, [e.size, e.crc]]))).toEqual(new Map(same.map((e) => [e.name, [e.size, e.crc]])));
    expect(await entryText(zip, entries.find((e) => e.name === "dlway.json")!)).toBe(text(whole.files.find((f) => f.path === "dlway.json")!.bytes));
  });

  it("counts against the zip's size limit with its version, which is then left out and recorded as stored outside", async () => {
    const { onDisk, reference } = await withBlobData();
    const plan = await planZip(onDisk, { dataBytes: reference.size - 1 });
    expect(plan.excluded.map((e) => e.path)).toEqual(["dlway/datasets/table/v1"]);
    expect(plan.references).toEqual([]);
    expect(plan.files.some((f) => f.path.startsWith("dlway/datasets/"))).toBe(false);
    const index = projectSchema.parse(JSON.parse(text(plan.files.at(-1)!.bytes)));
    expect(index.datasets[0].versions[0].storage).toBe("external");
    expect(Object.keys(index.files).some((p) => p.startsWith("dlway/datasets/"))).toBe(false);
    expect(projectConsistencyProblems(index)).toEqual([]);
    // and within the limit (the version's other files count too) it is carried
    expect((await planZip(onDisk, { dataBytes: reference.size + 100_000 })).references.map((r) => r.path)).toEqual([reference.path]);
  });

  it("is named in the zip's content line, so a download's checksum depends on it", async () => {
    const { onDisk } = await withBlobData();
    const plan = await planZip(onDisk);
    expect(await zipContentHash(plan)).not.toBe(await zipContentHash({ ...plan, references: [] }));
  });

  it("is the data file of a PyTorch script, which a download streams into its zip", async () => {
    const { onDisk, data } = await withBlobData();
    const made = buildScript(onDisk, { title: "Demo" });
    if (!made.ok) throw new Error(made.reason);
    const file = made.files.find((f) => f.path === "data.parquet")!;
    expect(file.bytes.byteLength).toBe(0);
    expect(Buffer.from(await file.blob!.arrayBuffer()).equals(Buffer.from(data.bytes))).toBe(true);
    // the same script as the one made from the bytes
    const whole = buildScript((await withBlobData()).whole, { title: "Demo" });
    if (!whole.ok) throw new Error(whole.reason);
    expect(made.script).toBe(whole.script);
    expect(made.files.map((f) => f.path)).toEqual(whole.files.map((f) => f.path));
  });

  it("is not carried in a notebook, which says where to put it", async () => {
    const { onDisk, whole, data } = await withBlobData();
    const made = buildNotebook(onDisk, { title: "Demo", dataLimitBytes: 1024 ** 4 });
    if (!made.ok) throw new Error(made.reason);
    expect(made.leftOut).toContain(data.path);
    const source = made.notebook.cells.map((cell) => cell.source.join("")).join("\n");
    expect(source).toContain("not carried");
    expect(source).toContain(JSON.stringify([...whole.files.filter((f) => f.path.startsWith("dlway/datasets/")).map((f) => f.path)].sort()[0]).slice(1, -1));
    expect(source).not.toContain(Buffer.from(data.bytes).toString("base64").slice(0, 60));
  });

  describe("written into a project folder", () => {
    const handle = (folder: FakeDirectory) => folder as unknown as FileSystemDirectoryHandle;
    const fileAt = async (folder: FakeDirectory, path: string) => {
      let at = folder;
      const parts = path.split("/");
      for (const part of parts.slice(0, -1)) at = await at.getDirectoryHandle(part);
      return new Uint8Array(await (await (await at.getFileHandle(parts[parts.length - 1])).getFile()).arrayBuffer());
    };

    it("is written from the blob, byte for byte, and the folder is the one the bytes would have made", async () => {
      const { whole, onDisk, data } = await withBlobData();
      const folder = new FakeDirectory();
      const report = await writePortableProject(handle(folder), onDisk, null, {});
      expect(report.written.map((w) => w.path)).toContain(data.path);
      expect(Buffer.from(await fileAt(folder, data.path)).equals(Buffer.from(data.bytes))).toBe(true);
      const index = projectSchema.parse(JSON.parse(text(await fileAt(folder, "dlway.json"))));
      expect(index.files[data.path]).toBe(`sha256:${await sha256(data.bytes)}`);
      expect(projectConsistencyProblems(index)).toEqual([]);
      // the same folder as writing the project from bytes
      const other = new FakeDirectory();
      await writePortableProject(handle(other), whole, null, {});
      for (const file of whole.files.filter((f) => f.path !== "dlway.json")) expect(Buffer.from(await fileAt(folder, file.path)).equals(Buffer.from(await fileAt(other, file.path)))).toBe(true);
    });

    it("sees what is already there by size and a streamed hash: the same file is left alone, ours is replaced, an edited one is a conflict", async () => {
      const { onDisk, data } = await withBlobData();
      const folder = new FakeDirectory();
      await writePortableProject(handle(folder), onDisk, null, {});
      const previous = await readProjectIndex(handle(folder));
      expect((await planWrite(handle(folder), onDisk, previous)).files.find((f) => f.path === data.path)?.status).toBe("same");
      // the exporter's own file from an older export: a different file whose hash the index records
      const olderFolder = new FakeDirectory();
      const olderBytes = new Uint8Array(data.bytes.length + 5).fill(1);
      const olderHash = await sha256(olderBytes);
      const older = { ...onDisk, project: { ...onDisk.project, files: { ...onDisk.project.files, [data.path]: `sha256:${olderHash}` } }, references: [{ ...onDisk.references[0], blob: new Blob([olderBytes]), sha256: olderHash, size: olderBytes.length }] };
      await writePortableProject(handle(olderFolder), older as BuiltProject, null, {});
      const olderIndex = await readProjectIndex(handle(olderFolder));
      expect((await planWrite(handle(olderFolder), onDisk, olderIndex)).files.find((f) => f.path === data.path)?.status).toBe("ours");
      // a file the person changed since: the index no longer describes it
      const edited = await (await (await (await (await (await folder.getDirectoryHandle("dlway")).getDirectoryHandle("datasets")).getDirectoryHandle(data.path.split("/")[2])).getDirectoryHandle("v1")).getFileHandle("data.parquet")).createWritable();
      await edited.write(new Uint8Array([1, 2, 3]));
      await edited.close();
      const plan = await planWrite(handle(folder), onDisk, previous);
      expect(plan.files.find((f) => f.path === data.path)?.status).toBe("edited");
      expect(plan.conflicts.map((c) => c.path)).toEqual([data.path]);
      // kept: the person's file stays; replaced: it becomes the data file
      await writePortableProject(handle(folder), onDisk, previous, {});
      expect([...(await fileAt(folder, data.path))]).toEqual([1, 2, 3]);
      await writePortableProject(handle(folder), onDisk, previous, { [data.path]: "replace" });
      expect(Buffer.from(await fileAt(folder, data.path)).equals(Buffer.from(data.bytes))).toBe(true);
    });

    it("says which file it was, and what had landed, when the folder cannot take it", async () => {
      const { onDisk, data } = await withBlobData();
      const folder = new FakeDirectory();
      folder.failures.set("data.parquet", "throw");
      await expect(writePortableProject(handle(folder), onDisk, null, {})).rejects.toThrow(new RegExp(`${data.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} was not written`));
    });
  });
});

describe("the blob sink", () => {
  it("collects what it is given as Blob parts, copies what it is handed, and gives it back whole", async () => {
    const sink = createBlobSink(10);
    const chunk = Uint8Array.from([1, 2, 3, 4, 5, 6]);
    await sink.sink(chunk);
    chunk.fill(9); // a writer may reuse its buffer
    await sink.sink(Uint8Array.from([7, 8, 9, 10, 11, 12]));
    await sink.sink(Uint8Array.from([13]));
    const blob = sink.finish("application/zip");
    expect(blob.type).toBe("application/zip");
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });

  it("carries a ZipWriter's stream of a Blob entry (the Keras script's data file) as it would the bytes", async () => {
    const bytes = Uint8Array.from({ length: 200_000 }, (_, i) => (i * 31 + 7) & 0xff);
    const out = createBlobSink(4096);
    const zip = new ZipWriter(out.sink);
    await zip.addBytes("train.py", new TextEncoder().encode("print('hi')\n"));
    await zip.addStream("data.parquet", new Blob([bytes as BlobPart]).stream());
    await zip.finish();
    const archive = out.finish();
    const entries = await readZipDirectory(archive);
    const data = entries.find((e) => e.name === "data.parquet")!;
    expect(data.size).toBe(bytes.length);
    expect(data.crc).toBe(crc32(bytes));
    expect(new Uint8Array(await (await entryBlob(archive, data)).arrayBuffer())).toEqual(bytes);
  });
});
