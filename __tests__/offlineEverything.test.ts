import { describe, expect, it } from "vitest";
import { cacheFor } from "@/lib/net/offlineEverything";

describe("where a kept file goes", () => {
  it("puts each file in the cache the site's worker serves it from", () => {
    expect(cacheFor("/_next/static/chunks/a.js")).toBe("dlway-static-v1");
    expect(cacheFor("/duckdb/duckdb-eh.wasm")).toBe("dlway-static-v1");
    expect(cacheFor("/runtime-assets/unpkg.com/prettier@3.3.3/standalone.js")).toBe("dlway-static-v1");
    expect(cacheFor("/tfjs-worker.js")).toBe("dlway-files-v1");
    expect(cacheFor("/samples/iris.csv")).toBe("dlway-files-v1");
    expect(cacheFor("/runtime-assets/cdn.jsdelivr.net/npm/monaco-editor@0.55.1/min/vs/loader.js")).toBe("dlway-runtime-v1");
    expect(cacheFor("/runtime-assets/cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js")).toBe("dlway-runtime-v1");
    expect(cacheFor("/runtime-assets/cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js")).toBe("dlway-python-v1");
    expect(cacheFor("/api/auth/refresh")).toBeNull();
  });
});
