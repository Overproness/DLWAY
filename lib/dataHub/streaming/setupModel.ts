// The recorder's setup form as plain data: what the student chooses, the defaults, and how the choices become a recording. Kept
// apart from the screen so every rule (what is refused, what a label list means) is tested without a browser.

import type { StartOptions } from "./recorderService";
import { DEFAULT_SERIAL, type DeviceConfig } from "./device";
import type { FormatSpec } from "./parsers";
import { websocketProblem } from "./records";
import { SCENARIO_BY_ID, type SimulatorScenario } from "./simulator";
import { defaultSessionName } from "./recordingFrame";
import type { DeviceTimeUnit, TimebaseConfig } from "./timebase";

export type SourceKind = "serial" | "simulator" | "websocket";

export interface SetupState {
  source: SourceKind;
  // USB serial
  baudRate: number;
  dataBits: 7 | 8;
  stopBits: 1 | 2;
  parity: "none" | "even" | "odd";
  flowControl: "none" | "hardware";
  /** Ask the browser to list only common student boards. */
  boardsOnly: boolean;
  /** A port the browser already allows (its key), or "" to be asked. */
  knownPort: string;
  settleSeconds: number;
  sendOnConnect: string;
  // simulated board
  scenario: SimulatorScenario;
  simulatorRateHz: number;
  simulatorClock: boolean;
  // WebSocket
  url: string;
  // reading the lines
  format: "auto" | "plotter" | "csv" | "jsonl";
  delimiter: "," | "\t" | ";" | " ";
  columns: string;
  hasHeader: boolean;
  // time
  time: "auto" | "device" | "rate" | "computer";
  deviceColumn: string;
  deviceUnit: DeviceTimeUnit;
  declaredRateHz: number;
  // saving
  datasetName: string;
  appendTo: string;
  session: string;
  labels: string;
  /** Write the recording out in pieces as it goes, so it is not limited by memory and the dataset can be read while it runs. */
  longRecording: boolean;
  /** With a long recording: make the dataset current every this many minutes. 0 leaves it to the Publish button and the end. */
  publishEveryMinutes: number;
}

export const MAX_LABELS = 9;

export function defaultSetup(now: Date = new Date()): SetupState {
  return {
    source: "serial",
    baudRate: DEFAULT_SERIAL.baudRate,
    dataBits: 8,
    stopBits: 1,
    parity: "none",
    flowControl: "none",
    boardsOnly: false,
    knownPort: "",
    settleSeconds: 1,
    sendOnConnect: "",
    scenario: "motion",
    simulatorRateHz: SCENARIO_BY_ID.motion.defaultRateHz,
    simulatorClock: true,
    url: "",
    format: "auto",
    delimiter: ",",
    columns: "",
    hasHeader: false,
    time: "auto",
    deviceColumn: "ms",
    deviceUnit: "ms",
    declaredRateHz: 100,
    datasetName: "Sensor recording",
    appendTo: "",
    session: defaultSessionName(now),
    labels: "",
    longRecording: false,
    publishEveryMinutes: 10,
  };
}

/** The label buttons from what was typed: split on commas, trimmed, no repeats, at most nine (keys 1–9). */
export function parseLabels(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[,\n]/)) {
    const label = part.trim().slice(0, 40);
    if (label && !seen.has(label)) {
      seen.add(label);
      out.push(label);
    }
  }
  return out.slice(0, MAX_LABELS);
}

export function parseChannelNames(text: string): string[] {
  return text.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
}

export type SetupResult = { ok: true; options: StartOptions } | { ok: false; problem: string };

export function buildStartOptions(state: SetupState): SetupResult {
  let device: DeviceConfig;
  if (state.source === "serial") {
    if (!(state.baudRate > 0 && state.baudRate <= 4_000_000)) return { ok: false, problem: "Choose a baud rate between 1 and 4,000,000. It must match Serial.begin(...) in the sketch." };
    device = {
      kind: "serial",
      settings: { baudRate: state.baudRate, dataBits: state.dataBits, stopBits: state.stopBits, parity: state.parity, flowControl: state.flowControl },
      pick: state.knownPort ? { mode: "known", key: state.knownPort } : { mode: "prompt", boardsOnly: state.boardsOnly },
    };
  } else if (state.source === "simulator") {
    if (!(state.simulatorRateHz > 0 && state.simulatorRateHz <= 2000)) return { ok: false, problem: "The simulated board's rate must be from 1 to 2,000 samples per second." };
    device = { kind: "simulator", config: { scenario: state.scenario, rateHz: state.simulatorRateHz, withClock: state.simulatorClock }, fragment: true };
  } else {
    const problem = websocketProblem(state.url.trim());
    if (problem) return { ok: false, problem };
    device = { kind: "websocket", url: state.url.trim() };
  }

  let format: FormatSpec | "auto" = "auto";
  if (state.format === "plotter") format = { format: "plotter" };
  else if (state.format === "jsonl") format = { format: "jsonl" };
  else if (state.format === "csv") {
    const columns = parseChannelNames(state.columns);
    if (columns.length === 0) return { ok: false, problem: "Name the channels, in order and separated by commas (for example t, ax, ay, az), or let DLWAY work the format out." };
    format = { format: "csv", delimiter: state.delimiter, columns, hasHeader: state.hasHeader };
  }

  let time: TimebaseConfig | "auto" = "auto";
  if (state.time === "device") {
    if (!state.deviceColumn.trim()) return { ok: false, problem: "Say which channel holds the board's clock." };
    time = { source: "device", deviceColumn: state.deviceColumn.trim(), deviceUnit: state.deviceUnit };
  } else if (state.time === "rate") {
    if (!(state.declaredRateHz > 0)) return { ok: false, problem: "Give the sample rate in Hz, above 0." };
    time = { source: "rate", declaredRateHz: state.declaredRateHz };
  } else if (state.time === "computer") time = { source: "computer" };

  const session = state.session.trim() || defaultSessionName();
  if (state.appendTo === "" && !state.datasetName.trim()) return { ok: false, problem: "Give the dataset a name." };
  if (state.longRecording && !(state.publishEveryMinutes >= 0 && state.publishEveryMinutes <= 720)) return { ok: false, problem: "Make the dataset current every 1 to 720 minutes, or 0 to do it only with the Publish button." };

  return {
    ok: true,
    options: {
      device,
      format,
      time,
      session,
      datasetName: state.datasetName.trim() || "Sensor recording",
      appendToDatasetId: state.appendTo || undefined,
      labels: parseLabels(state.labels),
      sendOnConnect: state.source === "serial" && state.sendOnConnect.trim() ? state.sendOnConnect : undefined,
      settleSeconds: state.settleSeconds,
      long: state.longRecording ? { publishEveryMinutes: state.publishEveryMinutes > 0 ? state.publishEveryMinutes : null } : undefined,
    },
  };
}

const STORAGE_KEY = "dlway:recorder-setup";

/** What the student chose last time, so a second recording starts where the first ended. Never holds a port; those come from the browser. */
export function loadSetup(): SetupState {
  const base = defaultSetup();
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Partial<SetupState>;
    // The session name is always fresh, and adding to a dataset is chosen each time.
    return { ...base, ...saved, session: base.session, appendTo: "", knownPort: "" };
  } catch {
    return base;
  }
}

export function saveSetup(state: SetupState): void {
  try {
    const { session: _session, appendTo: _appendTo, knownPort: _knownPort, ...rest } = state;
    void _session; void _appendTo; void _knownPort;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
  } catch {
    /* storage blocked: the next recording simply starts from the defaults */
  }
}
