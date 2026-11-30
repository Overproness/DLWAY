// Every host DLWAY's own code names, and every server route it has, must be in lib/privacy/networkInventory.json
// (trust_and_gpu_plan.md, W5). Run before every build (package.json "prebuild") and in CI. It fails when:
//
//   - a source file names a host the inventory does not list, either as a place DLWAY sends something (`hosts`) or as a name that is
//     never fetched (`references`: XML namespaces, documentation links, placeholders);
//   - app/api has a route no inventory entry covers.
//
// So a change that starts sending data somewhere new cannot land without someone writing down what is sent and why, and the privacy
// page, which draws its table of online features from the same file, changes with it. The check reads the source, not the built bundle:
// third-party packages name thousands of hosts they never contact, and the egress test is what watches real traffic.
//
//   node scripts/check-network-hosts.mjs          check
//   node scripts/check-network-hosts.mjs --list   print every host found and where

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_DIRS = ["app", "components", "lib", "hooks"];
const SOURCE_FILES = ["proxy.ts", "next.config.ts"];
const EXTENSIONS = /\.(ts|tsx|js|mjs|cjs|jsx)$/;
// Top-level worker scripts in public/ are ours; the folders under it are copies of third-party builds or generated bundles.
const PUBLIC_WORKERS = (dir) => readdirSync(dir).filter((f) => /\.js$/.test(f) && !/\.min\.js$/.test(f)).map((f) => join(dir, f));

const URL_PATTERN = /\b(?:https?|wss?):\/\/([A-Za-z0-9*{}_.-]+)/g;

/** A host as written in code, made comparable: "{s}.basemaps.cartocdn.com" is "*.basemaps.cartocdn.com", trailing dots go. Placeholders
 *  with no dot (`https://server`, `https://your-site`) are not hosts and are skipped, except localhost. */
export function normalizeHost(raw) {
  let host = raw.toLowerCase().replace(/\.+$/, "").replace(/^\{[^}]*\}\./, "*.");
  if (host.includes("{") || host.includes("}")) return null;
  if (host === "localhost" || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return host;
  if (!host.includes(".") || host.startsWith(".")) return null;
  return host;
}

export function hostMatches(pattern, host) {
  const p = pattern.toLowerCase();
  if (p.startsWith("*.")) return host === p || host.endsWith(p.slice(1));
  return host === p;
}

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) walk(path, out);
    else if (EXTENSIONS.test(name)) out.push(path);
  }
  return out;
}

export function sourceFiles(base = root) {
  const files = [];
  for (const dir of SOURCE_DIRS) walk(join(base, dir), files);
  for (const file of SOURCE_FILES) files.push(join(base, file));
  files.push(...PUBLIC_WORKERS(join(base, "public")));
  return files;
}

/** host -> files that name it */
export function hostsInSource(files) {
  const found = new Map();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(URL_PATTERN)) {
      const host = normalizeHost(match[1]);
      if (!host) continue;
      if (!found.has(host)) found.set(host, new Set());
      found.get(host).add(relative(root, file).split(sep).join("/"));
    }
  }
  return found;
}

/** The API routes as URL paths: app/api/studio/kaggle/datasets/[owner]/route.ts is /api/studio/kaggle/datasets/[owner]. */
export function apiRoutes(base = root) {
  const routes = [];
  const visit = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) visit(path);
      else if (/^route\.(ts|js)$/.test(name)) routes.push("/" + relative(join(base, "app"), dir).split(sep).join("/"));
    }
  };
  visit(join(base, "app", "api"));
  return routes.sort();
}

/** "/api/auth/*" covers everything under /api/auth; "/api/studio/copilot*" also covers /api/studio/copilot itself; otherwise exact. */
export function routeCovered(pattern, route) {
  if (pattern.endsWith("/*")) return route.startsWith(pattern.slice(0, -1));
  if (pattern.endsWith("*")) return route.startsWith(pattern.slice(0, -1));
  return route === pattern;
}

export function check(inventory, found, routes) {
  const listed = [...inventory.hosts.flatMap((e) => e.hosts), ...inventory.references.flatMap((r) => r.hosts)].filter((h) => !h.startsWith("("));
  const unlisted = [...found.keys()].filter((host) => !listed.some((pattern) => hostMatches(pattern, host))).sort();
  const uncovered = routes.filter((route) => !inventory.routes.some((entry) => routeCovered(entry.route, route)));
  return { unlisted, uncovered };
}

function main() {
  const inventory = JSON.parse(readFileSync(join(root, "lib", "privacy", "networkInventory.json"), "utf8"));
  const found = hostsInSource(sourceFiles());
  const routes = apiRoutes();
  if (process.argv.includes("--list")) {
    for (const [host, files] of [...found].sort(([a], [b]) => a.localeCompare(b))) console.log(`${host}\n    ${[...files].slice(0, 4).join("\n    ")}${files.size > 4 ? `\n    …${files.size - 4} more` : ""}`);
    return;
  }
  const { unlisted, uncovered } = check(inventory, found, routes);
  if (unlisted.length === 0 && uncovered.length === 0) {
    console.log(`network inventory: ${found.size} hosts named in the source and ${routes.length} server routes, all listed in lib/privacy/networkInventory.json`);
    return;
  }
  for (const host of unlisted) console.error(`Not in the network inventory: ${host}\n    named in ${[...found.get(host)].slice(0, 3).join(", ")}`);
  for (const route of uncovered) console.error(`Server route not in the network inventory: ${route}`);
  console.error(
    "\nAdd each to lib/privacy/networkInventory.json: under `hosts` (with what is sent, whether it goes through our server, what is kept, and when) if DLWAY contacts it, or under `references` if it is only a link, a namespace or a placeholder. The privacy page's table of online features is drawn from `hosts`, so it changes with it.",
  );
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === join(process.argv[1])) main();
