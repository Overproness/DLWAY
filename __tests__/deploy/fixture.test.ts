// Writes bundles to disk for scripts/deploy-bundle-smoke.mjs, which serves them from a plain static file server and opens
// them in a real browser. Only runs when asked (DLWAY_BUNDLE_FIXTURE=<directory>), because it writes files.
//
//   DLWAY_BUNDLE_FIXTURE=.research-validation/bundle-fixture npx vitest run __tests__/deploy/fixture.test.ts

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { singleFileHtml } from "@/lib/deploy/targets/singleFile";
import { builtBundle, type Kind } from "./helpers";

const target = process.env.DLWAY_BUNDLE_FIXTURE;

describe.skipIf(!target)("bundle fixtures for the browser smoke", () => {
  it.each<[Kind, Record<string, number>]>([
    ["binary", { x: 0.9, y: 0.2 }],
    ["multi", { x: 0.7, y: 0.3 }],
  ])("writes the %s bundle, its single-file page, and the answer this machine's CPU gave", async (kind, input) => {
    const { bundle } = await builtBundle(kind);
    const model = await loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)) });
    const expected = { input, raw: await model.predictRaw(input), answer: await model.predict(input) };
    const write = async (path: string, data: string | Uint8Array) => {
      const full = join(target!, kind, path);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, data);
    };
    for (const file of bundle.files) await write(`site/${file.path}`, file.bytes);
    await write("single.html", singleFileHtml(bundle.name, bundle.files));
    await write("expected.json", JSON.stringify(expected, null, 2));
    expect(bundle.files.length).toBeGreaterThan(5);
  });
});
