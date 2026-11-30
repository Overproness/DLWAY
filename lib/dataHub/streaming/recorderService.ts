"use client";

// The recorder as a Studio service. A recording is not a screen: it goes on while the student opens PrepFlow or the Model Builder,
// so it lives here, outside any component, and the screens only look at it. It joins a device (device.ts) to a Recording
// (recording.ts), keeps the samples safe in IndexedDB every couple of seconds (staging.ts), and on stop saves them into the project
// as a dataset (recordingSave.ts). A pulled cable ends the recording and keeps what was recorded.

import { create } from "zustand";
import { getActiveProjectId } from "@/lib/project-store";
import { track } from "@/lib/analytics/track";
import { connectDevice, type DeviceConfig, type DeviceConnection } from "./device";
import type { FormatSpec } from "./parsers";
import { Recording, type BadLine, type RecordingStats } from "./recording";
import { saveRecordingAsDataset, type SavedRecording } from "./recordingSave";
import { KEEP_ROWS, LONG_MAX_ROWS, PIECE_ROWS, RecordingPieces, type PiecesProgress } from "./recordingPieces";
import { LivePredictor, type LiveSetup, type LiveState } from "./livePredictor";
import { resolveLiveModel } from "./liveModel";
import { Stager, defaultStagingStore, findRecoverable, recoverRecording, type StagedRecordingInfo, type StagingStore } from "./staging";
import type { TimebaseConfig } from "./timebase";

export type RecorderPhase = "idle" | "connecting" | "recording" | "saving" | "saved" | "error";

export interface StartOptions {
  device: DeviceConfig;
  format: FormatSpec | "auto";
  time: TimebaseConfig | "auto";
  session: string;
  /** The name of the dataset a new recording is saved into. */
  datasetName: string;
  /** Add the recording as a session to this dataset instead. */
  appendToDatasetId?: string;
  /** Label buttons, in order: keys 1 to 9 press them. */
  labels: string[];
  /** Text to send to the board as soon as the port is open (for a sketch that waits for a command). */
  sendOnConnect?: string;
  /** Seconds after opening in which a board that resets prints its boot text; those lines are dropped. */
  settleSeconds?: number;
  maxRows?: number;
  /**
   * A long recording: it is written out in pieces as it goes and only the latest samples stay in memory, so it is not limited by memory. `publishEveryMinutes` also makes the dataset current
   * every so often (a pipeline can read it while the recording goes on); null leaves that to the Publish button and the end.
   */
  long?: { publishEveryMinutes: number | null; /** Samples in a piece (for tests; the default is PIECE_ROWS). */ pieceRows?: number; /** Samples kept in memory once written (for tests). */ keepRows?: number };
}

interface RecorderState {
  phase: RecorderPhase;
  /** The screen (the live view) is showing. The recording goes on whether it is or not. */
  screenOpen: boolean;
  /** The setup form is showing. */
  setupOpen: boolean;
  deviceLabel: string | null;
  canWrite: boolean;
  stats: RecordingStats | null;
  labels: string[];
  currentLabel: string | null;
  hint: string | null;
  badLines: BadLine[];
  sampleLines: string[];
  formatFailure: string | null;
  datasetName: string;
  message: string | null;
  saved: SavedRecording | null;
  /** A long recording: how much is written out and how much is in the dataset. Null for an ordinary one. */
  storage: PiecesProgress | null;
  /** A model run on the live signal: what it says now. Null when none is running. */
  live: LiveState | null;
  recoverable: StagedRecordingInfo[];
  openScreen(): void;
  closeScreen(): void;
  openSetup(): void;
  closeSetup(): void;
  start(options: StartOptions): Promise<void>;
  /** Stops the recording and saves it. */
  stop(): Promise<void>;
  /** Stops and throws the recording away. */
  discard(): Promise<void>;
  setLabel(name: string | null): void;
  addLabel(name: string): void;
  mark(text: string): void;
  send(text: string): Promise<void>;
  /** A long recording: writes what is held and makes it the dataset's newest version, and the recording goes on. */
  publishNow(): Promise<void>;
  /** Runs a trained model on the live signal, and (if asked) sends its answers back to the board. */
  startLive(modelAssetId: string, setup: LiveSetup): Promise<void>;
  stopLive(): void;
  dismiss(): void;
  refreshRecoverable(projectId: string): Promise<void>;
  recover(info: StagedRecordingInfo, options?: { datasetName?: string; appendToDatasetId?: string }): Promise<SavedRecording>;
  forget(info: StagedRecordingInfo): Promise<void>;
}

interface ActiveSession {
  id: string;
  projectId: string;
  recording: Recording;
  connection: DeviceConnection;
  stager: Stager | null;
  /** Set for a long recording. */
  pieces: RecordingPieces | null;
  /** A model running on the signal. */
  predictor: LivePredictor | null;
  /** Pieces and publishes happen one after another through this. */
  chain: Promise<void>;
  queued: boolean;
  lastPublishAt: number;
  statsTimer: ReturnType<typeof setInterval>;
  stageTimer: ReturnType<typeof setInterval>;
  options: StartOptions;
  finishing: boolean;
  reading: Promise<unknown>;
}

let active: ActiveSession | null = null;
let stagingStore: StagingStore | null | undefined;

const staging = (): StagingStore | null => (stagingStore === undefined ? (stagingStore = defaultStagingStore()) : stagingStore);

/** For tests: use a store of their own. */
export function setStagingStoreForTests(store: StagingStore | null | undefined): void {
  stagingStore = store;
}

/** The recording being made, for the live view to draw from. */
export function getActiveRecording(): Recording | null {
  return active?.recording ?? null;
}

const beforeUnload = (event: BeforeUnloadEvent) => {
  event.preventDefault();
  event.returnValue = "";
};

const newId = (): string => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `rec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);

export const useRecorder = create<RecorderState>((set, get) => {
  const publish = () => {
    if (!active) return;
    const { recording, connection } = active;
    set({
      stats: recording.stats(),
      hint: connection.hint(),
      currentLabel: recording.currentLabelName,
      badLines: recording.badLines.slice(-20),
      sampleLines: recording.sampleLines,
      formatFailure: recording.failure,
      storage: active.pieces ? active.pieces.progress : null,
    });
  };

  /** One round of looking after a long recording: safekeeping first, then a piece if enough has come in, a publish if one is due, then letting go of what is written. */
  const tendOnce = async (session: ActiveSession, force: boolean): Promise<void> => {
    const { recording, stager, pieces } = session;
    if (!pieces) return;
    try {
      await stager?.flush(recording);
      if (recording.rowCount - pieces.progress.writtenRows >= (session.options.long?.pieceRows ?? PIECE_ROWS)) await pieces.writePiece(recording);
      const every = session.options.long?.publishEveryMinutes;
      const due = force || (every != null && every > 0 && Date.now() - session.lastPublishAt >= every * 60_000);
      if (due) {
        const saved = await pieces.publish(recording);
        session.lastPublishAt = Date.now();
        const state = pieces.state;
        if (saved && state) await stager?.published(recording, state);
        if (saved && force) set({ message: `Published ${saved.totalRows.toLocaleString()} samples to "${saved.datasetName}". The recording goes on.` });
      }
      // What is written can be let go of: the live view and the safekeeping copy need only the latest.
      recording.release(pieces.progress.writtenRows, { keep: session.options.long?.keepRows ?? KEEP_ROWS, force: !stager });
    } catch (error) {
      set({ message: `Writing the recording in pieces failed: ${error instanceof Error ? error.message : String(error)} The recording goes on and its samples are kept; they are saved when it ends.` });
    }
  };
  /** Queues a round of looking after the recording. A timer's round is dropped when one is already waiting; a person's Publish never is. */
  const tend = (session: ActiveSession, force = false): Promise<void> => {
    if (!session.pieces) return session.chain;
    if (!force && session.queued) return session.chain;
    if (!force) session.queued = true;
    session.chain = session.chain.then(async () => {
      if (!force) session.queued = false;
      await tendOnce(session, force);
    });
    return session.chain;
  };

  /** Ends the session: stops reading, then saves (or throws away) what was recorded. */
  const finalize = async (mode: "save" | "discard", why: string | null): Promise<void> => {
    const session = active;
    if (!session || session.finishing) return;
    session.finishing = true;
    session.predictor?.stop();
    session.predictor = null;
    set({ live: null });
    clearInterval(session.statsTimer);
    clearInterval(session.stageTimer);
    if (typeof window !== "undefined") window.removeEventListener("beforeunload", beforeUnload);
    await session.connection.close().catch(() => {});
    await session.reading.catch(() => {});
    session.recording.finish(Date.now());
    const { recording, stager, projectId, options } = session;
    if (mode === "discard") {
      await stager?.clear();
      active = null;
      set({ phase: "idle", stats: null, saved: null, message: null, deviceLabel: null, hint: null, currentLabel: null });
      return;
    }
    set({ phase: "saving", stats: recording.stats(), message: why });
    await session.chain.catch(() => {});
    await stager?.flush(recording);
    if (recording.rowCount === 0) {
      await stager?.clear();
      await session.pieces?.close();
      active = null;
      set({ phase: "error", message: why ?? (recording.failure ? `Nothing could be recorded. ${recording.failure}` : "Nothing was recorded.") });
      return;
    }
    if (getActiveProjectId() !== projectId) {
      // Saving would load another project's data store. The staged copy is kept, and can be recovered from the project it was made in.
      active = null;
      set({ phase: "error", message: "The project was changed while recording. The samples are kept; open the project you recorded in and choose Recover." });
      void get().refreshRecoverable(projectId);
      return;
    }
    try {
      const saved = session.pieces ? await session.pieces.finish(recording) : await saveRecordingAsDataset({ projectId, recording, datasetName: options.datasetName, appendToDatasetId: options.appendToDatasetId });
      await stager?.clear();
      active = null;
      set({ phase: "saved", saved, storage: null, message: why });
    } catch (error) {
      // The staged copy stays, so nothing is lost: the student can try again from Recover.
      await session.pieces?.close();
      active = null;
      set({ phase: "error", message: `Could not save the recording: ${error instanceof Error ? error.message : String(error)} The samples are kept; choose Recover to try again.` });
      void get().refreshRecoverable(projectId);
    }
  };

  return {
    phase: "idle",
    screenOpen: false,
    setupOpen: false,
    deviceLabel: null,
    canWrite: false,
    stats: null,
    labels: [],
    currentLabel: null,
    hint: null,
    badLines: [],
    sampleLines: [],
    formatFailure: null,
    datasetName: "Sensor recording",
    message: null,
    saved: null,
    storage: null,
    live: null,
    recoverable: [],

    openScreen: () => set({ screenOpen: true }),
    closeScreen: () => set({ screenOpen: false }),
    openSetup: () => set({ setupOpen: true }),
    closeSetup: () => set({ setupOpen: false }),

    async start(options) {
      if (active) throw new Error("A recording is already running. Stop it first.");
      const projectId = getActiveProjectId();
      if (!projectId) throw new Error("Open a project first: the recording is saved into it.");
      set({ phase: "connecting", message: null, saved: null, stats: null, deviceLabel: null, labels: options.labels, datasetName: options.datasetName, badLines: [], sampleLines: [], formatFailure: null, currentLabel: null });
      let connection: DeviceConnection;
      try {
        // The port prompt needs the click that called this, so nothing is awaited before it.
        connection = await connectDevice(options.device);
        // The simulated board is a demonstration, not a device someone connected.
        if (options.device.kind !== "simulator") track("device_connected", { transport: options.device.kind });
      } catch (error) {
        set({ phase: "error", message: error instanceof Error ? error.message : String(error) });
        throw error;
      }
      const recording = new Recording({
        session: options.session,
        format: options.format,
        time: options.time,
        skipSeconds: options.device.kind === "serial" ? options.settleSeconds ?? 1 : 0,
        maxRows: options.long ? LONG_MAX_ROWS : options.maxRows,
      });
      for (const label of options.labels) {
        const clean = label.trim();
        if (clean && !recording.labels.includes(clean)) recording.labels.push(clean);
      }
      const id = newId();
      const store = staging();
      const stager = store ? new Stager(store, id, { projectId, datasetName: options.datasetName, startedAt: Date.now(), datasetId: options.appendToDatasetId }) : null;
      const pieces = options.long ? new RecordingPieces({ projectId, datasetName: options.datasetName, appendToDatasetId: options.appendToDatasetId, session: options.session }) : null;
      const session: ActiveSession = {
        id,
        projectId,
        recording,
        connection,
        stager,
        pieces,
        predictor: null,
        chain: Promise.resolve(),
        queued: false,
        lastPublishAt: Date.now(),
        options,
        finishing: false,
        statsTimer: setInterval(() => {
          publish();
          if (active?.recording.full) void finalize("save", "The recording reached its limit of samples and was saved.");
        }, 250),
        stageTimer: setInterval(() => (pieces ? void tend(session) : void stager?.flush(recording)), 2000),
        reading: Promise.resolve(),
      };
      active = session;
      if (typeof window !== "undefined") window.addEventListener("beforeunload", beforeUnload);
      set({ phase: "recording", deviceLabel: connection.info.label, canWrite: connection.canWrite, screenOpen: true, setupOpen: false });
      if (options.sendOnConnect && connection.canWrite) await connection.write(`${options.sendOnConnect}\n`).catch((error) => set({ message: `Could not send to the board: ${error instanceof Error ? error.message : String(error)}` }));
      session.reading = connection
        .read({ onBytes: (bytes, at) => recording.push(bytes, at), onMessage: (text, at) => recording.pushMessage(text, at) })
        .then((end) => {
          if (end.reason === "closed") return;
          // The cable was pulled or the feed dropped: keep what there is.
          void finalize("save", end.message);
        });
    },

    stop: () => finalize("save", null),
    discard: () => finalize("discard", null),

    setLabel(name) {
      active?.recording.setLabel(name);
      publish();
    },
    addLabel(name) {
      const clean = name.trim();
      if (!clean) return;
      set((s) => (s.labels.includes(clean) ? s : { labels: [...s.labels, clean] }));
    },
    mark(text) {
      active?.recording.mark(text);
    },
    async send(text) {
      if (!active) return;
      await active.connection.write(`${text}\n`);
    },
    async startLive(modelAssetId, setup) {
      const session = active;
      if (!session || session.finishing) throw new Error("Start a recording first: the model runs on the signal as it comes in.");
      session.predictor?.stop();
      set({ live: { status: "starting", message: "Loading the model…", latest: null, predictions: 0, sent: 0, lastSent: null } });
      const resolved = await resolveLiveModel(session.projectId, modelAssetId);
      if (!resolved.ok) {
        set({ live: { status: "error", message: resolved.message, latest: null, predictions: 0, sent: 0, lastSent: null } });
        return;
      }
      const { connection, recording } = session;
      const predictor = new LivePredictor({
        recording,
        model: resolved.model,
        setup,
        write: connection.canWrite ? (text) => connection.write(`${text}\n`) : undefined,
        onChange: (live) => {
          if (active?.predictor === predictor) set({ live });
        },
      });
      session.predictor = predictor;
      void predictor.start();
    },
    stopLive() {
      active?.predictor?.stop();
      if (active) active.predictor = null;
      set({ live: null });
    },
    async publishNow() {
      const session = active;
      if (!session?.pieces || session.finishing) return;
      await tend(session, true);
      publish();
    },
    dismiss() {
      if (active) return;
      set({ phase: "idle", message: null, saved: null, stats: null, deviceLabel: null });
    },

    async refreshRecoverable(projectId) {
      const store = staging();
      if (!store) return;
      const found = await findRecoverable(store, projectId);
      // The one being recorded right now is not "left behind".
      set({ recoverable: found.filter((i) => i.id !== active?.id) });
    },
    async recover(info, options = {}) {
      const store = staging();
      if (!store) throw new Error("This browser cannot keep recordings across a restart.");
      const recording = await recoverRecording(store, info);
      // A long recording carries on where it left off: what was published stays, and the rest is added to the same dataset as the same session.
      if (info.sink) {
        const finished = await new RecordingPieces({ projectId: info.projectId, datasetName: info.datasetName, session: info.sink.session }, { resume: info.sink }).finish(recording);
        await store.remove(info.id);
        set((s) => ({ recoverable: s.recoverable.filter((i) => i.id !== info.id), saved: finished, phase: "saved", message: "Recovered a recording that was left behind." }));
        return finished;
      }
      const saved = await saveRecordingAsDataset({
        projectId: info.projectId,
        recording,
        datasetName: options.datasetName ?? info.datasetName,
        // Left out: the dataset it was recording into. Given as empty: a new dataset instead.
        appendToDatasetId: options.appendToDatasetId === undefined ? info.datasetId : options.appendToDatasetId || undefined,
      });
      await store.remove(info.id);
      set((s) => ({ recoverable: s.recoverable.filter((i) => i.id !== info.id), saved, phase: "saved", message: "Recovered a recording that was left behind." }));
      return saved;
    },
    async forget(info) {
      await staging()?.remove(info.id);
      set((s) => ({ recoverable: s.recoverable.filter((i) => i.id !== info.id) }));
    },
  };
});
