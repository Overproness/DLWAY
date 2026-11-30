// The Azure client against a real Azure Blob service with a SAS: the Azurite emulator (Microsoft's own, which enforces CORS rules and SAS signatures as Azure does, checked 29 Nov 2026), or
// a real storage account. Skipped unless DLWAY_LIVE_AZURE_URL (the account's Blob address, e.g. http://127.0.0.1:10000/devstoreaccount1), DLWAY_LIVE_AZURE_CONTAINER and
// DLWAY_LIVE_AZURE_SAS (a container SAS with Read and List) are set. The container must hold a/b.csv with the text "x,y\n1,2\n" (seed it with the Azure CLI or SDK).
// What it proves that the in-memory store cannot: that a real service accepts the SAS as this client sends it, with the version header, and that its refusals are named. With
// DLWAY_LIVE_AZURE_WRITE_SAS (Read, List, Create and Write) it also writes: one request and in blocks, create-only, under a folder named for the run (Azurite only: nothing is deleted).

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import * as client from "../../lib/objectStore/client";
import { openRangedStream } from "../../lib/objectStore/rangedReader";
import type { ObjectStoreError, ObjectStoreRequest } from "../../lib/objectStore/types";
import { drain } from "../helpers/fakeS3";

const env = process.env;
const run = env.DLWAY_LIVE_AZURE_URL && env.DLWAY_LIVE_AZURE_SAS ? describe : describe.skip;
const request = (sas: string | null = env.DLWAY_LIVE_AZURE_SAS ?? ""): ObjectStoreRequest => ({
  connection: { id: "az", name: "az", provider: "azure", endpoint: env.DLWAY_LIVE_AZURE_URL, region: "auto", bucket: env.DLWAY_LIVE_AZURE_CONTAINER ?? "data", allowWrites: false, createdAt: 0, ...(sas === null ? { anonymous: true } : {}) },
  secret: sas === null ? null : { kind: "sas", sas },
});
const failure = async (promise: Promise<unknown>) => (await promise.catch((e: unknown) => e)) as ObjectStoreError;

run("a real Azure Blob service, with a SAS", () => {
  it("connects, lists a folder and reads a blob whole and by range", async () => {
    expect(await client.testRead(request())).toMatchObject({ ok: true });
    const top = await client.listObjects(request(), { delimiter: "/" });
    expect(top.folders).toContain("a/");
    const [entry] = (await client.listObjects(request(), { prefix: "a/" })).objects;
    expect(entry).toMatchObject({ key: "a/b.csv", size: 8 });
    expect(new TextDecoder().decode(await drain(openRangedStream(request(), { entry, partBytes: 3 })))).toBe("x,y\n1,2\n");
  });

  it("refuses a SAS whose signature was changed, and asks for a SAS when there is none, without repeating either", async () => {
    const tampered = (env.DLWAY_LIVE_AZURE_SAS ?? "").replace(/sig=[^&]+/, "sig=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA%3D");
    const bad = await failure(client.listObjects(request(tampered)));
    expect(bad.kind).toBe("auth");
    expect(bad.message).not.toMatch(/sig=|AAAAAAAA/);
    const none = await failure(client.listObjects(request(null)));
    expect(none.kind).toBe("forbidden");
    expect(none.message).toMatch(/add a SAS/);
  });

  it("hands a reader a link that works on its own (query in place)", async () => {
    const link = await client.objectLink(request(), "a/b.csv");
    const response = await fetch(link, { headers: { range: "bytes=0-2" } });
    expect(response.status).toBe(206);
    expect(await response.text()).toBe("x,y");
  });
});

const writeRun = env.DLWAY_LIVE_AZURE_URL && env.DLWAY_LIVE_AZURE_WRITE_SAS ? describe : describe.skip;
writeRun("writing to a real Azure Blob service, with a SAS that may create and write", () => {
  const folder = `dlway-live-${Date.now()}`;
  it("puts a blob in one request and a big one in blocks, refuses a create-only put onto a taken name, and the blobs read back", async () => {
    const { putObject, headObject } = await import("../../lib/objectStore/write");
    const w = request(env.DLWAY_LIVE_AZURE_WRITE_SAS ?? "");
    await putObject(w, `${folder}/one.csv`, new Blob(["a,b\n1,2\n"], { type: "text/csv" }), { createOnly: true });
    expect(await headObject(w, `${folder}/one.csv`)).toMatchObject({ size: 8 });
    expect(await putObject(w, `${folder}/one.csv`, new Blob(["x"]), { createOnly: true }).catch((e: unknown) => e)).toMatchObject({ kind: "exists" });
    const big = new Uint8Array(64 * 1024 * 1024 + 5000).map((_, i) => (i * 13) & 0xff);
    const sent = await putObject(w, `${folder}/big.bin`, new Blob([big]), { createOnly: true });
    expect(sent.parts).toBe(5);
    const listed = await client.listAll(request(), `${folder}/`);
    expect(listed.objects.map((o) => o.key).sort()).toEqual([`${folder}/big.bin`, `${folder}/one.csv`]);
    const entry = listed.objects.find((o) => o.key.endsWith("big.bin"))!;
    const back = await drain(openRangedStream(request(), { entry }));
    expect(Buffer.from(back).equals(Buffer.from(big))).toBe(true);
  }, 300_000);

  it("writes a step's metadata with a blob, in one request and in blocks, reads it back, and a new run is reconciled from it alone", async () => {
    const { headObject } = await import("../../lib/objectStore/write");
    const { resetStudioDbHandle } = await import("../../lib/idb/schema");
    const { hashBlob } = await import("../../lib/dataHub/storage/hash");
    const records = await import("../../lib/objectStore/writeRecord");
    let puts = 0;
    const counting: typeof fetch = (input, init) => {
      if (init?.method === "PUT") puts++;
      return fetch(input, init);
    };
    const w = { ...request(env.DLWAY_LIVE_AZURE_WRITE_SAS ?? ""), fetchImpl: counting };
    const step = (runId: string) => ({ kind: "pipeline" as const, definitionId: "def-live", nodeId: "save", runId });
    const big = new Blob([new Uint8Array(64 * 1024 * 1024 + 777).map((_, i) => (i * 7) & 0xff)]);
    const plans = (runId: string) => [
      { projectId: "live", source: step(runId), connectionName: "az", key: `${folder}/meta/sales.csv`, body: new Blob(["a,b\n1,2\n"], { type: "text/csv" }), onExisting: "fail" as const },
      { projectId: "live", source: step(runId), connectionName: "az", key: `${folder}/meta/big.bin`, body: big, onExisting: "fail" as const },
    ];
    for (const plan of plans("run-1")) expect(await records.sendFile(w, plan)).toMatchObject({ outcome: "written" });
    const sentFirst = puts;
    for (const plan of plans("run-1")) expect((await headObject(request(), plan.key))?.metadata).toEqual({ "dlway-write": "run-1:save", "dlway-step": "def-live/save", "dlway-run": "run-1", "dlway-sha256": await hashBlob(plan.body) });

    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    resetStudioDbHandle();
    for (const plan of plans("run-2")) expect(await records.sendFile(w, plan)).toMatchObject({ outcome: "reconciled", earlier: "run-1:save" });
    expect(puts).toBe(sentFirst);
  }, 300_000);
});
