// data.refreshDrive — a source that follows a file in Google Drive or OneDrive. What is checked: a first run publishes; a run when the file's revision is the one the last run delivered
// downloads nothing; a new revision with the same bytes adds no version; a changed file does; the step stops with a message to sign in when the sign-in has run out; and an exported
// pipeline carries no account.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { FakeGoogleDrive, text } from "../../helpers/fakeDrive";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { PipelineNode } from "../../../lib/pipelines/types";
import { driveSignature } from "../../../lib/pipelines/adapters/refreshDriveAdapter";

let mockedActiveProjectId: string | null = null;
vi.mock("@/lib/project-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return {
    ...actual,
    setActiveProjectId: (id: string | null) => {
      mockedActiveProjectId = id;
      actual.setActiveProjectId(id);
    },
    getActiveProjectId: () => mockedActiveProjectId,
    getProjectLockState: () => "leader" as const,
    subscribeProjectLock: () => () => {},
  };
});

describe("what makes two runs the same", () => {
  it("is the file, the account, the export format and a restart", () => {
    const base = { provider: "google" as const, accountId: "google:p1", fileId: "f" };
    expect(driveSignature(base)).toBe(driveSignature({ ...base }));
    expect(driveSignature(base)).not.toBe(driveSignature({ ...base, accountId: "google:p2" }));
    expect(driveSignature(base)).not.toBe(driveSignature({ ...base, fileId: "g" }));
    expect(driveSignature(base)).not.toBe(driveSignature({ ...base, exportAs: "text/csv" }));
    expect(driveSignature(base)).not.toBe(driveSignature({ ...base, restartToken: 1 }));
  });
});

function tableEngine(): EngineHandle {
  return {
    query: async (): Promise<EngineQueryResult> => ({ columns: [{ name: "id", type: "Float64" }], rowCount: 2, rows: [[1], [2]] }),
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async () => {},
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const jobHandler = await import("../../../lib/jobs/handlers/pipelineStep");
  const { createGoogleProvider } = await import("../../../lib/cloudDrive/google/provider");
  const { DriveError } = await import("../../../lib/cloudDrive/types");
  const exporter = await import("../../../lib/pipelines/portability/exportDefinition");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { useDatasetStore, revisionStore, coordinator, runsStore, runner, jobHandler, createGoogleProvider, DriveError, exporter };
}

const node = (id: string, operationId: string, config: unknown): PipelineNode => ({ id, operationId, operationVersion: 1, config, inputs: [], outputs: [] });

// the first test of a run imports the whole pipeline runtime afresh, which takes more than the default five seconds on a loaded machine
describe("data.refreshDrive in runs", { timeout: 60_000 }, () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup() {
    const env = await freshEnv();
    const drive = new FakeGoogleDrive();
    drive.put({ id: "file-sales-01", name: "sales.csv", bytes: text("id\n1\n2\n"), revision: "r1" });
    let signedIn = true;
    const provider = env.createGoogleProvider({
      fetchImpl: drive.fetch,
      sleep: async () => {},
      resourceKeys: async () => ({}),
      token: async (accountId) => {
        if (!signedIn) throw new env.DriveError("auth", "Your Google sign-in has expired (it lasts about an hour).", { reauth: { provider: "google", accountId } });
        return drive.token;
      },
    });
    env.jobHandler.setPipelineStepEngineFactoryForTests(async () => tableEngine());
    env.jobHandler.setPipelineStepRuntimeServicesForTests({ driveProvider: provider });
    const config = { projectId: "proj-1", provider: "google", accountId: "google:p1", accountLabel: "a@example.com", fileId: "file-sales-01", fileName: "sales.csv" };
    const nodes = [node("d", "data.refreshDrive", config)];
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "drive", nodes, edges: [], requiredCapabilities: ["manualExecution"] });
    env.jobHandler.registerPipelineStepJobHandler();
    const stop = env.runner.startScheduler();
    const run = async () => {
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      if (!started.ok) throw new Error(started.issues.map((i) => i.message).join("; "));
      const finished = await env.coordinator.awaitRunTerminal(started.runId);
      const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
      return { run: finished, step: nodeRuns.find((n) => n.nodeId === "d")! };
    };
    const downloads = () => drive.requests.filter((r) => r.url.searchParams.get("alt") === "media").length;
    return { env, drive, run, stop, config, downloads, signOut: () => void (signedIn = false) };
  }

  it("publishes the file, downloads nothing when it has not changed, and publishes again when it has", async () => {
    const s = await setup();
    try {
      const first = await s.run();
      expect(first.run.status, JSON.stringify(first.step)).toBe("succeeded");
      expect(s.downloads()).toBe(1);
      const datasets = () => Object.values(s.env.useDatasetStore.getState().datasets).filter((d) => !d.deletedAt);
      expect(datasets()).toHaveLength(1);
      const dataset = datasets()[0];
      expect(s.env.useDatasetStore.getState().versions[dataset.currentVersionId].label).toMatch(/From Google Drive: sales\.csv/);
      const published = dataset.versionCount;

      const same = await s.run();
      expect(same.run.status).toBe("succeeded");
      expect(s.downloads()).toBe(1);

      // saved again with the same bytes: a new revision, read once, no new version
      s.drive.files.get("file-sales-01")!.revision = "r2";
      await s.run();
      expect(s.downloads()).toBe(2);
      expect(s.env.useDatasetStore.getState().datasets[dataset.id].versionCount).toBe(published);

      Object.assign(s.drive.files.get("file-sales-01")!, { bytes: text("id\n1\n2\n3\n"), revision: "r3" });
      const changed = await s.run();
      expect(changed.run.status).toBe("succeeded");
      expect(s.downloads()).toBe(3);
      expect(s.env.useDatasetStore.getState().datasets[dataset.id].versionCount).toBe(published + 1);

      s.signOut();
      const expired = await s.run();
      expect(expired.run.status).toBe("failed");
      expect(JSON.stringify(expired.step)).toMatch(/sign in to Google Drive/i);
      expect(JSON.stringify(expired.step)).not.toContain(s.drive.token);
    } finally {
      s.stop();
    }
  });

  it("is exported without the account", async () => {
    const s = await setup();
    try {
      const scrubbed = s.env.exporter.scrubConfig(s.config, "data.refreshDrive");
      expect(scrubbed).not.toHaveProperty("accountId");
      expect(scrubbed).not.toHaveProperty("accountLabel");
      expect(scrubbed).toMatchObject({ fileId: "file-sales-01", provider: "google" });
    } finally {
      s.stop();
    }
  });
});
