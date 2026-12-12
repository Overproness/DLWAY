// @vitest-environment jsdom
// The "Export portable project" dialog over a table the data engine holds (no rows in the page): it reads the target's classes in the engine before it says the design can be exported,
// offers the portable project and the code files made from it (the PyTorch script, the notebook) and the Keras and Node scripts, which the engine writes a Parquet file and a CSV for,
// and writes the folder from the engine's file. The engine here is a stand-in that answers the few statements the export makes; what its SQL does is checked on a real DuckDB in `__tests__/live/portableExportEngine.live.test.ts`, and this file checks the dialog around it.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { unzipSync } from "fflate";
import { parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDirectory } from "../helpers/fakeFolder";
import type { EngineHandle, EngineQueryResult } from "@/lib/dataHub/engine/types";
import { ExportPortableDialog } from "@/components/studio/portable/ExportPortableDialog";
import type { ExportDesign } from "@/lib/portable/export";
import { writeParquet } from "@/lib/portable/data/parquet";
import { setProjectFolderAccessForTests } from "@/lib/pipelines/portability/projectFolder";
import { chain, classificationHead, withNode } from "./graphs";

const downloads: { name: string; blob: Blob }[] = [];
vi.mock("@/lib/download", () => ({ downloadBlob: (blob: Blob, name: string) => void downloads.push({ name, blob }) }));
vi.mock("@/lib/portable/desktop", async (original) => ({ ...(await original<object>()), launchDesktop: async () => "no-answer" }));
vi.mock("@/lib/project-store", async (original) => ({ ...(await original<object>()), getActiveProject: () => ({ id: "proj_1", name: "Demo project" }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom's `Uint8Array` is not Node's: a TextEncoder's output would fail the `instanceof Uint8Array` the folder service checks (a browser has one realm).
const NodeEncoder = globalThis.TextEncoder;
globalThis.TextEncoder = class extends NodeEncoder {
  encode(input?: string) {
    return Uint8Array.from(super.encode(input));
  }
} as typeof TextEncoder;

const graph = withNode(chain(["input", { shape: "3" }], ["dense", { units: 4 }], ["dense", { units: 2, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n2"]);
const design: ExportDesign = { id: "mg_1", name: "Demo model", graph, training: { epochs: 2 } };
const HEADERS = ["f0", "f1", "f2", "label"];
const ROWS = 600;

/** An engine that holds a 600-row table of three number columns and a two-class label, as far as the export asks about it. */
function fakeEngine(over: { classes?: string[]; types?: Record<string, string>; text?: { column: string; example: string } } = {}): EngineHandle & { files: Map<string, Uint8Array>; statements: string[] } {
  const classes = over.classes ?? ["a", "b"];
  const types = over.types ?? { f0: "DOUBLE", f1: "DOUBLE", f2: "DOUBLE", label: "VARCHAR" };
  const files = new Map<string, Uint8Array>();
  const statements: string[] = [];
  const result = (rows: unknown[][]): EngineQueryResult => ({ columns: [], rowCount: rows.length, rows });
  return {
    files,
    statements,
    async query(sql: string) {
      statements.push(sql);
      if (/^DESCRIBE/.test(sql)) return result(Object.entries(types).map(([name, type]) => [name, type]));
      if (/^SELECT count\(\*\) FROM/.test(sql)) return result([[ROWS]]);
      if (/^SELECT DISTINCT/.test(sql)) return result(classes.map((c) => [c]));
      if (/count\(\*\) FILTER/.test(sql)) return result([[over.text ? 1 : 0]]);
      if (/LIMIT 1$/.test(sql)) return result([[over.text?.example ?? null]]);
      const csv = /^COPY \(SELECT ("[^)]*") FROM [\s\S]* TO '([^']+\.csv)'/.exec(sql);
      if (csv) {
        // a code export's CSV: the columns it asks for, a header and a row each
        const columns = csv[1].split(", ").map((c) => c.replace(/"/g, ""));
        files.set(csv[2], new TextEncoder().encode([columns.join(","), ...Array.from({ length: ROWS }, (_, i) => columns.map((c) => (c === "label" ? ["a", "b"][i % 2] : i)).join(","))].join("\n") + "\n"));
        return result([]);
      }
      const copy = /^COPY [\s\S]* TO '([^']+\.parquet)'/.exec(sql);
      if (copy) {
        const labels = Array.from({ length: ROWS }, (_, i) => classes[i % classes.length]);
        const split = Array.from({ length: ROWS }, (_, i) => (i % 5 === 0 ? "validation" : "train"));
        files.set(copy[1], writeParquet([...[0, 1, 2].map((k) => ({ name: `f${k}`, type: "double" as const, values: Array.from({ length: ROWS }, (_, i) => i + k) })), { name: "label", type: "string", values: labels }, { name: "__split", type: "string", values: split }]));
        return result([]);
      }
      throw new Error(`the stand-in engine was asked something it does not know: ${sql.slice(0, 120)}`);
    },
    async queryArrow() {
      // the part each row's `split` column names (none: the table has no such column) and each row's class as a number
      const column = (name: string, value: (row: number) => number) => ({ name, type: "INTEGER", length: ROWS, get: value, isNull: () => false });
      return { rowCount: ROWS, columns: [column("part", () => 0), column("key", (row) => row % classes.length)] };
    },
    async registerFile(name: string, file: File | Blob) {
      files.set(name, new Uint8Array(await file.arrayBuffer()));
    },
    async registerFileURL() {},
    async readFile(name: string) {
      const bytes = files.get(name);
      if (!bytes) throw new Error(`no file ${name}`);
      return bytes;
    },
    async dropFile(name: string) {
      files.delete(name);
    },
    async close() {},
  };
}

let host: HTMLElement;
let root: Root;
const body = () => document.body.textContent ?? "";
const button = (text: RegExp) => [...document.body.querySelectorAll("button")].find((b) => text.test(b.textContent ?? ""));
const settle = async (ms = 100) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const until = async (done: () => boolean) => {
  for (let i = 0; i < 60 && !done(); i++) await settle();
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  (window as unknown as { showDirectoryPicker: () => void }).showDirectoryPicker = () => {};
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setProjectFolderAccessForTests(null);
});

const mount = (engine: EngineHandle, name = "big", totalRows = ROWS) =>
  act(async () => root.render(createElement(ExportPortableDialog, { open: true, onOpenChange: () => {}, design, dataset: null, wholeTable: { name, totalRows, headers: HEADERS, open: async () => ({ engine, reader: name }) } })));

describe("the export dialog over a table the data engine holds", () => {
  it("reads the classes in the engine, says how many rows it will export, and offers only the portable project", async () => {
    await mount(fakeEngine());
    await until(() => body().includes("can be exported"));
    expect(body()).toContain("Demo model");
    expect(body()).toContain("600 rows");
    expect(body()).toContain("the data engine writes the data file over every row");
    expect(body()).toContain("Portable project");
    expect(body()).toContain("PyTorch script");
    expect(body()).toContain("Notebook");
    expect(body()).toContain("Keras / scikit-learn");
    expect(body()).toContain("TensorFlow.js (Node)");
    expect(button(/Write to the project folder/)).toBeDefined();
  });

  const choose = async (label: string) => {
    await act(async () => void [...document.body.querySelectorAll("label")].find((l) => l.textContent?.includes(label))?.querySelector("input")?.click());
  };
  const downloaded = async (name: RegExp) => {
    await until(() => downloads.some((d) => name.test(d.name)));
    const found = downloads.find((d) => name.test(d.name));
    if (!found) throw new Error(`nothing was downloaded: ${body().slice(-400)}`);
    const bytes = await new Promise<Uint8Array>((done, fail) => {
      const reader = new FileReader();
      reader.onload = () => done(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => fail(reader.error);
      reader.readAsArrayBuffer(found.blob);
    });
    return unzipSync(bytes);
  };

  it("writes the Keras script with the engine's Parquet file over every row, and no rows through the page", async () => {
    downloads.length = 0;
    const engine = fakeEngine();
    await mount(engine);
    await until(() => !!button(/Download/));
    await choose("Keras / scikit-learn");
    expect(body()).toContain("the data engine writes the data file over every row (Parquet)");
    // the project's own files are text the editor holds whole: a table's data does not go there
    expect((button(/Add to the project/) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => button(/Download/)!.click());
    const zip = await downloaded(/keras\.zip$/);
    expect(Object.keys(zip).sort()).toEqual(["README.md", "data.parquet", "demo_model_keras.py", "requirements.txt"]);
    const script = new TextDecoder().decode(zip["demo_model_keras.py"]);
    expect(script).toContain('"data.parquet")');
    expect(script).toContain('DATASET_NAME = "big"');
    // the engine was asked for the table's four columns, in order, and nothing else of it
    expect(engine.statements.some((s) => /^COPY \(SELECT "f0", "f1", "f2", "label" FROM big\) TO 'export-table-[^']+\.parquet' \(FORMAT PARQUET/.test(s))).toBe(true);
    expect(engine.statements.every((s) => !/^SELECT \* FROM big/.test(s))).toBe(true);
    expect([...engine.files.keys()]).toEqual([]);
  });

  it("writes the Node script with the engine's CSV file, and says how many rows the table has", async () => {
    downloads.length = 0;
    const engine = fakeEngine();
    await mount(engine);
    await until(() => !!button(/Download/));
    await choose("TensorFlow.js (Node)");
    expect(body()).toContain("the data engine writes the data file over every row (a CSV)");
    await act(async () => button(/Download/)!.click());
    const zip = await downloaded(/node\.zip$/);
    expect(Object.keys(zip).sort()).toEqual(["README.md", "data.csv", "package.json", "train.mjs"]);
    expect(new TextDecoder().decode(zip["train.mjs"])).toContain("(600 rows × 4 cols)");
    const lines = new TextDecoder().decode(zip["data.csv"]).trim().split("\n");
    expect(lines).toHaveLength(ROWS + 1);
    expect(lines[0]).toBe("f0,f1,f2,label");
    expect([...engine.files.keys()]).toEqual([]);
  });

  it("writes the PyTorch script with the data file beside it, made by the engine and carried through the page", async () => {
    downloads.length = 0;
    const engine = fakeEngine();
    await mount(engine);
    await until(() => !!button(/Download/));
    await choose("PyTorch script");
    await act(async () => button(/Download/)!.click());
    const zip = await downloaded(/pytorch-script\.zip$/);
    expect(Object.keys(zip)).toContain("data.parquet");
    const rows = (await parquetReadObjects({ file: zip["data.parquet"].buffer.slice(zip["data.parquet"].byteOffset, zip["data.parquet"].byteOffset + zip["data.parquet"].byteLength) as ArrayBuffer, compressors })) as Record<string, unknown>[];
    expect(rows).toHaveLength(ROWS);
    expect(Object.keys(rows[0])).toEqual(["f0", "f1", "f2", "label", "__split"]);
  });

  it("stops a Node export whose CSV would be too big to read into JavaScript, saying so and how much it may hold", async () => {
    downloads.length = 0;
    // 600 rows of 4 columns is fine; the same table counted as 2,000,000 rows is 8,000,000 values
    const engine = fakeEngine();
    const count = engine.query.bind(engine);
    engine.query = async (sql: string) => (/^SELECT count\(\*\) FROM/.test(sql) ? { columns: [], rowCount: 1, rows: [[2_000_000]] } : count(sql));
    await mount(engine);
    await until(() => !!button(/Download/));
    await choose("TensorFlow.js (Node)");
    await act(async () => button(/Download/)!.click());
    await until(() => body().includes("The export did not finish"));
    expect(body()).toContain("2,000,000 rows of 4 columns: 8,000,000 values, more than the 5,000,000 Node script's CSV can carry");
    expect(downloads).toHaveLength(0);
  });

  it("writes the folder from the engine's file: every row, the split the page's algorithm made, the classes the engine named", async () => {
    const engine = fakeEngine();
    const folder = new FakeDirectory();
    setProjectFolderAccessForTests(async () => ({ ok: true, root: folder as unknown as FileSystemDirectoryHandle }));
    await mount(engine);
    await until(() => !!button(/Write to the project folder/));
    await act(async () => button(/Write to the project folder/)!.click());
    await until(() => /Wrote \d+ files?/.test(body()));
    expect(body()).toMatch(/Wrote \d+ files? \(.*\) to the project folder/);
    const sub = async (parent: unknown, ...names: string[]) => {
      let at = parent as FileSystemDirectoryHandle;
      for (const name of names) at = await at.getDirectoryHandle(name);
      return at;
    };
    const version = await sub(folder, "dlway", "datasets", "big", "v1");
    const bytes = new Uint8Array(await (await (await version.getFileHandle("data.parquet")).getFile()).arrayBuffer());
    const rows = (await parquetReadObjects({ file: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, compressors })) as Record<string, unknown>[];
    expect(rows).toHaveLength(ROWS);
    expect(Object.keys(rows[0])).toEqual(["f0", "f1", "f2", "label", "__split"]);
    const manifest = JSON.parse(await (await (await version.getFileHandle("manifest.json")).getFile()).text());
    // 300 rows of each class, a fifth of each held out: the page's own hold-out, fed the engine's two columns
    expect(manifest).toMatchObject({ rows: ROWS, classes: ["a", "b"] });
    const index = JSON.parse(await (await folder.getFileHandle("dlway.json")).getFile().then((f) => f.text()));
    expect(index.datasets[0].versions[0]).toMatchObject({ rows: ROWS, storage: "folder" });
    // the engine's working files are gone
    expect([...engine.files.keys()]).toEqual([]);
  });

  it("says why a table cannot be exported once the engine has looked: a text column among the inputs", async () => {
    const folder = new FakeDirectory();
    setProjectFolderAccessForTests(async () => ({ ok: true, root: folder as unknown as FileSystemDirectoryHandle }));
    await mount(fakeEngine({ types: { f0: "DOUBLE", f1: "DOUBLE", f2: "VARCHAR", label: "VARCHAR" }, text: { column: "f2", example: "oops" } }));
    await until(() => !!button(/Write to the project folder/));
    await act(async () => button(/Write to the project folder/)!.click());
    await until(() => body().includes("oops"));
    expect(body()).toContain("“f2” is text (it holds “oops”)");
    await expect(folder.getFileHandle("dlway.json")).rejects.toBeDefined();
  });

  it("stops with the engine's own message when a target cannot be a class", async () => {
    await mount(fakeEngine({ classes: Array.from({ length: 1001 }, (_, i) => `row${i}`) }));
    await until(() => body().includes("This table cannot be exported"));
    expect(body()).toContain("looks like an identifier rather than a class");
  });

  it("stops before it can be exported when the target is of a type that cannot be a class", async () => {
    await mount(fakeEngine({ types: { f0: "DOUBLE", f1: "DOUBLE", f2: "DOUBLE", label: "DATE" } }));
    await until(() => body().includes("This table cannot be exported"));
    expect(body()).toContain("“label” is a DATE column, which cannot be a class");
  });
});
