// @vitest-environment jsdom
// The cloud bucket step of the Add-data wizard, rendered for real (React, the real key store over fake IndexedDB) and driven as a person would: Azure with a SAS link pasted, Google with
// a token, query in place for Parquet, the parse step promise for one CSV, and the key never leaving for anywhere but the store. The stores are the in-memory fakes; the real browser
// checks (CORS) were run in Edge, 29–30 Nov 2026.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAzure, FakeGcs } from "../../helpers/fakeCloud";
import type { BucketImportJobInput } from "../../../lib/objectStore/importJob";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const text = () => document.body.textContent ?? "";
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
const button = (label: RegExp) => Array.from(document.body.querySelectorAll("button")).find((b) => label.test(b.textContent ?? "") || label.test(b.getAttribute("aria-label") ?? "")) as HTMLButtonElement | undefined;
async function click(target: HTMLElement | undefined | null) {
  expect(target, "the element to click").toBeTruthy();
  await act(async () => target!.click());
}
/** Types into a controlled input the way React notices. */
async function type(id: string, value: string) {
  const input = byId<HTMLInputElement>(id);
  expect(input, `#${id}`).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function settle(until: () => boolean, what: string) {
  for (let i = 0; i < 100 && !until(); i++) await act(async () => new Promise((r) => setTimeout(r, 20)));
  expect(until(), what).toBe(true);
}

async function mount(onImport: (input: BucketImportJobInput) => Promise<void>, initialLink?: string) {
  const { CloudBucketSource } = await import("../../../components/studio/datahub/wizard/CloudBucketSource");
  await act(async () => root.render(createElement(CloudBucketSource, { onImport, initialLink })));
  // the saved connections load from IndexedDB first; with none, the form opens
  await settle(() => !!byId("cloud-bucket"), `the form (page says: ${text().slice(0, 300)})`);
}

describe("the cloud bucket step", () => {
  it("Azure: a pasted SAS link fills the form, connects, lists, and links Parquet to be read in place", async () => {
    const store = new FakeAzure("data");
    store.put("sales/year=2025/a.parquet", "PAR1....PAR1");
    store.put("sales/year=2025/b.parquet", "PAR1....PAR1");
    store.put("sales/readme.txt", "hi");
    vi.stubGlobal("fetch", store.fetch);
    const onImport = vi.fn(async () => undefined);
    const sas = "sv=2022-11-02&sr=c&sp=rl&se=2099-01-01T00:00:00Z&sig=goodsig";
    await mount(onImport, `https://acct.blob.core.windows.net/data/sales/?${sas}`);

    // handed over (From URL): the form is open, filled from the link, the SAS among it
    expect(byId<HTMLInputElement>("cloud-account")?.value).toBe("acct");
    expect(byId<HTMLInputElement>("cloud-bucket")?.value).toBe("data");
    expect(byId<HTMLInputElement>("cloud-sas")?.value).toBe(sas);
    expect(text()).toContain("the SAS from the link is filled in");

    await click(button(/Check & connect/));
    await settle(() => text().includes("Azure · data"), "connected");
    await settle(() => text().includes("year=2025"), "listed");
    // the SAS went to Azure, in the address, with the service version; nothing else was contacted
    expect(store.requests.every((r) => r.url.host === "acct.blob.core.windows.net")).toBe(true);
    expect(store.requests.filter((r) => r.url.searchParams.get("comp") === "list").every((r) => r.headers["x-ms-version"] && r.url.searchParams.get("sig") === "goodsig")).toBe(true);

    // into the partition folder, tick both files, choose Query in place
    await click(Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent?.includes("year=2025")));
    await settle(() => text().includes("a.parquet"), "the folder's files");
    for (const name of ["a.parquet", "b.parquet"]) {
      const box = Array.from(document.body.querySelectorAll("label")).find((l) => l.textContent?.includes(name))!.querySelector("input")!;
      await click(box);
    }
    await click(button(/^Query in place$/));
    expect(text()).toContain("Nothing is copied");
    await click(button(/Link 2 files/));
    expect(onImport).toHaveBeenCalledTimes(1);
    const input = (onImport.mock.calls[0] as unknown as [BucketImportJobInput])[0];
    expect(input).toMatchObject({ mode: "live", prefix: "sales/year=2025/" });
    expect(input.objects.map((o) => o.key)).toEqual(["sales/year=2025/a.parquet", "sales/year=2025/b.parquet"]);
    expect(JSON.stringify(input)).not.toContain("goodsig");

    // kept: the connection as Azure, the SAS in the key store only
    const connections = await import("../../../lib/objectStore/connections");
    const [saved] = await connections.listConnections();
    expect(saved).toMatchObject({ provider: "azure", endpoint: "https://acct.blob.core.windows.net", bucket: "data", lastTest: { ok: true } });
    expect(JSON.stringify(saved)).not.toContain("goodsig");
    expect(await connections.getSecret(saved.id)).toEqual({ kind: "sas", sas });
  });

  it("Azure: an expired SAS is named before anything is sent", async () => {
    const store = new FakeAzure("data");
    vi.stubGlobal("fetch", store.fetch);
    await mount(vi.fn());
    await click(button(/^Azure Blob$/));
    await type("cloud-account", "acct");
    await type("cloud-bucket", "data");
    await type("cloud-sas", "sv=2022-11-02&sp=rl&se=2020-01-01T00:00:00Z&sig=goodsig");
    await click(button(/Check & connect/));
    await settle(() => text().includes("expired on"), "the expiry named");
    expect(store.requests).toHaveLength(0);
  });

  it("Google: a pasted token reads a bucket over the JSON interface, and one CSV is promised its parse options", async () => {
    const store = new FakeGcs("lake");
    store.put("daily/sales.csv", "region;amount\nnorth;1\n");
    vi.stubGlobal("fetch", store.fetch);
    const onImport = vi.fn(async () => undefined);
    await mount(onImport);
    await click(button(/^Google Cloud Storage$/));
    await click(button(/^Access token$/));
    expect(text()).toContain("needs no CORS rule");
    await type("cloud-bucket", "lake");
    await type("cloud-gtoken", "ya29.good-token");
    await click(button(/Check & connect/));
    await settle(() => text().includes("Google · lake"), "connected");
    expect(store.requests.every((r) => r.headers.authorization === "Bearer ya29.good-token")).toBe(true);
    await settle(() => text().includes("daily"), "listed");
    await click(Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent?.includes("daily")));
    await settle(() => text().includes("sales.csv"), "the file");
    await click(Array.from(document.body.querySelectorAll("label")).find((l) => l.textContent?.includes("sales.csv"))!.querySelector("input"));
    expect(text()).toContain("You see its parse options");
    // a CSV cannot be read in place
    expect(button(/^Query in place$/)?.disabled).toBe(true);
    await click(button(/Download 1 file/));
    expect((onImport.mock.calls[0] as unknown as [BucketImportJobInput])[0]).toMatchObject({ mode: "import", objects: [{ key: "daily/sales.csv" }] });
  });

  it("S3: a directory bucket is refused with its reason", async () => {
    vi.stubGlobal("fetch", vi.fn());
    await mount(vi.fn());
    await type("cloud-bucket", "fast--usw2-az1--x-s3");
    await type("cloud-key", "AKIDEXAMPLE");
    await type("cloud-secret", "secret");
    await click(button(/Check & connect/));
    await settle(() => text().includes("directory buckets"), "the refusal");
  });
});
