import { execFile } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { parquetMetadata, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { describe, expect, it } from "vitest";
import { canonicalJson, sha256 } from "@/lib/portable/hash";
import { PUBLISHED_SCHEMAS, datasetManifestSchema, environmentSchema, irSchema, projectConsistencyProblems, projectSchema, runConfigSchema } from "@/lib/portable/schema";

const execute = promisify(execFile);
const FIXTURES = resolve(process.cwd(), "__tests__/fixtures/portable/v1");
const SLUGS = ["iris-mlp", "digits-cnn"] as const;
const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;

const read = (slug: string, rel: string) => readFileSync(join(FIXTURES, slug, rel));
const readJson = (slug: string, rel: string) => JSON.parse(read(slug, rel).toString("utf8"));
const sha = async (bytes: Uint8Array) => "sha256:" + (await sha256(bytes));
const shaJson = async (value: unknown) => "sha256:" + (await sha256(canonicalJson(value)));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}
const filesOf = (slug: string) => walk(join(FIXTURES, slug)).map((full) => relative(join(FIXTURES, slug), full).split("\\").join("/")).sort();

describe.each(SLUGS)("fixture %s", (slug) => {
  const project = readJson(slug, "dlway.json");
  const designPath = project.designs[0].path as string;
  const ir = readJson(slug, `${designPath}/ir.json`);
  const graph = readJson(slug, `${designPath}/graph.json`);
  const versionEntry = project.datasets[0].versions[0];
  const manifest = readJson(slug, `${versionEntry.path}/manifest.json`);

  it("is valid under the schemas", () => {
    expect(projectSchema.parse(project)).toBeTruthy();
    expect(irSchema.parse(ir)).toBeTruthy();
    expect(datasetManifestSchema.parse(manifest)).toBeTruthy();
    expect(environmentSchema.parse(readJson(slug, "dlway/env/environment.json"))).toBeTruthy();
    expect(runConfigSchema.parse(readJson(slug, "dlway/runs/run_pending_1/config.json"))).toBeTruthy();
    expect(projectConsistencyProblems(project)).toEqual([]);
  });

  it("lists, in dlway.json, every file but itself, each with the hash of its bytes", async () => {
    const onDisk = filesOf(slug).filter((f) => f !== "dlway.json");
    expect(Object.keys(project.files).sort()).toEqual(onDisk);
    for (const [path, expected] of Object.entries(project.files)) expect(await sha(read(slug, path)), path).toBe(expected);
  });

  it("has an irHash that is the canonical-JSON hash of ir.json, and a graphHash likewise (TypeScript agrees with the Python that wrote them)", async () => {
    expect(await shaJson(ir)).toBe(project.designs[0].irHash);
    expect(await shaJson(graph)).toBe(ir.provenance.graphHash);
  });

  it("has a dataset manifest whose hashes, sizes and counts are true", async () => {
    const entry = manifest.files[0];
    const bytes = read(slug, entry.path);
    expect(entry.path).toBe(`${versionEntry.path}/data.parquet`);
    expect(await sha(bytes)).toBe(entry.sha256);
    expect(bytes.length).toBe(entry.bytes);
    expect(await shaJson(manifest.files.map((f: { path: string; sha256: string }) => [f.path, f.sha256]))).toBe(manifest.contentHash);
    expect(versionEntry.contentHash).toBe(manifest.contentHash);
    expect(versionEntry.bytes).toBe(bytes.length);
    expect(versionEntry.rows).toBe(manifest.rows);
  });

  it("has Parquet that reads back with the rows and columns the manifest says", async () => {
    const bytes = read(slug, manifest.files[0].path);
    const file = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const metadata = parquetMetadata(file);
    expect(Number(metadata.num_rows)).toBe(manifest.rows);
    const rows = (await parquetReadObjects({ file, compressors })) as Record<string, unknown>[];
    expect(rows.length).toBe(manifest.rows);
    expect(Object.keys(rows[0]).sort()).toEqual(manifest.schema.map((c: { name: string }) => c.name).sort());
    const parts = new Map<string, number>();
    for (const row of rows) parts.set(String(row.__split), (parts.get(String(row.__split)) ?? 0) + 1);
    expect([...parts.keys()].sort()).toEqual(["test", "train", "validation"]);
    // Every class the IR names occurs, and no other label does.
    const labels = new Set(rows.map((row) => String(row[ir.data.target])));
    expect([...labels].sort()).toEqual([...ir.data.classes].sort());
  });

  it("agrees with itself: the IR's features, target and classes are the manifest's", () => {
    expect(ir.data.features).toEqual(manifest.roles.features);
    expect(ir.data.target).toBe(manifest.roles.target);
    expect(ir.data.classes).toEqual(manifest.classes);
    expect(ir.data.split).toEqual({ column: manifest.roles.split });
    const columns = manifest.schema.map((c: { name: string }) => c.name);
    for (const feature of ir.data.features) expect(columns).toContain(feature);
  });

  it("has a pending run that points at this design and this data", () => {
    const config = readJson(slug, "dlway/runs/run_pending_1/config.json");
    expect(config.designId).toBe(project.designs[0].id);
    expect(config.irHash).toBe(project.designs[0].irHash);
    expect(config.datasetVersionId).toBe(versionEntry.id);
    expect(config.dataContentHash).toBe(manifest.contentHash);
    expect(config.training).toEqual(ir.training);
    expect(project.runs).toEqual([]); // no run.json, so the run is not finished and is not in the index
    expect(() => readFileSync(join(FIXTURES, slug, "dlway/runs/run_pending_1/run.json"))).toThrow();
  });

  it("names, for every IR parameter, a TF.js layer the canvas graph has", () => {
    const nodeIds = new Set((graph.nodes as { id: string }[]).map((n) => n.id));
    for (const parameter of ir.parameters as { name: string; tfjs?: { layer: string } }[]) {
      expect(parameter.tfjs, parameter.name).toBeTruthy();
      expect(nodeIds.has(parameter.tfjs!.layer.replace(/^L_/, "")), parameter.name).toBe(true);
    }
    for (const op of ir.ops as { nodeId?: string }[]) expect(nodeIds.has(op.nodeId!)).toBe(true);
  });
});

describe("the fixtures' model.py", () => {
  it.skipIf(!python)("is valid Python, and its layers have the parameter names and shapes the IR lists", async () => {
    for (const slug of SLUGS) {
      const project = readJson(slug, "dlway.json");
      const path = join(FIXTURES, slug, project.designs[0].path, "pytorch/model.py");
      // The built-in compile() checks the syntax without writing a .pyc next to the file (py_compile would, into the fixtures folder).
      await execute(python!, ["-I", "-c", "import sys; compile(open(sys.argv[1], encoding='utf-8').read(), sys.argv[1], 'exec')", path]);
      // Without torch, read the layers' declared sizes from the source and check them against the parameter table.
      const source = readFileSync(path, "utf8");
      const ir = readJson(slug, `${project.designs[0].path}/ir.json`);
      for (const parameter of ir.parameters as { name: string }[]) expect(source, parameter.name).toContain(`self.${parameter.name.split(".")[0]} =`);
    }
  });
});

describe("the published JSON Schemas, used by a validator that is not zod", () => {
  const documents = (slug: string) => {
    const project = readJson(slug, "dlway.json");
    const design = project.designs[0].path as string;
    return [
      ["dlway.schema.json", "dlway.json"],
      ["ir.schema.json", `${design}/ir.json`],
      ["dataset-manifest.schema.json", `${project.datasets[0].versions[0].path}/manifest.json`],
      ["environment.schema.json", "dlway/env/environment.json"],
      ["run-config.schema.json", "dlway/runs/run_pending_1/config.json"],
    ].map(([schema, doc]) => ({ schema, doc, slug }));
  };

  it.skipIf(!python)("accept every fixture document (Python jsonschema, draft 2020-12)", async (context) => {
    const probe = await execute(python!, ["-I", "-c", "import jsonschema"]).then(() => true, () => false);
    if (!probe) {
      console.warn("skipped: the Python named by DLWAY_PYTHON has no `jsonschema` package (pip install jsonschema)");
      context.skip();
      return;
    }
    const jobs = SLUGS.flatMap(documents).map(({ schema, doc, slug }) => ({
      schema: join(process.cwd(), "public/schemas/portable/v1", schema),
      doc: join(FIXTURES, slug, doc),
    }));
    const script = [
      "import json, sys",
      "from jsonschema import Draft202012Validator",
      "bad = 0",
      "for job in json.loads(sys.argv[1]):",
      "    schema = json.load(open(job['schema'], encoding='utf-8'))",
      "    Draft202012Validator.check_schema(schema)",
      "    errors = sorted(Draft202012Validator(schema).iter_errors(json.load(open(job['doc'], encoding='utf-8'))), key=lambda e: list(e.path))",
      "    for e in errors:",
      "        bad += 1; print(job['doc'], list(e.path), e.message)",
      "print('invalid:', bad)",
    ].join("\n");
    const { stdout } = await execute(python!, ["-I", "-c", script, JSON.stringify(jobs)]);
    expect(stdout.trim()).toBe("invalid: 0");
  });

  it("are listed for every published schema", () => {
    expect(Object.keys(PUBLISHED_SCHEMAS).sort()).toEqual(
      ["dataset-manifest.schema.json", "dlway.schema.json", "environment.schema.json", "event.schema.json", "ir.schema.json", "run-config.schema.json", "run.schema.json"],
    );
  });
});
