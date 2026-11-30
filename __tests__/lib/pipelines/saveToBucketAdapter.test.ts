// files.saveToBucket: the step that puts what a pipeline made into a cloud bucket. A small in-memory S3 stands in for the store (it checks that every request is signed and that the body is
// the one the signature names), so what is checked is what the step does: the connection it needs, what it refuses, what it names, what it does with a file that is already there, that a
// file is verified after it is put, and that a failure says what had already been saved. The client against a real store is __tests__/live/objectStore.live.test.ts.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ObjectStoreConnection } from "../../../lib/objectStore/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { SaveToBucketAdapterConfig } from "../../../lib/pipelines/adapters/saveToBucketAdapter";

/** An S3 that keeps its objects in memory, and refuses a request that is not signed or whose body is not the one its signature names. */
function fakeStore(options: { failOn?: (method: string, key: string) => Response | null } = {}) {
  const objects = new Map<string, { bytes: Uint8Array; type: string }>();
  const log: string[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const key = decodeURIComponent(url.pathname.split("/").slice(2).join("/"));
    log.push(`${method} ${key}${url.search}`);
    if (!/^AWS4-HMAC-SHA256 Credential=\S+\/\d{8}\/[a-z0-9-]+\/s3\/aws4_request, SignedHeaders=\S+, Signature=[0-9a-f]{64}$/.test(headers.get("authorization") ?? "")) return new Response("<Error><Code>AccessDenied</Code><Message>not signed</Message></Error>", { status: 403 });
    const refused = options.failOn?.(method, key);
    if (refused) return refused;
    if (method === "PUT") {
      const bytes = new Uint8Array(await new Response(init?.body as BodyInit).arrayBuffer());
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource)), (b) => b.toString(16).padStart(2, "0")).join("");
      if (headers.get("x-amz-content-sha256") !== digest) return new Response("<Error><Code>XAmzContentSHA256Mismatch</Code><Message>body differs</Message></Error>", { status: 400 });
      objects.set(key, { bytes, type: headers.get("content-type") ?? "" });
      return new Response(null, { status: 200, headers: { etag: `"${digest.slice(0, 32)}"` } });
    }
    if (method === "HEAD") {
      const found = objects.get(key);
      return found ? new Response(null, { status: 200, headers: { "content-length": String(found.bytes.length), etag: '"x"' } }) : new Response(null, { status: 404 });
    }
    return new Response("<Error><Code>NotImplemented</Code></Error>", { status: 501 });
  });
  return { objects, log, fetchImpl, text: (key: string) => new TextDecoder().decode(objects.get(key)!.bytes) };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const connections = await import("../../../lib/objectStore/connections");
  const { saveToBucketAdapter } = await import("../../../lib/pipelines/adapters/saveToBucketAdapter");
  const privacy = await import("../../../lib/governance/connectionPrivacy");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, connections, saveToBucketAdapter, privacy };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env, name: string, csv: string): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([csv], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 2, columnCount: 2 },
  });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

const bucket = (extra: Partial<ObjectStoreConnection> = {}): ObjectStoreConnection => ({
  id: "bucket_1", name: "Weekly exports", provider: "s3", endpoint: "https://s3.example.com", region: "us-east-1", bucket: "exports", allowWrites: true, createdAt: 1, ...extra,
});
const keys = { accessKeyId: "AKID", secretAccessKey: "SECRET-VALUE-123" };

const config = (extra: Partial<SaveToBucketAdapterConfig> = {}): SaveToBucketAdapterConfig => ({ projectId: "proj-1", connectionId: "bucket_1", prefix: "weekly", onExisting: "rename", dataFormat: "original", ...extra });
const ctxFor = (c: SaveToBucketAdapterConfig, inputs: Record<string, ArtifactReference>, store: ReturnType<typeof fakeStore>): ExecuteContext<SaveToBucketAdapterConfig> => ({
  projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config: c, inputs, runtimeServices: { objectStoreFetch: store.fetchImpl },
});

describe("files.saveToBucket", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("is a step that reaches outside the project: never retried, never reused from a cache", async () => {
    const env = await freshEnv();
    expect(env.saveToBucketAdapter).toMatchObject({ operationId: "files.saveToBucket", sideEffects: "external-write", capabilities: { retries: false, deterministicCaching: false } });
    expect(env.saveToBucketAdapter.cacheResult).toBeFalsy();
  }, 30_000); // the first test pays for loading the dataset store and its formats (about 4 s here, more when the machine is busy)

  it("puts a dataset under the folder, checks it is there at the size sent, and says where", async () => {
    const env = await freshEnv();
    await env.connections.saveConnection(bucket(), keys, { remember: true });
    const data = await addDataset(env, "Sales", "a,b\n1,2\n3,4\n");
    const store = fakeStore();
    const result = await env.saveToBucketAdapter.execute(ctxFor(config(), { data }, store));
    expect(result.reason).toBeUndefined();
    expect(result.ok).toBe(true);
    expect([...store.objects.keys()]).toHaveLength(1);
    const key = [...store.objects.keys()][0];
    expect(key).toMatch(/^weekly\/Sales-v\d+\.csv$/);
    expect(store.text(key)).toBe("a,b\n1,2\n3,4\n");
    expect(result.note).toContain("Saved 1 file to Weekly exports (exports)");
    expect(result.diagnostics[0]).toBe(`exports/${key}`);
    // put, then asked how big it is
    expect(store.log.map((l) => l.split(" ")[0])).toEqual(["HEAD", "PUT", "HEAD"]);
  });

  it("never sends the secret, and names a connection only by its id in the step", async () => {
    const env = await freshEnv();
    await env.connections.saveConnection(bucket(), keys, { remember: true });
    const data = await addDataset(env, "Sales", "a\n1\n");
    const store = fakeStore();
    await env.saveToBucketAdapter.execute(ctxFor(config(), { data }, store));
    for (const call of store.fetchImpl.mock.calls) {
      const text = JSON.stringify([String(call[0]), Object.fromEntries(new Headers(call[1]?.headers).entries())]);
      expect(text).not.toContain("SECRET-VALUE-123");
      expect(text).toContain("AKID"); // the key id is the one thing that names who is asking
    }
    expect(JSON.stringify(config())).not.toContain("AKID");
  });

  it("keeps a file that is there and numbers the new one, or replaces it, or stops, as it is told", async () => {
    const env = await freshEnv();
    await env.connections.saveConnection(bucket(), keys, { remember: true });
    const data = await addDataset(env, "Sales", "a\n1\n");
    const store = fakeStore();
    const first = await env.saveToBucketAdapter.execute({ ...ctxFor(config(), { data }, store), runId: "r1" });
    const key = [...store.objects.keys()][0];
    expect(first.ok).toBe(true);
    // someone else puts a file of their own under that name (what this step wrote is reconciled, not treated as someone else's: see the next test)
    const theirs = () => store.objects.set(key, { bytes: new TextEncoder().encode("someone else's file\n"), type: "text/csv" });
    theirs();

    const second = await env.saveToBucketAdapter.execute({ ...ctxFor(config({ onExisting: "rename" }), { data }, store), runId: "r2" });
    expect(second.ok).toBe(true);
    expect([...store.objects.keys()].sort()).toEqual([key.replace(".csv", " (2).csv"), key].sort());
    expect(second.diagnostics[0]).toContain("(an existing file was kept)");

    const third = await env.saveToBucketAdapter.execute({ ...ctxFor(config({ onExisting: "replace" }), { data }, store), runId: "r3" });
    expect(third.ok).toBe(true);
    expect(third.diagnostics[0]).toContain("(replaced the existing file)");
    expect(store.objects.size).toBe(2);

    theirs();
    const fourth = await env.saveToBucketAdapter.execute({ ...ctxFor(config({ onExisting: "fail" }), { data }, store), runId: "r4" });
    expect(fourth.ok).toBe(false);
    expect(fourth.reason).toContain("is already in \"Weekly exports\"");
    expect(fourth.reason).toContain("Nothing was saved.");
  });

  it("run again with the same output, sends nothing: what this step already put there is reconciled, even when the first run was cut off mid-send", async () => {
    const env = await freshEnv();
    await env.connections.saveConnection(bucket(), keys, { remember: true });
    const data = await addDataset(env, "Sales", "a\n1\n");
    const store = fakeStore();
    // the bytes land, but the answer never comes back
    let cut = true;
    const cutOff = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const response = await store.fetchImpl(input, init);
      if (cut && init?.method === "PUT") {
        cut = false;
        throw new TypeError("Failed to fetch");
      }
      return response;
    });
    const first = await env.saveToBucketAdapter.execute({ ...ctxFor(config({ onExisting: "fail" }), { data }, store), runId: "r1", runtimeServices: { objectStoreFetch: cutOff } });
    expect(first.ok).toBe(false);
    expect(store.objects.size).toBe(1);

    // started again from the failed step, still set to stop at a taken name: the file is this step's own, so it is neither sent again nor a reason to stop
    const second = await env.saveToBucketAdapter.execute({ ...ctxFor(config({ onExisting: "fail" }), { data }, store), runId: "r2" });
    expect(second.reason).toBeUndefined();
    expect(second.ok).toBe(true);
    expect(second.note).toContain("Nothing new to save: 1 file was already in Weekly exports (exports) with the same content, from this step");
    expect(second.diagnostics[0]).toContain("(already there from this step, not sent again)");
    expect(store.log.filter((l) => l.startsWith("PUT"))).toHaveLength(1);

    // a later run of the same step with numbering: still one file, not a numbered copy
    const third = await env.saveToBucketAdapter.execute({ ...ctxFor(config({ onExisting: "rename" }), { data }, store), runId: "r3" });
    expect(third.ok).toBe(true);
    expect(store.objects.size).toBe(1);

    // another step (another node) saving the same bytes there is not this step: its own rule applies
    const other = await env.saveToBucketAdapter.execute({ ...ctxFor(config({ onExisting: "fail" }), { data }, store), runId: "r4", nodeId: "node-2" });
    expect(other.ok).toBe(false);
    expect(other.reason).toContain("is already in \"Weekly exports\"");
  });

  it("refuses, saying why and sending nothing, without a connection, a key, a licence to write, or a folder it may write in", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, "Sales", "a\n1\n");
    const store = fakeStore();
    const gone = await env.saveToBucketAdapter.execute(ctxFor(config(), { data }, store));
    expect(gone.reason).toContain("not in this browser");

    await env.connections.saveConnection(bucket({ allowWrites: false }), keys, { remember: true });
    const readOnly = await env.saveToBucketAdapter.execute(ctxFor(config(), { data }, store));
    expect(readOnly.reason).toContain("is not set to allow writing");

    await env.connections.saveConnection(bucket({ allowWrites: true, writePrefix: "exports" }), null, { remember: true });
    await env.connections.forgetSecret("bucket_1");
    const noKey = await env.saveToBucketAdapter.execute(ctxFor(config({ prefix: "exports/x" }), { data }, store));
    expect(noKey.reason).toContain("does not hold the access key");

    await env.connections.saveConnection(bucket({ allowWrites: true, writePrefix: "exports" }), keys, { remember: false });
    const outside = await env.saveToBucketAdapter.execute(ctxFor(config({ prefix: "elsewhere" }), { data }, store));
    expect(outside.reason).toContain('only lets pipelines write under "exports/"');
    const inside = await env.saveToBucketAdapter.execute(ctxFor(config({ prefix: "exports/monthly" }), { data }, store));
    expect(inside.ok).toBe(true);
    expect(store.objects.size).toBe(1);

    await env.connections.saveConnection(bucket({ endpoint: "http://example.com" }), null, { remember: true });
    const plain = await env.saveToBucketAdapter.execute(ctxFor(config({ prefix: "exports/x" }), { data }, store));
    expect(plain.reason).toContain("must start with https://");
  });

  it("says which file failed and what was already saved before it", async () => {
    const env = await freshEnv();
    await env.connections.saveConnection(bucket(), keys, { remember: true });
    const data = await addDataset(env, "Sales", "a\n1\n");
    const store = fakeStore({ failOn: (method, key) => (method === "PUT" && key.endsWith(".label.txt") ? new Response("<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>", { status: 403 }) : null) });
    const result = await env.saveToBucketAdapter.execute(ctxFor(config({ label: "Internal" }), { data }, store));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("AccessDenied: Access Denied");
    expect(result.reason).toMatch(/1 of 1 file was saved before it stopped: weekly\/Sales-v\d+\.csv/);
    expect(result.reason).not.toContain("SECRET-VALUE-123");
  });

  it("says when the bucket holds a different size than was sent, and when the store refuses the key", async () => {
    const env = await freshEnv();
    await env.connections.saveConnection(bucket(), keys, { remember: true });
    const data = await addDataset(env, "Sales", "a\n1\n");
    const short: ReturnType<typeof fakeStore> = fakeStore({ failOn: (method) => (method === "HEAD" && short.objects.size > 0 ? new Response(null, { status: 200, headers: { "content-length": "1" } }) : null) });
    const result = await env.saveToBucketAdapter.execute(ctxFor(config(), { data }, short));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/was sent as \d+ bytes but the bucket holds 1[.]/);

    const refused = fakeStore({ failOn: () => new Response("<Error><Code>InvalidAccessKeyId</Code><Message>The AWS Access Key Id you provided does not exist</Message></Error>", { status: 403 }) });
    const denied = await env.saveToBucketAdapter.execute({ ...ctxFor(config(), { data }, refused), runId: "r2" });
    expect(denied.reason).toContain("The access key or its secret is not accepted");
  });

  it("tells a bucket that does not allow this site from one that is not there at all", async () => {
    const env = await freshEnv();
    await env.connections.saveConnection(bucket(), keys, { remember: true });
    const data = await addDataset(env, "Sales", "a\n1\n");
    // the browser throws for a blocked answer; the origin itself answers an unreadable (no-cors) request
    const blocked = { objects: new Map(), log: [], text: () => "", fetchImpl: vi.fn(async (_url: string | URL | Request, init?: RequestInit) => { if (init?.mode === "no-cors") return new Response(null); throw new TypeError("Failed to fetch"); }) } as unknown as ReturnType<typeof fakeStore>;
    const cors = await env.saveToBucketAdapter.execute(ctxFor(config(), { data }, blocked));
    expect(cors.reason).toContain("The bucket has to allow this site");
    const down = { ...blocked, fetchImpl: vi.fn(async () => { throw new TypeError("Failed to fetch"); }) } as unknown as ReturnType<typeof fakeStore>;
    const unreachable = await env.saveToBucketAdapter.execute({ ...ctxFor(config(), { data }, down), runId: "r2" });
    expect(unreachable.reason).toContain("Could not reach https://s3.example.com/exports/");
  });

  it("keeps a key for one session when asked, and a remembered one across a reload", async () => {
    const env = await freshEnv();
    await env.connections.saveConnection(bucket({ id: "session" }), keys, { remember: false });
    await env.connections.saveConnection(bucket({ id: "kept" }), keys, { remember: true });
    expect(await env.connections.isSecretRemembered("session")).toBe(false);
    expect(await env.connections.isSecretRemembered("kept")).toBe(true);
    // kept as a key that signs but cannot be read back (connections.ts), whether for the session or on the device
    const held = await env.connections.getSecret("session");
    expect(held).toMatchObject({ accessKeyId: keys.accessKeyId });
    expect(held && "signingKey" in held && held.signingKey).toBeInstanceOf(CryptoKey);
    await env.connections.forgetSecret("kept");
    expect(await env.connections.getSecret("kept")).toBeNull();
    await env.connections.removeConnection("session");
    expect((await env.connections.listConnections()).map((c) => c.id)).toEqual(["kept"]);
  });

  it("makes the connection's privacy level known to the pipeline's privacy check", async () => {
    const env = await freshEnv();
    await env.connections.saveConnection(bucket({ privacy: "public" }), keys, { remember: true });
    expect(env.privacy.connectionPrivacyOf("bucket_1")).toBe("public");
  });
});
