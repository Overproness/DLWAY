// The libraries a code step can load: which entries are valid for which language, the Python preamble that installs them, what
// the JavaScript worker is told to load, and that a change to the list asks for the code to be trusted again.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { classifyPackage, npmModuleName, packageProblems } from "../../../lib/pipelines/code/packages";
import { codeContentHash, withPreamble } from "../../../lib/pipelines/code/codeSnapshot";
import { runCodeInWorker, type CodeWorkerLike } from "../../../lib/pipelines/ml/codeRun";

describe("which entries are packages", () => {
  it("takes exact npm versions for JavaScript, scoped names included", () => {
    expect(classifyPackage("javascript", "lodash@4.17.21")).toBe("npm");
    expect(classifyPackage("javascript", "@scope/pkg-name@1.0.0-beta.2")).toBe("npm");
    expect(classifyPackage("javascript", "lodash")).toBeNull(); // no version
    expect(classifyPackage("javascript", "lodash@^4.0.0")).toBeNull(); // a range is not an exact version
    expect(classifyPackage("javascript", "lodash@latest")).toBeNull();
    expect(classifyPackage("javascript", "Lodash@4.17.21")).toBeNull(); // npm names are lower case
    expect(classifyPackage("javascript", "https://evil.example/x.js")).toBeNull(); // never a URL
    expect(npmModuleName("@scope/pkg@1.2.3")).toBe("@scope/pkg");
    expect(npmModuleName("lodash@4.17.21")).toBe("lodash");
  });

  it("takes Pyodide names and exact PyPI versions for Python", () => {
    expect(classifyPackage("python", "numpy")).toBe("pyodide");
    expect(classifyPackage("python", "tabulate==0.9.0")).toBe("pip");
    expect(classifyPackage("python", "tabulate>=0.9")).toBeNull();
    expect(classifyPackage("python", "git+https://x/y")).toBeNull();
    expect(classifyPackage("python", "lodash@4.17.21")).toBeNull();
  });

  it("explains each problem and refuses an entry listed twice", () => {
    expect(packageProblems("javascript", ["lodash@4.17.21", "dayjs"])).toEqual([expect.stringContaining('"dayjs" isn\'t an exact npm version')]);
    expect(packageProblems("python", ["numpy", "tabulate==0.9.0"])).toEqual([]);
    expect(packageProblems("python", ["pandas>=2"])).toEqual([expect.stringContaining("isn't a package name")]);
    expect(packageProblems("javascript", ["lodash@4.17.21", "lodash@4.17.20"])).toEqual(['"lodash" is listed more than once.']);
    expect(packageProblems("python", undefined)).toEqual([]);
  });
});

describe("the Python preamble", () => {
  it("loads Pyodide's own packages by name and installs pinned ones with micropip", () => {
    const script = withPreamble("python", "df = df", {}, ["numpy", "tabulate==0.9.0"]);
    expect(script).toContain('await _pyodide_js.loadPackage(_json.loads("[\\"numpy\\"]"))');
    expect(script).toContain('await _pyodide_js.loadPackage("micropip")');
    expect(script).toContain('await _micropip.install(_json.loads("[\\"tabulate==0.9.0\\"]"))');
    expect(script.indexOf("loadPackage(_json")).toBeLessThan(script.indexOf("micropip.install"));
  });

  it("adds nothing when there are no packages, and only micropip when every one is pinned", () => {
    expect(withPreamble("python", "df = df", {}, [])).not.toContain("pyodide_js");
    const pinnedOnly = withPreamble("python", "df = df", {}, ["tabulate==0.9.0"]);
    expect(pinnedOnly).toContain("micropip");
    expect(pinnedOnly).not.toContain('loadPackage(_json');
  });

  it("does not touch a JavaScript script, whose libraries the worker loads", () => {
    expect(withPreamble("javascript", "return data;", {}, ["lodash@4.17.21"])).toBe("const data = hubData, params = {};\nreturn data;");
  });
});

describe("what the worker is told", () => {
  function recordingWorker(): { factory: () => CodeWorkerLike; posted: unknown[] } {
    const posted: unknown[] = [];
    const factory = (): CodeWorkerLike => {
      const worker: CodeWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(message) {
          posted.push(message);
          const id = (message as { id: string }).id;
          queueMicrotask(() => {
            worker.onmessage?.({ data: { type: "result", data: [{ ok: 1 }], id } });
            worker.onmessage?.({ data: { type: "done", id } });
          });
        },
        terminate() {},
      };
      queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
      return worker;
    };
    return { factory, posted };
  }

  it("hands a JavaScript worker the npm packages to load, and leaves the message as it was when there are none", async () => {
    const withPackages = recordingWorker();
    await runCodeInWorker({ runtime: "javascript", code: "return data;", rows: [], timeoutMs: 1000, packages: ["lodash@4.17.21"], workerFactory: withPackages.factory });
    expect(withPackages.posted[0]).toMatchObject({ type: "run", packages: ["lodash@4.17.21"] });

    const without = recordingWorker();
    await runCodeInWorker({ runtime: "javascript", code: "return data;", rows: [], timeoutMs: 1000, workerFactory: without.factory });
    expect(without.posted[0]).not.toHaveProperty("packages");
  });
});

describe("a step's libraries in the trust hash and validation", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  const base = { runtime: "javascript" as const, code: "return data;", source: { origin: "inline" as const } };

  it("changes the hash when a package or its version changes, so the code has to be trusted again", async () => {
    const none = await codeContentHash({ ...base });
    const one = await codeContentHash({ ...base, packages: ["lodash@4.17.21"] });
    const other = await codeContentHash({ ...base, packages: ["lodash@4.17.20"] });
    expect(new Set([none, one, other]).size).toBe(3);
    expect(await codeContentHash({ ...base, packages: ["dayjs@1.11.10", "lodash@4.17.21"] })).toBe(await codeContentHash({ ...base, packages: ["lodash@4.17.21", "dayjs@1.11.10"] })); // order doesn't matter
  });

  it("is refused at validation when an entry isn't valid for the language", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const { runCodeAdapter } = await import("../../../lib/pipelines/adapters/runCodeAdapter");
    const { codeContentHash: hash } = await import("../../../lib/pipelines/code/codeSnapshot");
    const config = { projectId: "proj-1", ...base, params: {}, timeoutSec: 30, packages: ["lodash"] };
    const bad = await runCodeAdapter.validate({ ...config, trust: { codeHash: await hash(config), trustedAt: 1 } });
    expect(bad.ok).toBe(false);
    expect(bad.issues[0].message).toContain("isn't an exact npm version");
    const goodConfig = { ...config, packages: ["lodash@4.17.21"] };
    expect((await runCodeAdapter.validate({ ...goodConfig, trust: { codeHash: await hash(goodConfig), trustedAt: 1 } })).ok).toBe(true);
  });
});
