// Dropbox's own edges: listing and searching, what its errors mean for the person, waiting out a 429, the download request (headers, ranges, a token that ran out), and the hand-over
// from the page Dropbox sends the browser back to. Against a fake Dropbox that answers like the real one.

import { describe, expect, it } from "vitest";
import { dropboxError, dropboxRpc, getItem, listChildrenPage, listRecursive, searchPage, type DropboxRequestOptions } from "@/lib/cloudDrive/dropbox/api";
import { answerFromAddress, isAnswerFor } from "@/lib/cloudDrive/dropbox/callbackProtocol";
import { createDropboxProvider } from "@/lib/cloudDrive/dropbox/provider";
import { createRequestPacer, type RequestPacer } from "@/lib/cloudDrive/requestPacer";
import { DriveError } from "@/lib/cloudDrive/types";
import { FakeDropbox } from "../helpers/fakeDropbox";
import { text } from "../helpers/fakeDrive";

const ACCOUNT = "dropbox:dbid:AAA111";
const unpaced = () => createRequestPacer({ maxConcurrent: 8, minGapMs: 0 });
const options = (dropbox: FakeDropbox, extra: Partial<DropboxRequestOptions> = {}): DropboxRequestOptions => ({ accountId: ACCOUNT, token: async () => dropbox.token, fetchImpl: dropbox.fetch, sleep: async () => {}, pacer: unpaced(), ...extra });
const provider = (dropbox: FakeDropbox, extra: Parameters<typeof createDropboxProvider>[0] = {}) => createDropboxProvider({ fetchImpl: dropbox.fetch, sleep: async () => {}, token: async () => dropbox.token, pacer: unpaced(), ...extra });

describe("listing a Dropbox", () => {
  it("lists a folder page by page, folders first and then by name", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:d1", name: "photos", folder: true });
    dropbox.put({ id: "id:f1", name: "b.csv", bytes: text("b") });
    dropbox.put({ id: "id:f2", name: "a.csv", bytes: text("a") });
    const first = await listChildrenPage(null, options(dropbox));
    expect(first.items.map((i) => i.name)).toEqual(["photos", "b.csv"]);
    expect(first.next).toBeTruthy();
    const second = await listChildrenPage(null, options(dropbox), first.next);
    expect(second.items.map((i) => i.name)).toEqual(["a.csv"]);
    expect(second.next).toBeNull();
  });

  it("describes a file by its revision, size and whether it can be downloaded", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:f1", name: "sales.csv", bytes: text("a,b\n1,2\n"), rev: "015abc" });
    dropbox.put({ id: "id:p1", name: "notes.paper", downloadable: false });
    expect(await getItem({ id: "id:f1" }, options(dropbox))).toMatchObject({ id: "id:f1", name: "sales.csv", folder: false, size: 8, revision: "015abc", modifiedTime: "2026-01-01T00:00:00Z" });
    expect((await getItem({ id: "id:p1" }, options(dropbox))).canDownload).toBe(false);
  });

  it("lists every file below a folder, with paths relative to it, across pages", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:other", name: "elsewhere.csv", bytes: text("x") });
    dropbox.put({ id: "id:coco", name: "Coco", folder: true });
    dropbox.put({ id: "id:train", name: "train", folder: true, parent: "id:coco" });
    dropbox.put({ id: "id:a", name: "a.jpg", parent: "id:train", bytes: text("a") });
    dropbox.put({ id: "id:b", name: "b.jpg", parent: "id:coco", bytes: text("bb") });
    dropbox.put({ id: "id:c", name: "c.jpg", parent: "id:train", bytes: text("ccc") });
    const files = await listRecursive({ id: "id:coco" }, options(dropbox));
    expect(files.map((f) => f.path).sort()).toEqual(["b.jpg", "train/a.jpg", "train/c.jpg"]);
    expect(files.every((f) => !f.folder)).toBe(true);
    // the page size is 2, so the list was asked for again with its cursor
    expect(dropbox.requests.filter((r) => r.url.pathname === "/2/files/list_folder/continue").length).toBeGreaterThan(0);
  });

  it("refuses a folder with more files than a dataset should hold, saying what to do", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:dir", name: "many", folder: true });
    for (let i = 0; i < 5; i++) dropbox.put({ id: `id:f${i}`, name: `f${i}.csv`, parent: "id:dir", bytes: text("x") });
    await expect(listRecursive({ id: "id:dir" }, options(dropbox), 3)).rejects.toThrow(/more than 3 files.*Zip it in Dropbox/);
  });

  it("finds files by name", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:f1", name: "Sales-2026.csv" });
    dropbox.put({ id: "id:f2", name: "notes.txt" });
    expect((await searchPage("sales", options(dropbox))).items.map((i) => i.name)).toEqual(["Sales-2026.csv"]);
  });
});

describe("what Dropbox's answers mean", () => {
  it("tells apart a run-out sign-in, a missing permission, a missing file, a file that can't be downloaded, and a 429", () => {
    expect(dropboxError(401, { error_summary: "expired_access_token/", error: { ".tag": "expired_access_token" } }, ACCOUNT)).toMatchObject({ kind: "auth", reauth: { provider: "dropbox", accountId: ACCOUNT } });
    expect(dropboxError(403, { error_summary: "missing_scope/", error: { ".tag": "missing_scope", required_scope: "files.content.read" } }, ACCOUNT)).toMatchObject({ kind: "consent", reauth: { provider: "dropbox" } });
    expect(dropboxError(403, null, ACCOUNT).kind).toBe("forbidden");
    expect(dropboxError(409, { error_summary: "path/not_found/.." }, ACCOUNT).kind).toBe("not-found");
    expect(dropboxError(409, { error_summary: "unsupported_file/.." }, ACCOUNT).kind).toBe("cannot-download");
    expect(dropboxError(409, { error_summary: "path/restricted_content/.." }, ACCOUNT).kind).toBe("cannot-download");
    expect(dropboxError(429, { error_summary: "too_many_requests/" }, ACCOUNT).kind).toBe("throttled");
    expect(dropboxError(500, null, ACCOUNT).kind).toBe("other");
  });

  it("never repeats a token it was shown", () => {
    const error = new DriveError("other", "failed with Bearer sl.SECRET-TOKEN-VALUE-1234567890 at https://content.dropboxapi.com/x?authorization=Bearer%20abc");
    expect(error.message).not.toContain("SECRET-TOKEN-VALUE");
  });
});

describe("asking Dropbox politely", () => {
  it("waits as long as Dropbox's Retry-After says when it is asked to slow down, then carries on", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:f1", name: "a.csv", bytes: text("a") });
    dropbox.rateLimit = 2;
    const waits: number[] = [];
    const item = await getItem({ id: "id:f1" }, options(dropbox, { sleep: async (ms) => void waits.push(ms) }));
    expect(item.name).toBe("a.csv");
    expect(waits).toEqual([2000, 2000]);
  });

  it("gives up with a clear message when Dropbox keeps saying no", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:f1", name: "a.csv", bytes: text("a") });
    dropbox.rateLimit = 99;
    await expect(getItem({ id: "id:f1" }, options(dropbox))).rejects.toMatchObject({ kind: "throttled" });
    // five tries, not a flood
    expect(dropbox.requests).toHaveLength(5);
  });

  it("asks for a new token once when Dropbox says the one it has run out", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:f1", name: "a.csv", bytes: text("a") });
    const asked: (boolean | undefined)[] = [];
    const item = await getItem({ id: "id:f1" }, options(dropbox, { token: async (force) => (asked.push(force), force ? dropbox.token : "sl.STALE") }));
    expect(item.name).toBe("a.csv");
    expect(asked).toEqual([false, true]);
    // and not again if the new one is refused too
    const stale = await getItem({ id: "id:f1" }, options(dropbox, { token: async () => "sl.STALE" })).catch((e) => e);
    expect(stale).toMatchObject({ kind: "auth" });
  });

  it("makes one call of two identical ones made at the same moment", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:f1", name: "a.csv", bytes: text("a") });
    const [one, two] = await Promise.all([getItem({ id: "id:f1" }, options(dropbox)), getItem({ id: "id:f1" }, options(dropbox))]);
    expect(one).toEqual(two);
    expect(dropbox.requests.filter((r) => r.url.pathname === "/2/files/get_metadata")).toHaveLength(1);
  });

  it("sends no token anywhere but the header, and only to Dropbox", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:f1", name: "a.csv", bytes: text("abcdefgh") });
    const drive = provider(dropbox);
    const item = await drive.describe(ACCOUNT, { id: "id:f1" });
    const plan = drive.readPlan(ACCOUNT, item);
    await (await plan.fetch(plan.url, { headers: { Range: "bytes=0-3" } })).arrayBuffer();
    expect(new Set(dropbox.requests.map((r) => r.url.origin))).toEqual(new Set(["https://api.dropboxapi.com", "https://content.dropboxapi.com"]));
    expect(dropbox.requests.every((r) => !r.url.href.includes(dropbox.token))).toBe(true);
    expect(dropbox.requests.every((r) => r.headers.get("authorization") === `Bearer ${dropbox.token}`)).toBe(true);
  });
});

describe("reading a file from Dropbox", () => {
  it("asks for the file by its id and the piece wanted, and gets exactly that piece", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:f1", name: "a.csv", bytes: text("abcdefgh"), rev: "015a" });
    const drive = provider(dropbox);
    const plan = drive.readPlan(ACCOUNT, await drive.describe(ACCOUNT, { id: "id:f1" }));
    // a stable name that holds no token, never fetched itself
    expect(plan.url).toBe("https://content.dropboxapi.com/2/files/download/id%3Af1#rev=015a");
    expect(plan.generated).toBe(false);
    const response = await plan.fetch(plan.url, { headers: { Range: "bytes=2-5" } });
    expect(response.status).toBe(206);
    expect(new TextDecoder().decode(await response.arrayBuffer())).toBe("cdef");
    expect(response.headers.get("content-range")).toBe("bytes 2-5/8");
    const sent = dropbox.requests.at(-1)!;
    expect(sent.url.pathname).toBe("/2/files/download");
    expect(sent.url.search).toBe("");
    expect(JSON.parse(sent.headers.get("dropbox-api-arg")!)).toEqual({ path: "id:f1" });
    expect(sent.headers.get("range")).toBe("bytes=2-5");
  });

  it("works out Content-Range itself if a browser were not shown it", async () => {
    const dropbox = new FakeDropbox();
    dropbox.exposeRange = false;
    dropbox.put({ id: "id:f1", name: "a.csv", bytes: text("abcdefgh") });
    const drive = provider(dropbox);
    const plan = drive.readPlan(ACCOUNT, await drive.describe(ACCOUNT, { id: "id:f1" }));
    const response = await plan.fetch(plan.url, { headers: { Range: "bytes=4-7" } });
    expect(response.headers.get("content-range")).toBe("bytes 4-7/8");
  });

  it("takes a new token once if the one it has has run out, and goes on", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:f1", name: "a.csv", bytes: text("abcdefgh") });
    const asked: (boolean | undefined)[] = [];
    const drive = provider(dropbox, { token: async (_account, force) => (asked.push(force), force || asked.length === 1 ? (force ? dropbox.token : "sl.STALE") : dropbox.token) });
    const plan = drive.readPlan(ACCOUNT, { id: "id:f1", name: "a.csv", folder: false, size: 8, revision: "015a", modifiedTime: null });
    const response = await plan.fetch(plan.url, { headers: { Range: "bytes=0-3" } });
    expect(response.status).toBe(206);
    expect(asked).toEqual([false, true]);
  });

  it("hands a 429 to the download manager with the wait Dropbox asked for", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:f1", name: "a.csv", bytes: text("abcdefgh") });
    const drive = provider(dropbox);
    const plan = drive.readPlan(ACCOUNT, { id: "id:f1", name: "a.csv", folder: false, size: 8, revision: "015a", modifiedTime: null });
    dropbox.rateLimit = 1;
    const response = await plan.fetch(plan.url, { headers: { Range: "bytes=0-3" } });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("2");
  });

  it("answers a file that is gone or can't be downloaded in the person's words", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:paper", name: "notes.paper", downloadable: false });
    const drive = provider(dropbox);
    const item = { id: "id:paper", name: "notes.paper", folder: false, size: 0, revision: "015a", modifiedTime: null };
    const locked = drive.readPlan(ACCOUNT, item);
    const lockedResponse = await locked.fetch(locked.url, {});
    expect(lockedResponse.status).toBe(409);
    expect(locked.failure("refused", 409)).toMatchObject({ kind: "cannot-download" });

    const gone = drive.readPlan(ACCOUNT, { ...item, id: "id:nothing" });
    expect((await gone.fetch(gone.url, {})).status).toBe(409);
    expect(gone.failure("refused", 409)).toMatchObject({ kind: "not-found" });
  });

  it("says to sign in again when there is no sign-in, instead of retrying", async () => {
    const dropbox = new FakeDropbox();
    const signedOut = new DriveError("auth", "Sign in to Dropbox again to continue.", { reauth: { provider: "dropbox", accountId: ACCOUNT } });
    const drive = provider(dropbox, { token: async () => Promise.reject(signedOut) });
    const plan = drive.readPlan(ACCOUNT, { id: "id:f1", name: "a.csv", folder: false, size: 8, revision: "015a", modifiedTime: null });
    expect((await plan.fetch(plan.url, {})).status).toBe(401);
    expect(plan.failure("The server refused the download (401).", 401)).toBe(signedOut);
    expect(dropbox.requests).toHaveLength(0);
  });

  it("goes through the account's pacer for every call", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:f1", name: "a.csv", bytes: text("abcdefgh") });
    let calls = 0;
    const pacer: RequestPacer = { run: async (work) => (calls++, work()) };
    const drive = provider(dropbox, { pacer });
    const plan = drive.readPlan(ACCOUNT, await drive.describe(ACCOUNT, { id: "id:f1" }));
    await plan.fetch(plan.url, { headers: { Range: "bytes=0-3" } });
    // the description of the file and the piece that was read
    expect(calls).toBe(2);
  });
});

describe("two identical calls from different accounts are not mixed up", () => {
  it("keeps each account's answers apart", async () => {
    const dropbox = new FakeDropbox();
    dropbox.put({ id: "id:f1", name: "a.csv", bytes: text("a") });
    await Promise.all([dropboxRpc("/files/get_metadata", { path: "id:f1" }, { ...options(dropbox), accountId: "dropbox:one" }), dropboxRpc("/files/get_metadata", { path: "id:f1" }, { ...options(dropbox), accountId: "dropbox:two" })]);
    expect(dropbox.requests.filter((r) => r.url.pathname === "/2/files/get_metadata")).toHaveLength(2);
  });
});

describe("the hand-over from Dropbox's page", () => {
  const STATE = "AbCdEf0123456789_-AbCdEf";
  it("reads a code and a state out of the address, and nothing from an address that isn't a DLWAY sign-in", () => {
    expect(answerFromAddress(`?code=abc123&state=${STATE}`)).toEqual({ type: "dlway-dropbox-answer", state: STATE, code: "abc123" });
    expect(answerFromAddress(`?error=access_denied&error_description=The+user+denied&state=${STATE}`)).toMatchObject({ error: "access_denied", errorDescription: "The user denied" });
    expect(answerFromAddress("?code=abc123")).toBeNull();
    expect(answerFromAddress("?code=abc123&state=short")).toBeNull();
    expect(answerFromAddress(`?state=${STATE}`)).toBeNull();
    expect(answerFromAddress("")).toBeNull();
  });

  it("accepts an answer only for the state that was asked", () => {
    const answer = answerFromAddress(`?code=abc123&state=${STATE}`);
    expect(isAnswerFor(answer, STATE)).toBe(true);
    expect(isAnswerFor(answer, "ZZZZZZZZZZZZZZZZZZZZZZZZ")).toBe(false);
    expect(isAnswerFor({ type: "something-else", state: STATE, code: "x" }, STATE)).toBe(false);
    expect(isAnswerFor(null, STATE)).toBe(false);
    expect(isAnswerFor("code", STATE)).toBe(false);
  });
});
