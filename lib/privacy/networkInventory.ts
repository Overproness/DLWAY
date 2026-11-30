// The network inventory (trust_and_gpu_plan.md, W5): every host DLWAY's code can contact and every server route, with what each is sent.
// The data is networkInventory.json, so scripts/check-network-hosts.mjs (plain Node) can read it too; this file gives it types and the
// lookups the privacy page and the Network activity list use.

import inventory from "./networkInventory.json";

export type Via = "browser" | "server" | "both";
export type When = "deliberate" | "setting" | "always";

export interface HostEntry {
  hosts: string[];
  feature: string;
  sends: string;
  via: Via;
  stored: string;
  when: When;
}

export interface RouteEntry {
  route: string;
  feature: string;
  sends: string;
  stored: string;
  when: When;
}

export const HOST_ENTRIES = inventory.hosts as HostEntry[];
export const ROUTE_ENTRIES = inventory.routes as RouteEntry[];
export const REFERENCE_HOSTS: string[] = inventory.references.flatMap((r) => r.hosts);

export const WHEN_LABELS: Record<When, string> = {
  deliberate: "Only when you use it",
  setting: "Only after you switch it on or set it up",
  always: "Whenever DLWAY is open",
};

export const VIA_LABELS: Record<Via, string> = {
  browser: "Your browser, directly",
  server: "Through DLWAY's server",
  both: "Your browser or DLWAY's server, depending on the feature",
};

/** Whether `host` is named by `pattern`: an exact host, or `*.example.com` for any host under example.com. */
export function hostMatches(pattern: string, host: string): boolean {
  const h = host.toLowerCase();
  const p = pattern.toLowerCase();
  if (p.startsWith("*.")) return h.endsWith(p.slice(1));
  return h === p;
}

/** The inventory entry for a host this browser contacted, or null for one the inventory does not name. */
export function entryForHost(host: string, entries: HostEntry[] = HOST_ENTRIES): HostEntry | null {
  return entries.find((entry) => entry.hosts.some((pattern) => hostMatches(pattern, host))) ?? null;
}
