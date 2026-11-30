// Checks that a running DLWAY serves exactly the files a release says it does (trust_and_gpu_plan.md, W8).
//
//   node scripts/verify-deployment.mjs https://dlway.org
//       fetch the site's own manifest (/.well-known/dlway-build.json), download every file it lists, and compare each file's SHA-256
//   node scripts/verify-deployment.mjs https://dlway.org --expect release-manifest.json
//       also require the site's manifest to equal a release's manifest, for example one downloaded from the GitHub release and checked
//       with `gh attestation verify release-manifest.json --repo <owner>/<repo>`
//
// What it proves: the files listed are the files served to this computer now. What it cannot prove: that a server sends the same files
// to everyone (only a check inside each browser can), or anything about pages rendered per request, which carry a fresh nonce each time;
// those pages load only the listed scripts. Exit code 0 when everything matches, 1 otherwise.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const origin = args.find((a) => /^https?:\/\//.test(a));
const expectPath = args.includes("--expect") ? args[args.indexOf("--expect") + 1] : null;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function pool(items, size, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await work(queue.shift());
  }));
}

async function main() {
  if (!origin) {
    console.error("Usage: node scripts/verify-deployment.mjs <https://site> [--expect release-manifest.json]");
    process.exit(2);
  }
  const base = origin.replace(/\/+$/, "");
  const response = await fetch(`${base}/.well-known/dlway-build.json`, { cache: "no-store" });
  if (!response.ok) throw new Error(`The site has no build manifest (HTTP ${response.status}).`);
  const manifestText = await response.text();
  const manifest = JSON.parse(manifestText);
  console.log(`Manifest: commit ${manifest.commit}, build ${manifest.buildId ?? "?"}, ${manifest.fileCount} files, sha256 ${sha256(manifestText)}`);

  let problems = 0;
  if (expectPath) {
    const expected = JSON.parse(readFileSync(expectPath, "utf8"));
    if (JSON.stringify(expected) !== JSON.stringify(manifest)) {
      problems++;
      console.error(`The site's manifest is not the release's (${expectPath}).`);
      if (expected.commit !== manifest.commit) console.error(`  commit: release ${expected.commit}, site ${manifest.commit}`);
    } else console.log(`The site's manifest equals ${expectPath}.`);
  }

  const entries = Object.entries(manifest.files);
  let checked = 0;
  await pool(entries, 12, async ([path, hash]) => {
    try {
      const res = await fetch(`${base}${path.split("/").map(encodeURIComponent).join("/")}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const actual = sha256(new Uint8Array(await res.arrayBuffer()));
      if (actual !== hash) {
        problems++;
        console.error(`DIFFERENT  ${path}\n  expected ${hash}\n  served   ${actual}`);
      }
    } catch (error) {
      problems++;
      console.error(`UNREADABLE ${path}: ${error instanceof Error ? error.message : error}`);
    }
    checked++;
    if (checked % 200 === 0) console.log(`  ${checked}/${entries.length} checked`);
  });
  if (problems > 0) {
    console.error(`\n${problems} problem(s). The site is NOT serving exactly the files its manifest lists.`);
    process.exit(1);
  }
  console.log(`\nAll ${entries.length} files match.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
