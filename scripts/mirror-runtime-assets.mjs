// Run inside the company build boundary. This copies pinned installed assets and an operator-provided
// URL manifest into a mirror with the hostname/path layout used by runtimeAssetUrl().
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, dirname, join, relative, isAbsolute } from "node:path";
const args = process.argv.slice(2), value = flag => args[args.indexOf(flag) + 1];
if (args.includes("--help")) { console.log("node scripts/mirror-runtime-assets.mjs [--output public/runtime-assets] [--manifest FILE]\nManifest: JSON array of {url, sha256}; every download must match its SHA-256. Provision Pyodide and model/package dependencies from reviewed company mirrors.\nThe in-browser model (WebLLM): node scripts/webllm-manifest.mjs > webllm.json, then --manifest webllm.json."); process.exit(0); }
const output = resolve(args.includes("--output") ? value("--output") : "public/runtime-assets");
const installed = [
  ["@tensorflow/tfjs", "4.22.0", "dist"], ["@tensorflow/tfjs-backend-wasm", "4.22.0", "dist"], ["@tensorflow/tfjs-backend-webgpu", "4.22.0", "dist"],
  ["monaco-editor", "0.55.1", "min"], ["sql.js", "1.14.1", "dist"], ["onnxruntime-web", "1.26.0-dev.20260416-b7804b056c", "dist"],
];
await mkdir(output, { recursive: true });
for (const [pkg, version, folder] of installed) {
  const meta = JSON.parse(await readFile(resolve("node_modules", pkg, "package.json"), "utf8"));
  if (meta.version !== version) throw new Error(`Installed ${pkg} does not match the pinned ${version}. Review the runtime pins first.`);
  const destination = join(output, "cdn.jsdelivr.net", "npm", `${pkg}@${version}`, folder); await mkdir(dirname(destination), { recursive: true });
  await cp(resolve("node_modules", pkg, folder), destination, { recursive: true });
}
if (args.includes("--manifest")) {
  const { createHash } = await import("node:crypto"); const manifest = JSON.parse(await readFile(value("--manifest"), "utf8"));
  for (const entry of manifest) {
    const url = new URL(entry.url);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw new Error("Manifest entries require an HTTPS URL without credentials/query and a SHA-256 checksum.");
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(120000) }); if (!response.ok) throw new Error(`Mirror download failed (${response.status}).`);
    const bytes = new Uint8Array(await response.arrayBuffer()); if (createHash("sha256").update(bytes).digest("hex") !== entry.sha256) throw new Error("Runtime asset checksum mismatch.");
    const destination = resolve(output, url.hostname, "." + decodeURIComponent(url.pathname));
    // relative() so that the check holds with either path separator.
    const inside = relative(output, destination);
    if (!inside || inside.startsWith("..") || isAbsolute(inside)) throw new Error("Unsafe mirror path.");
    await mkdir(dirname(destination), { recursive: true }); await writeFile(destination, bytes);
  }
}
console.log(`Pinned runtime files copied to ${output}. The mirror must also contain every reviewed Pyodide, model, chart and package dependency your installation enables.`);
