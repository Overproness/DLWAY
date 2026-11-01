// Writes the JSON Schemas of the portable project format (docs/project-format.md) to public/schemas/portable/v1/.
//
//   node scripts/build-portable-schema.mjs          write them
//   node scripts/build-portable-schema.mjs --check  exit 1 when the committed files differ from what the zod schemas say
//
// The zod schemas in lib/portable/schema.ts are the definition; these files are what Python and Rust (the Desktop IDE) validate against, so they
// are committed, like a lockfile. A test (__tests__/portable/schemaFiles.test.ts) runs the same comparison, so `npm test` catches a schema that
// changed without this script being run. The TypeScript is bundled in memory with esbuild, so no loader flag and no particular Node version is needed.

import { mkdir, readFile, readdir, writeFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "public", "schemas", "portable", "v1");

async function loadSchemas() {
  const result = await build({
    entryPoints: [join(root, "lib", "portable", "schema.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    logLevel: "silent",
    // zod is bundled in, so the result runs from a data: URL, which cannot resolve bare imports.
  });
  const code = result.outputFiles[0].text;
  return import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
}

const render = (json) => JSON.stringify(json, null, 2) + "\n";

const { portableJsonSchemas } = await loadSchemas();
const wanted = Object.fromEntries(Object.entries(portableJsonSchemas()).map(([file, json]) => [file, render(json)]));

if (process.argv.includes("--check")) {
  let stale = false;
  const present = await readdir(OUT).catch(() => []);
  for (const [file, text] of Object.entries(wanted)) {
    const current = await readFile(join(OUT, file), "utf8").catch(() => null);
    if (current !== text) {
      console.error(`${file} is ${current === null ? "missing" : "out of date"}`);
      stale = true;
    }
  }
  for (const file of present) if (!(file in wanted)) {
    console.error(`${file} is no longer published`);
    stale = true;
  }
  if (stale) {
    console.error("Run: node scripts/build-portable-schema.mjs");
    process.exit(1);
  }
  console.log(`portable schemas are up to date (${Object.keys(wanted).length} files)`);
} else {
  await mkdir(OUT, { recursive: true });
  for (const file of await readdir(OUT)) if (!(file in wanted)) await rm(join(OUT, file));
  for (const [file, text] of Object.entries(wanted)) await writeFile(join(OUT, file), text);
  console.log(`wrote ${Object.keys(wanted).length} schemas to ${OUT}`);
}
