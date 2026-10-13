import { describe, expect, it } from "vitest";
import {
  addPathToTree,
  baseName,
  buildModifiedFileSet,
  cleanTypedPath,
  displayLanguage,
  extractNotebookCode,
  extractPipInstallPackages,
  filterTree,
  findItem,
  flattenFileTree,
  insertIntoFolder,
  monacoLanguage,
  packageJsonDependencies,
  parentPath,
  removePathFromTree,
  renamePathInTree,
  runnerFor,
  sortTreeItems,
  type FileItem,
} from "@/components/studio/explorer/files";
import { groupMatches, replaceInFiles, searchFiles } from "@/components/studio/explorer/search";
import { guessColumns, hubDataSnippet, snippetLanguage } from "@/components/studio/explorer/snippets";
import { dockStatus, missingModules, pipNameFor, runOutcome, type LastRun } from "@/components/studio/explorer/run";
import { bundleForWorker, needsTFJS } from "@/components/studio/explorer/bundle";
import { isErrorLine, lineTone, visibleTerminalLines, PROMPT_LINE } from "@/components/studio/explorer/termLines";
import { TEMPLATES, INITIAL_FILE_TREE, defaultFileContents } from "@/components/studio/explorer/templates";

const tree: FileItem[] = [
  {
    name: "src",
    type: "folder",
    children: [
      { name: "src/model.js", type: "file", language: "javascript" },
      { name: "src/utils", type: "folder", children: [{ name: "src/utils/io.py", type: "file", language: "python" }] },
    ],
  },
  { name: "README.md", type: "file", language: "markdown" },
];

describe("Explorer file model", () => {
  it("names paths", () => {
    expect(baseName("src/utils/io.py")).toBe("io.py");
    expect(parentPath("src/utils/io.py")).toBe("src/utils");
    expect(parentPath("README.md")).toBe("");
    expect(displayLanguage("a/b.ipynb")).toBe("Jupyter Notebook");
    expect(monacoLanguage("x.tsx")).toBe("typescript");
    expect(monacoLanguage("Makefile")).toBe("plaintext");
    expect(cleanTypedPath("  \\lib\\x.py ")).toBe("lib/x.py");
  });

  it("picks the runner a file needs", () => {
    expect(runnerFor("train.js", true)).toBe("tfjs");
    expect(runnerFor("cli.ts", false)).toBe("js");
    expect(runnerFor("main.py", false)).toBe("python");
    expect(runnerFor("nb.ipynb", false)).toBe("notebook");
    expect(runnerFor("README.md", false)).toBeNull();
  });

  it("adds a path with its folders, once", () => {
    const next = addPathToTree(tree, "data/raw/a.csv");
    expect(findItem(next, "data")?.type).toBe("folder");
    expect(findItem(next, "data/raw")?.type).toBe("folder");
    expect(findItem(next, "data/raw/a.csv")?.language).toBe("csv");
    expect(addPathToTree(next, "data/raw/a.csv")).toBe(next);
  });

  it("inserts into a folder, removes and renames", () => {
    const inserted = insertIntoFolder(tree, "src/utils", { name: "src/utils/new.js", type: "file", language: "javascript" });
    expect(flattenFileTree(inserted).map((f) => f.name)).toContain("src/utils/new.js");
    const removed = removePathFromTree(tree, "src/utils");
    expect(findItem(removed, "src/utils/io.py")).toBeNull();
    const renamed = renamePathInTree(tree, "src", "lib");
    expect(flattenFileTree(renamed).map((f) => f.name)).toEqual(["lib/model.js", "lib/utils/io.py", "README.md"]);
  });

  it("sorts folders first", () => {
    expect(sortTreeItems([{ name: "b.js", type: "file" }, { name: "a", type: "folder" }, { name: "a.js", type: "file" }]).map((i) => i.name)).toEqual(["a", "a.js", "b.js"]);
  });

  it("filters the tree and opens the folders that hold a match", () => {
    const { items, open, matches } = filterTree(tree, "io");
    expect(matches).toBe(1);
    expect(open.has("src")).toBe(true);
    expect(open.has("src/utils")).toBe(true);
    expect(flattenFileTree(items).map((f) => f.name)).toEqual(["src/utils/io.py"]);
    expect(filterTree(tree, "").items).toBe(tree);
    expect(filterTree(tree, "nothing-here").items).toEqual([]);
  });

  it("knows which buffers are unsaved", () => {
    expect([...buildModifiedFileSet({ a: "1", b: "2", c: "x" }, { a: "1", b: "3" })]).toEqual(["b", "c"]);
  });

  it("reads notebooks, pip commands and package.json", () => {
    const notebook = JSON.stringify({ cells: [{ cell_type: "markdown", source: "# hi" }, { cell_type: "code", source: ["x = 1\n", "print(x)"] }] });
    const read = extractNotebookCode(notebook);
    expect(read.cellCount).toBe(1);
    expect(read.code).toContain("# %% [cell 1]\nx = 1\nprint(x)");
    expect(extractPipInstallPackages("pip install numpy -q pandas", {})).toEqual(["numpy", "pandas"]);
    expect(extractPipInstallPackages("python -m pip install -r requirements.txt", { "requirements.txt": "numpy # arrays\n\nscipy\n" })).toEqual(["numpy", "scipy"]);
    expect(extractPipInstallPackages("node index.js", {})).toBeNull();
    expect(packageJsonDependencies('{"dependencies":{"a":"1"},"devDependencies":{"b":"2"}}')).toEqual(["a", "b"]);
    expect(packageJsonDependencies("not json")).toEqual([]);
  });

  it("keeps the templates the Projects view lists", () => {
    expect(Object.keys(TEMPLATES)).toEqual(["tensorflow", "python", "react", "node", "empty"]);
    for (const template of Object.values(TEMPLATES)) {
      for (const file of flattenFileTree(template.fileTree)) expect(template.contents).toHaveProperty([file.name]);
      expect(template.contents).toHaveProperty([template.defaultFile]);
    }
    expect(flattenFileTree(INITIAL_FILE_TREE).every((file) => defaultFileContents[file.name] !== undefined)).toBe(true);
  });
});

describe("Explorer search", () => {
  const files = { "a.py": "model = Model()\nmodel.fit(x)\n", "b.js": "const modelName = 'm';" };

  it("finds every match, and whole words only when asked", () => {
    const all = searchFiles(files, "model", { matchCase: false, wholeWord: false, regex: false });
    expect(all.ok && all.matches.length).toBe(4);
    const exact = searchFiles(files, "model", { matchCase: true, wholeWord: true, regex: false });
    expect(exact.ok && exact.matches.map((m) => `${m.fileName}:${m.lineNumber}:${m.matchStart}`)).toEqual(["a.py:1:0", "a.py:2:0"]);
  });

  it("says when a regular expression is not one", () => {
    const outcome = searchFiles(files, "(unclosed", { matchCase: false, wholeWord: false, regex: true });
    expect(outcome.ok).toBe(false);
  });

  it("does not list empty matches", () => {
    const outcome = searchFiles(files, "x*", { matchCase: false, wholeWord: false, regex: true });
    expect(outcome.ok && outcome.matches.every((m) => m.matchEnd > m.matchStart)).toBe(true);
  });

  it("replaces, with groups in regex mode, and only in the files asked for", () => {
    const plain = replaceInFiles(files, "model", "net", { matchCase: true, wholeWord: true, regex: false });
    expect(plain.count).toBe(2);
    expect(plain.files["a.py"]).toBe("net = Model()\nnet.fit(x)\n");
    expect(plain.files["b.js"]).toBeUndefined();
    const grouped = replaceInFiles({ "c.txt": "a-1 b-2" }, "(\\w)-(\\d)", "$2:$1", { matchCase: false, wholeWord: false, regex: true });
    expect(grouped.files["c.txt"]).toBe("1:a 2:b");
    const only = replaceInFiles(files, "model", "net", { matchCase: false, wholeWord: false, regex: false }, new Set(["b.js"]));
    expect(Object.keys(only.files)).toEqual(["b.js"]);
  });

  it("groups matches by file", () => {
    const outcome = searchFiles(files, "model", { matchCase: false, wholeWord: false, regex: false });
    expect(outcome.ok && groupMatches(outcome.matches).map(([file, list]) => [file, list.length])).toEqual([
      ["a.py", 3],
      ["b.js", 1],
    ]);
  });
});

describe("Explorer data snippet", () => {
  const dataset = { name: "iris", headers: ["sepal", "petal", "species"], records: [{ sepal: "5.1", petal: 1.4, species: "setosa" }, { sepal: "4.9", petal: 1.3, species: "setosa" }] };

  it("guesses features and the label from the numeric columns", () => {
    expect(guessColumns(dataset)).toEqual({ features: ["sepal"], label: "petal" });
  });

  it("writes JavaScript or Python for the file", () => {
    expect(snippetLanguage("a.ts")).toBe("js");
    expect(snippetLanguage("a.py")).toBe("python");
    expect(snippetLanguage("a.md")).toBeNull();
    expect(hubDataSnippet(dataset, "js")).toContain('tf.tensor2d(hubData.map((d) => [+d["sepal"]]))');
    const python = hubDataSnippet(dataset, "python");
    expect(python).toContain("df = pd.DataFrame(hubData)");
    expect(python).toContain('y = df["petal"].to_numpy()');
  });
});

describe("Explorer run status", () => {
  const run: LastRun = { id: 1, runner: "tfjs", command: "node src/train.js", file: "src/train.js", startedAt: 1_000, finishedAt: null, stopped: false };

  it("says what Run will do before anything ran", () => {
    expect(dockStatus({ run: null, lines: [], epochs: [], next: { file: "src/train.js", runtime: "TF.js" } }).text).toBe("ready: Run executes src/train.js on TF.js");
    expect(dockStatus({ run: null, lines: [], epochs: [], next: { file: "README.md", runtime: null } }).text).toMatch(/takes \.js, \.ts, \.py and \.ipynb/);
    expect(dockStatus({ run: null, lines: [], epochs: [], next: { file: null, runtime: null } }).text).toMatch(/open a file/);
  });

  it("says when packages are installing", () => {
    expect(dockStatus({ run: null, lines: [], epochs: [], installing: ["numpy", "pandas"], next: { file: "main.py", runtime: "Pyodide" } })).toEqual({ text: "pip install numpy pandas · the terminal shows the progress", tone: "busy" });
  });

  it("reports the epoch while training", () => {
    const status = dockStatus({ run, lines: [], epochs: [{ epoch: 4, totalEpochs: 20, loss: 0.31234, accuracy: 0.8 }], next: { file: null, runtime: null } });
    expect(status).toEqual({ text: "node src/train.js · epoch 4 / 20 · loss 0.3123 · acc 0.8", tone: "busy" });
  });

  it("finds the modules a Python run could not import", () => {
    const lines = ["Traceback (most recent call last):", "ModuleNotFoundError: No module named 'numpy'", "ModuleNotFoundError: No module named 'sklearn.linear_model'", "No module named 'numpy'"];
    expect(missingModules(lines)).toEqual(["numpy", "sklearn"]);
    expect(missingModules(lines).map(pipNameFor)).toEqual(["numpy", "scikit-learn"]);
    expect(missingModules(["all good"])).toEqual([]);
  });

  it("tells how a run ended", () => {
    const done = { ...run, finishedAt: 13_000 };
    expect(runOutcome(done, ["ok"])).toBe("complete");
    expect(runOutcome(done, ["Traceback (most recent call last):"])).toBe("error");
    expect(runOutcome({ ...done, stopped: true }, [])).toBe("stopped");
    expect(dockStatus({ run: done, lines: ["[error] boom"], epochs: [], next: { file: null, runtime: null } })).toEqual({ text: "ended with an error · node src/train.js · 12 s", tone: "bad" });
  });
});

describe("Explorer bundler", () => {
  const files = {
    "index.js": "const { train } = require('./src/train');\ntrain();",
    "src/train.js": "const tf = require('@tensorflow/tfjs');\nconst m = require('./model');\nmodule.exports = { train: () => m };",
    "src/model.js": "module.exports = 1;",
    "plain.js": "console.log(1);",
  };

  it("inlines the local modules a script requires, through their own requires", () => {
    const bundled = bundleForWorker(files["index.js"], "index.js", files);
    expect(bundled).toContain("__modules['./src/train']");
    expect(bundled).toContain("__modules['./model']");
    expect(bundled.endsWith(files["index.js"])).toBe(true);
    expect(bundleForWorker(files["plain.js"], "plain.js", files)).toBe(files["plain.js"]);
  });

  it("sees TF.js in a required module", () => {
    expect(needsTFJS(files["index.js"], "index.js", files)).toBe(true);
    expect(needsTFJS(files["plain.js"], "plain.js", files)).toBe(false);
  });

  it("makes require.main the file being run, not the modules it requires", () => {
    const modules = {
      "main.js": "require('./dep');\nif (require.main === module) log('main');",
      "dep.js": "log(require.main === module ? 'dep run directly' : 'dep required');\nmodule.exports = {};",
    };
    const logged: string[] = [];
    new Function("module", "log", bundleForWorker(modules["main.js"], "main.js", modules))({ exports: {} }, (line: string) => logged.push(line));
    expect(logged).toEqual(["dep required", "main"]);
  });

  it("bundles the starter project without a top-level await in a required module", () => {
    // A required module is a plain function, so an `await` at its top level is a syntax error:
    // src/train.js trains only when it is the file being run, and returns the promise.
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...args: string[]) => unknown;
    const starter = defaultFileContents;
    expect(starter["src/train.js"]).toContain("require.main === module");
    expect(() => new AsyncFunction("module", bundleForWorker(starter["index.js"], "index.js", starter))).not.toThrow();
    expect(() => new AsyncFunction("module", bundleForWorker(starter["src/train.js"], "src/train.js", starter))).not.toThrow();
  });
});

describe("Explorer terminal lines", () => {
  it("hides the prompt markers", () => {
    expect(visibleTerminalLines(["$ ls", "a.py", PROMPT_LINE]).map((l) => l.line)).toEqual(["$ ls", "a.py"]);
    expect(visibleTerminalLines([">>> 1+1", "2", ">>>"]).map((l) => l.line)).toEqual([">>> 1+1", "2"]);
  });

  it("tones lines by what they are", () => {
    expect(isErrorLine("ValueError: bad")).toBe(true);
    expect(isErrorLine("■ Stopped by user")).toBe(false);
    expect(lineTone("$ node x.js")).toContain("font-medium");
    expect(lineTone("Traceback (most recent call last):")).toBe("text-hub-danger");
    expect(lineTone("[info] hubData loaded")).toBe("text-primary");
    expect(lineTone("Successfully installed numpy")).toBe("text-hub-success");
    expect(lineTone("plain output 42")).toBe("text-foreground/80");
  });
});
