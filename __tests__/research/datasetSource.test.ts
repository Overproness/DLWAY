// A benchmark the running machine downloads itself (M9, §4.4): the project names the pinned files and their hashes, the runtime checks them, caches them, takes the official test set
// and a validation share of the training pictures, and refuses a file that differs.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { fixtureSpec } from "./fixtures";
import { applyParameter, resolveConfig, validateConfig } from "@/lib/research/config/resolve";
import { compileProject } from "@/lib/research/generation/compile";
import { REGISTRY } from "@/lib/research/datasets/registry";
import { ourProtocol, emptyAnswer } from "@/lib/research/paper/compare";
import type { ReportedEntry, ResearchRun, ResearchSpec } from "@/lib/research/types";

function mnistSpec(): ResearchSpec {
  const spec = fixtureSpec("cnn", "pytorch");
  const experiment = spec.experiments[0];
  experiment.architecture.inputShape = [1, 28, 28];
  experiment.parameters = resolveConfig(experiment, "pytorch").provenance;
  spec.experiments[0] = applyParameter(experiment, "datasetSource", "mnist");
  return spec;
}

describe("a downloaded benchmark", () => {
  it("records the pinned files and hashes of every benchmark, as listed at the checked revision", () => {
    for (const entry of REGISTRY) {
      expect(entry.files.map((f) => f.split)).toEqual(["train", "test"]);
      expect(entry.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256) && f.size > 1_000_000)).toBe(true);
      expect(entry.classNames).toHaveLength(entry.classes);
    }
  });

  it("is written into the project, is refused beside a data path or for another input size, and is the official split", async () => {
    const spec = mnistSpec();
    const generation = await compileProject(spec, "experiment", "pytorch");
    const source = JSON.parse(generation.files["configs/dataset-source.json"]);
    expect(source).toMatchObject({ id: "mnist", repo: "ylecun/mnist", split: { train: 60000, test: 10000 } });
    expect(generation.files["requirements.txt"]).toContain("pyarrow");
    const experiment = spec.experiments[0];
    const config = { ...resolveConfig(experiment, "pytorch").config, "model.stem.filters": 4 };
    expect(validateConfig(experiment, "pytorch", { ...config, dataPath: "data" })).toHaveProperty("datasetSource");
    expect(validateConfig(experiment, "pytorch", { ...config, datasetSource: "cifar-10" }).datasetSource).toContain("3 × 32 × 32");
    const run = { mode: "full", config: { datasetSource: "mnist", splitColumn: "" }, history: [], metrics: [], predictions: [{}], environment: {} } as unknown as ResearchRun;
    const ours = ourProtocol(run, { metric: "accuracy", split: "test", unit: "fraction", value: 0.9 } as ReportedEntry, emptyAnswer("experiment"), null);
    expect(ours.dataset.name).toBe("MNIST");
    expect(ours.split.kind).toBe("official");
  });

  it.skipIf(!process.env.RESEARCH_PYTHON)("downloads, checks, caches and trains on it; a file that differs is refused", async () => {
    const generation = await compileProject(mnistSpec(), "experiment", "pytorch");
    const root = resolve(".research-validation", "source-" + Date.now());
    for (const [path, content] of Object.entries(generation.files)) {
      const file = resolve(root, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
    }
    // A small stand-in "benchmark" served from disk: 30 training and 9 test pictures of three classes.
    const server = resolve(root, "server");
    const at = (path: string) => resolve(server, "datasets", "stand", "in", "resolve", "r1", path);
    await mkdir(dirname(at("data/x")), { recursive: true });
    await writeFile(
      resolve(root, "make.py"),
      "import io, sys, pyarrow as pa, pyarrow.parquet as pq\nfrom PIL import Image\nfor split, n in (('train', 30), ('test', 9)):\n    pictures, labels = [], []\n    for i in range(n):\n        b = io.BytesIO(); Image.new('L', (28, 28), 60 * (i % 3) + i).save(b, 'PNG'); pictures.append({'bytes': b.getvalue(), 'path': None}); labels.append(i % 3)\n    pq.write_table(pa.table({'image': pictures, 'label': labels}), sys.argv[1] + '/' + split + '.parquet')\n",
    );
    await promisify(execFile)(process.env.RESEARCH_PYTHON!, ["make.py", dirname(at("data/x"))], { cwd: root });
    const files = await Promise.all(["train", "test"].map(async (split) => ({ split, path: `data/${split}.parquet`, sha256: createHash("sha256").update(await readFile(at(`data/${split}.parquet`))).digest("hex") })));
    const source = { id: "mnist", repo: "stand/in", revision: "r1", files, columns: { image: "image", label: "label" }, classNames: ["a", "b", "c"], split: { train: 30, test: 9 } };
    await writeFile(resolve(root, "configs/dataset-source.json"), JSON.stringify(source));
    const doc = JSON.parse(generation.files["configs/effective.json"]);
    doc.values.epochs = 2;
    await writeFile(resolve(root, "configs/effective.json"), JSON.stringify(doc));
    const env = { ...process.env, DLWAY_DATASET_BASE: pathToFileURL(server).href, DLWAY_DATASET_CACHE: resolve(root, "cache") };
    await promisify(execFile)(process.env.RESEARCH_PYTHON!, ["train.py", "--config", "configs/effective.json", "--run-id", "bench"], { cwd: root, env, timeout: 120000 });
    await promisify(execFile)(process.env.RESEARCH_PYTHON!, ["evaluate.py", "--run-id", "bench"], { cwd: root, env, timeout: 120000 });
    const run = JSON.parse(await readFile(resolve(root, "runs/bench/run.json"), "utf8"));
    expect(run.status).toBe("completed");
    expect(run.classes).toEqual(["a", "b", "c"]);
    expect(run.predictions).toHaveLength(9);
    // The cache is used again; a changed file in it is downloaded afresh, and a changed file at the source is refused.
    const cached = resolve(root, "cache", "mnist@r1", "train.parquet");
    await writeFile(cached, "not the file");
    await writeFile(at("data/train.parquet"), "not the file either");
    await expect(promisify(execFile)(process.env.RESEARCH_PYTHON!, ["train.py", "--config", "configs/effective.json", "--run-id", "bench2"], { cwd: root, env, timeout: 120000 })).rejects.toThrow(/differs from the pinned one/);
  }, 300000);
});
