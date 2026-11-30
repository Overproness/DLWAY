// A design as a notebook (M6): well formed (nbformat validates it), carries the model in a cell of its own and the project as files, says plainly when the data is too large to carry, and, run
// cell by cell on a CPU, trains, writes the ONNX file and gets the same answers from ONNX Runtime as from PyTorch. Needs Python with torch, onnx, onnxruntime, matplotlib and nbformat.

import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ModelGraph } from "../../components/studio/builder/types";
import * as tf from "@tensorflow/tfjs";
import { buildNotebook } from "../../lib/export/notebook";
import { pytorchWeights } from "../../lib/export/trainedWeights";
import { serializeModelArtifact } from "../../lib/ml/modelArtifact";
import { buildTfjsModel } from "../../lib/portable/weights/tfModel";
import { buildPortableProject, type BuiltProject } from "../../lib/portable/export";
import { fixtureDataset, python, pythonCanRun } from "../portable/projectOnDisk";

const modules = ["torch", "onnx", "onnxruntime", "matplotlib", "nbformat", "pyarrow", "safetensors", "jsonschema", "numpy"];
const ready = (() => {
  if (!python || !pythonCanRun()) return false;
  try {
    execFileSync(python, ["-c", `import ${modules.join(", ")}`], { stdio: "ignore", timeout: 120000 });
    return true;
  } catch {
    return false;
  }
})();

const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

async function built(epochs = 2): Promise<BuiltProject> {
  const graph = readJson(join(process.cwd(), "__tests__/fixtures/portable/v1/iris-mlp/dlway/designs/iris-mlp/graph.json")) as ModelGraph & { training: object };
  const dataset = await fixtureDataset("iris-mlp", "iris");
  const result = await buildPortableProject({ projectId: "proj_nb", projectName: "Iris", design: { id: "mg_iris", name: "Iris MLP", graph, training: { epochs, batchSize: 16, shuffle: true } }, dataset, now: new Date("2026-11-01T10:00:00.000Z"), runId: "run_nb" });
  if (!result.ok) throw new Error(result.diagnostics.map((d) => d.message).join("; "));
  return result;
}

describe("a notebook of a design", () => {
  it("has a title, a cell of setup, the model in a cell of its own, the project as files, the training, the curves and the ONNX check", async () => {
    const project = await built();
    const result = buildNotebook(project, { title: "Iris MLP" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { notebook } = result;
    expect(notebook).toMatchObject({ nbformat: 4, nbformat_minor: 5 });
    expect(result.filename).toBe("iris-mlp.ipynb");
    const text = (i: number) => notebook.cells[i].source.join("");
    expect(text(0)).toContain("# Iris MLP");
    expect(text(0)).toContain(project.irHash);
    expect(text(1)).toMatch(/^%pip install -q .*torch/);
    // every requirement with a comparison is in double quotes: unquoted, the shell reads `<3` as "take input from a file called 3" and nothing is installed
    const requirements = text(1).split(String.fromCharCode(10))[0].replace(/^%pip install -q /, "");
    const parts = requirements.match(/"[^"]*"|\S+/g)!;
    expect(parts.some((p) => /[<>]/.test(p))).toBe(true);
    for (const part of parts) if (/[<>=]/.test(part)) expect(part).toMatch(/^".*"$/);
    expect(text(1)).toContain("onnxruntime");
    // `%%writefile` does not make the folder it writes into: running the notebook found that out. The setup cell makes the model's folder before the model cell is reached.
    expect(text(1)).toContain('os.makedirs("dlway/designs/iris-mlp/pytorch", exist_ok=True)');
    const setupAt = notebook.cells.findIndex((c) => (c.metadata.tags as string[] | undefined)?.includes("setup"));
    const modelAt = notebook.cells.findIndex((c) => (c.metadata.tags as string[] | undefined)?.includes("model"));
    expect(setupAt).toBeGreaterThanOrEqual(0);
    expect(setupAt).toBeLessThan(modelAt);
    const modelCell = notebook.cells.find((c) => c.metadata.tags && (c.metadata.tags as string[]).includes("model"))!;
    expect(modelCell.source.join("")).toMatch(/^%%writefile dlway\/designs\/iris-mlp\/pytorch\/model\.py\n/);
    expect(modelCell.source.join("")).toContain("class Model(nn.Module):");
    const trainCell = notebook.cells.find((c) => (c.metadata.tags as string[] | undefined)?.includes("train"))!;
    expect(trainCell.source.join("")).toBe(`!python dlway/designs/iris-mlp/pytorch/runner/train.py --run ${project.run!.path} --device auto`);
    // the runner and the data are in the files cell, not in the notebook's cells as code
    const files = notebook.cells.find((c) => (c.metadata.tags as string[] | undefined)?.includes("project"))!.source.join("");
    expect(files).toContain('"dlway/designs/iris-mlp/pytorch/runner/train.py"');
    expect(files).toContain("data.parquet");
    expect(files).not.toContain("model.py\"");
    expect(result.leftOut).toEqual([]);
  });

  it("says when the data is too large to carry, leaves it out, and asks for it", async () => {
    const result = buildNotebook(await built(), { title: "Iris MLP", dataLimitBytes: 100 });
    expect(result.ok && result.leftOut.some((p) => p.endsWith("data.parquet"))).toBe(true);
    if (!result.ok) return;
    const all = result.notebook.cells.map((c) => c.source.join("")).join("\n");
    expect(all).toContain("**not carried** (too large)");
    expect(all).toContain("missing = [");
    expect(all).not.toContain("data.parquet\": (");
  });

  it("refuses a project it cannot make a notebook of", async () => {
    const project = await built();
    expect(buildNotebook({ ...project, files: project.files.filter((f) => !f.path.endsWith("pytorch/model.py")) }, { title: "x" })).toMatchObject({ ok: false });
    expect(buildNotebook({ ...project, run: null }, { title: "x" })).toMatchObject({ ok: false });
  });
});

describe.skipIf(!ready)("the notebook, run", () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  const EXECUTOR = `
import json, subprocess, sys, pathlib
nb = json.load(open(sys.argv[1]))
namespace = {}
for number, cell in enumerate(nb["cells"]):
    if cell["cell_type"] != "code":
        continue
    source = "".join(cell["source"])
    if source.startswith("%pip"):
        # the install is not run here (no network); the Python lines after it are, as Jupyter runs them
        _, _, rest = source.partition("\\n")
        exec(compile(rest, "cell-%d" % number, "exec"), namespace)
        continue
    if source.startswith("%%writefile"):
        # as Jupyter does it: the folder is not made, so a notebook that forgets to make it fails here too
        head, _, body = source.partition("\\n")
        path = pathlib.Path(head.split(None, 1)[1].strip())
        path.write_text(body + "\\n", encoding="utf-8")
        continue
    if source.startswith("!"):
        command = source[1:].replace("python ", "", 1)
        done = subprocess.run([sys.executable, *command.split()], capture_output=True, text=True)
        print(done.stdout[-400:]); print(done.stderr[-800:], file=sys.stderr)
        if done.returncode != 0:
            raise SystemExit("cell %d failed: %s" % (number, done.stderr[-800:]))
        continue
    import matplotlib; matplotlib.use("Agg")
    exec(compile(source, "cell-%d" % number, "exec"), namespace)
`;

  it("validates as a notebook, trains the design on a CPU, and gives the same answers from ONNX Runtime as from PyTorch", async () => {
    const project = await built(2);
    // with the weights of a model trained in the browser (here an untrained one of the same design: what is checked is that they load and are scored)
    const graph = readJson(join(process.cwd(), "__tests__/fixtures/portable/v1/iris-mlp/dlway/designs/iris-mlp/graph.json")) as ModelGraph;
    const { model } = buildTfjsModel(tf, { nodes: graph.nodes, connections: graph.connections });
    const weights = pytorchWeights(project, await serializeModelArtifact(model, { modelName: "iris", kind: "model" }));
    if (!weights.ok) throw new Error(weights.reason);
    const result = buildNotebook(project, { title: "Iris MLP", weights: weights.bytes });
    if (!result.ok) throw new Error(result.reason);
    const dir = mkdtempSync(join(tmpdir(), "dlway-nb-"));
    dirs.push(dir);
    const file = join(dir, "design.ipynb");
    writeFileSync(file, JSON.stringify(result.notebook));
    // nbformat accepts it
    const checked = execFileSync(python!, ["-W", "error::UserWarning", "-c", "import nbformat, sys; nbformat.validate(nbformat.read(sys.argv[1], as_version=4)); print('valid')", file], { encoding: "utf8", timeout: 120000 });
    expect(checked.trim()).toBe("valid");
    // run its cells in an empty folder, as someone with nothing but the notebook would
    const workdir = join(dir, "fresh");
    mkdirSync(workdir);
    writeFileSync(join(dir, "execute.py"), EXECUTOR);
    const output = execFileSync(python!, [join(dir, "execute.py"), file], { cwd: workdir, encoding: "utf8", timeout: 280000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", MPLBACKEND: "Agg" } });
    expect(output).toContain("files written");
    expect(output).toMatch(/largest difference between PyTorch and ONNX Runtime: [0-9.e-]+/);
    const difference = Number(/largest difference between PyTorch and ONNX Runtime: ([0-9.e-]+)/.exec(output)![1]);
    expect(difference).toBeLessThan(1e-4);
    const record = readJson(join(workdir, project.run!.path, "run.json"));
    expect(record.status).toBe("completed");
    expect(readJson(join(workdir, project.run!.path, "history.json")).epochs).toHaveLength(2);
    expect(output).toMatch(/(test|validation) rows: \{[^}]*accuracy/);
  }, 290000);
});
