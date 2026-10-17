// The runtime capability matrix from pipelines_module_plan.md §11.1, as typed static data.
// Encodes the plan's own warning against overselling browser-session automation: only two rows
// are unconditionally supported today ("Manual execution", "Continue when another Studio panel is
// open") — everything else (background scheduling, run-while-closed, file watching, webhooks,
// native Python/CUDA) is not something this Web Studio session can honestly claim, even once P1's
// coordinator exists. hasCapability() is the single place that fact should be checked from.

import type { CapabilityName } from "./types";

export interface CapabilityRow {
  name: CapabilityName;
  label: string;
  /** What this Web Studio (browser) session can actually do today. */
  webStudioSession: { supported: boolean; description: string };
  /** Not a boolean — plan §14.2 explicitly cautions against asserting desktop/DLWAY-IDE parity
   *  before that repository has been audited. Description only. */
  futureDesktopRunner: { description: string };
}

export const CAPABILITY_MATRIX: CapabilityRow[] = [
  {
    name: "manualExecution",
    label: "Manual execution",
    webStudioSession: { supported: true, description: "Supported once adapters are implemented." },
    futureDesktopRunner: { description: "Supported through equivalent contracts." },
  },
  {
    name: "continueWhenPanelOpen",
    label: "Continue when another Studio panel is open",
    webStudioSession: { supported: true, description: "Yes; execution is independent of panels." },
    futureDesktopRunner: { description: "Yes." },
  },
  {
    name: "executeWhileProjectSwitched",
    label: "Execute while project is switched",
    webStudioSession: {
      supported: false,
      description: "Initially blocked during active runs; future isolation work required.",
    },
    futureDesktopRunner: { description: "Requires project-scoped runner contexts." },
  },
  {
    name: "runWhileBrowserClosed",
    label: "Run while browser/app is closed",
    webStudioSession: { supported: false, description: "No browser guarantee; not an offered Web feature." },
    futureDesktopRunner: { description: "Only with an installed, running background service and accessible project." },
  },
  {
    name: "wallClockSchedule",
    label: "Wall-clock schedule",
    webStudioSession: {
      supported: true,
      description: "Best effort, only while the project is open in this browser tab; a missed time runs once when the project is open again.",
    },
    futureDesktopRunner: { description: "Durable schedule service, subject to machine availability." },
  },
  {
    name: "datasetVersionEvent",
    label: "Dataset-version event",
    webStudioSession: { supported: true, description: "After a new dataset version is committed in the active session; a version a pipeline itself wrote never triggers a run." },
    futureDesktopRunner: { description: "Durable event consumption." },
  },
  {
    name: "arbitraryFileWatching",
    label: "Arbitrary local file watching",
    webStudioSession: { supported: false, description: "No general watcher for files anywhere on the computer. A folder inside the connected project folder can be watched: the \"new file\" schedule looks every half minute while the project is open." },
    futureDesktopRunner: { description: "Native watcher with debounce and file-stability checks." },
  },
  {
    name: "incomingWebhookCdc",
    label: "Incoming webhook / database CDC",
    webStudioSession: { supported: false, description: "No browser-resident listener." },
    futureDesktopRunner: { description: "Requires a reachable authenticated service or connector-specific subscription." },
  },
  {
    name: "nativePythonCuda",
    label: "PyTorch/native Python/CUDA",
    webStudioSession: { supported: false, description: "Not provided by the existing Web workers." },
    futureDesktopRunner: { description: "Requires verified desktop execution/environment integration." },
  },
];

const BY_NAME = new Map(CAPABILITY_MATRIX.map((row) => [row.name, row]));

/** Whether this Web Studio session can honestly claim `name` today. Throws on an unknown name
 *  rather than silently returning false, so a typo in a caller doesn't read as "unsupported". */
export function hasCapability(name: CapabilityName): boolean {
  const row = BY_NAME.get(name);
  if (!row) throw new Error(`Unknown capability: "${name}"`);
  return row.webStudioSession.supported;
}

export function getCapabilityRow(name: CapabilityName): CapabilityRow {
  const row = BY_NAME.get(name);
  if (!row) throw new Error(`Unknown capability: "${name}"`);
  return row;
}
