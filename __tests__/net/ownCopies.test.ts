import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ownCopyPath, parseOwnCopyBases } from "@/lib/net/ownCopies";
import manifest from "@/lib/net/ownCopies.json";
import { CHART_LIBRARIES } from "@/components/studio/dashboard/ChartArea";
import { MONACO_VS_CDN } from "@/lib/net/monacoLoader";
import { WORLD_OUTLINE_URL } from "@/components/studio/dashboard/chartGenerators/azure-maps/render";
import { RUNTIME_FILES } from "@/lib/net/runtimeOffline";
import { REWRITES } from "../../scripts/runtime-assets.mjs";
import { keyAllowed } from "@/lib/net/packs/format";

const root = join(__dirname, "..", "..");
const BASES = manifest.packages.map((p) => p.base);

describe("own copies of the Studio's libraries", () => {
  it("rewrites a CDN address under a pinned base to this site, and leaves everything else alone", () => {
    expect(ownCopyPath("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js", BASES)).toBe("/runtime-assets/cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js");
    // A folder handed to a library ("load your parts from here"), with or without its trailing slash.
    expect(ownCopyPath("https://unpkg.com/prettier@3.3.3", BASES)).toBe("/runtime-assets/unpkg.com/prettier@3.3.3");
    expect(ownCopyPath("https://cdn.jsdelivr.net/npm/monaco-editor@0.55.1/min/vs", BASES)).toBe("/runtime-assets/cdn.jsdelivr.net/npm/monaco-editor@0.55.1/min/vs");
    // Another version, another package, or a package someone adds to a code step: still the CDN.
    expect(ownCopyPath("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.21.0/dist/tf.min.js", BASES)).toBeNull();
    expect(ownCopyPath("https://cdn.jsdelivr.net/npm/lodash@4/+esm", BASES)).toBeNull();
    // Pyodide's runtime is served here too (its packages come from the CDN by the absolute names in the rewritten lock file).
    expect(ownCopyPath("https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js", BASES)).toBe("/runtime-assets/cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js");
    expect(ownCopyPath("https://cdn.jsdelivr.net/pyodide/v0.26.3/full/pyodide.js", BASES)).toBeNull();
    // Without a complete set of copies, nothing is rewritten.
    expect(ownCopyPath("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js", [])).toBeNull();
  });

  it("reads only well-formed bases from the build", () => {
    expect(parseOwnCopyBases(JSON.stringify(["https://cdn.jsdelivr.net/npm/d3@7.9.2/", "javascript:alert(1)", 3]))).toEqual(["https://cdn.jsdelivr.net/npm/d3@7.9.2/"]);
    expect(parseOwnCopyBases("not json")).toEqual([]);
    expect(parseOwnCopyBases("")).toEqual([]);
  });

  it("pins every file by SHA-256 under a versioned base", () => {
    for (const pkg of manifest.packages) {
      if (pkg.name === "pyodide") expect(pkg.base).toBe(`https://cdn.jsdelivr.net/pyodide/v${pkg.version}/full/`);
      else {
        expect(pkg.base).toMatch(/^https:\/\/(cdn\.jsdelivr\.net\/npm|unpkg\.com)\/.+@\d[^/]*\/$/);
        expect(pkg.base).toContain(`${pkg.name}@${pkg.version}/`);
      }
      const files = Object.entries(pkg.files as unknown as Record<string, string>);
      expect(files.length, pkg.name).toBeGreaterThan(0);
      for (const [file, hash] of files) {
        expect(hash, `${pkg.name}/${file}`).toMatch(/^[0-9a-f]{64}$/);
        expect(file.startsWith("/") || file.includes("..")).toBe(false);
      }
    }
  });

  it("covers every library address the Studio asks for by name", () => {
    const wanted = [...Object.values(CHART_LIBRARIES), WORLD_OUTLINE_URL, ...RUNTIME_FILES];
    for (const url of wanted) {
      const pkg = manifest.packages.find((p) => url.startsWith(p.base));
      expect(pkg, url).toBeDefined();
      expect(Object.keys(pkg!.files), url).toContain(url.slice(pkg!.base.length));
    }
    expect(Object.keys(manifest.packages.find((p) => p.name === "monaco-editor")!.files)).toContain("min/vs/loader.js");
    expect(ownCopyPath(MONACO_VS_CDN, BASES)).not.toBeNull();
  });

  it("gives the three classic workers the same address helper, which honours own=1", () => {
    const helpers = ["tfjs-worker.js", "pyodide-worker.js", "js-sandbox-worker.js"].map((file) => {
      const text = readFileSync(join(root, "public", file), "utf8").replace(/\r\n/g, "\n");
      const start = text.indexOf("let studioOwnCopyBases");
      const end = text.indexOf("\n}\n", text.indexOf("function studioRuntimeAsset")) + 3;
      return text.slice(start, end);
    });
    expect(helpers[0].length).toBeGreaterThan(200);
    expect(helpers[1]).toBe(helpers[0]);
    expect(helpers[2]).toBe(helpers[0]);

    const run = (search: string) => {
      const imported: string[] = [];
      const self: Record<string, unknown> = { location: { href: `https://dlway.test/tfjs-worker.js${search}` } };
      const context = vm.createContext({ self, URL, importScripts: (path: string) => { imported.push(path); self.DLWAY_OWN_COPY_BASES = BASES; } });
      vm.runInContext(`${helpers[0]}\nself.out = [studioRuntimeAsset("https://cdn.jsdelivr.net/npm/typescript@5.4.5/lib/typescript.js"), studioRuntimeAsset("https://cdn.jsdelivr.net/npm/left-pad@1/+esm")];`, context);
      return { out: self.out as string[], imported };
    };
    expect(run("").out[0]).toBe("https://cdn.jsdelivr.net/npm/typescript@5.4.5/lib/typescript.js");
    const own = run("?own=1");
    expect(own.imported).toEqual(["/runtime-assets/own-copies.js"]);
    expect(own.out).toEqual(["/runtime-assets/cdn.jsdelivr.net/npm/typescript@5.4.5/lib/typescript.js", "https://cdn.jsdelivr.net/npm/left-pad@1/+esm"]);
    expect(run("?assetBase=%2Fmirror").out[0]).toBe("/mirror/cdn.jsdelivr.net/npm/typescript@5.4.5/lib/typescript.js");
  });

  it("rewrites Pyodide's lock so packages come from the CDN by absolute address, keeping each pinned hash", () => {
    const upstream = { info: { version: "0.26.4" }, packages: { numpy: { name: "numpy", file_name: "numpy-1.26.4-cp312-cp312-pyodide_2024_0_wasm32.whl", sha256: "4a2f" } } };
    const base = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/";
    const out = JSON.parse(new TextDecoder().decode(REWRITES.absolutePackageUrls(new TextEncoder().encode(JSON.stringify(upstream)), base)));
    expect(out.packages.numpy).toEqual({ name: "numpy", file_name: `${base}numpy-1.26.4-cp312-cp312-pyodide_2024_0_wasm32.whl`, sha256: "4a2f" });
    // The same input always gives the same bytes, so the served file can be checked.
    expect(REWRITES.absolutePackageUrls(new TextEncoder().encode(JSON.stringify(upstream)), base)).toEqual(REWRITES.absolutePackageUrls(new TextEncoder().encode(JSON.stringify(upstream)), base));
    expect(manifest.packages.find((p) => p.name === "pyodide")?.rewrite).toEqual({ "pyodide-lock.json": "absolutePackageUrls" });
  });

  it("lets packs carry the own copies kept on this device", () => {
    expect(keyAllowed("runtime", "https://dlway.org/runtime-assets/cdn.jsdelivr.net/npm/typescript@5.4.5/lib/typescript.js")).toBe(true);
    expect(keyAllowed("python", "https://dlway.org/runtime-assets/cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.asm.wasm")).toBe(true);
    expect(keyAllowed("runtime", "https://dlway.org/runtime-assets/cdn.jsdelivr.net/npm/d3@7.9.2/dist/d3.min.js")).toBe(false);
  });
});
