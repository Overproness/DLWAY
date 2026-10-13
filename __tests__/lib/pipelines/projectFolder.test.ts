// The folder-writing service: a file is reported written only after it was read back, an existing file is kept or
// replaced as asked, folders are created as needed, and every failure comes back as something a person can act on.

import { describe, it, expect, afterEach } from "vitest";
import { asHandle, FakeDirectory } from "../../helpers/fakeFolder";
import {
  accessProjectFolder,
  describeFolderError,
  FOLDER_NEEDS_PERMISSION,
  listFolders,
  readTextFrom,
  setProjectFolderAccessForTests,
  writeFileInto,
} from "../../../lib/pipelines/portability/projectFolder";

afterEach(() => setProjectFolderAccessForTests(null));

describe("writing a file into the project folder", () => {
  it("creates the folders, writes text, and reports what landed", async () => {
    const project = new FakeDirectory();
    const written = await writeFileInto(asHandle(project), ["exports", "weekly"], "report.csv", "a,b\n1,2\n", "rename");
    expect(written).toEqual({ path: "exports/weekly/report.csv", bytes: 8, replaced: false, renamed: false });
    expect(await project.read("exports/weekly/report.csv")).toBe("a,b\n1,2\n");
  });

  it("counts bytes, not characters", async () => {
    const project = new FakeDirectory();
    const written = await writeFileInto(asHandle(project), ["x"], "note.txt", "héllo, ok", "rename");
    expect(written.bytes).toBe(new TextEncoder().encode("héllo, ok").length);
  });

  it("writes a Blob's bytes exactly", async () => {
    const project = new FakeDirectory();
    const blob = new Blob([new Uint8Array([0, 1, 2, 250, 255])]);
    const written = await writeFileInto(asHandle(project), [], "data.bin", blob, "rename");
    expect(written.bytes).toBe(5);
    const file = await (await project.getFileHandle("data.bin")).getFile();
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([0, 1, 2, 250, 255]);
  });

  it("keeps an existing file and numbers the new one, again and again", async () => {
    const project = new FakeDirectory();
    await project.put("out/report.csv", "old");
    const first = await writeFileInto(asHandle(project), ["out"], "report.csv", "new-1", "rename");
    const second = await writeFileInto(asHandle(project), ["out"], "report.csv", "new-2", "rename");
    expect(first).toMatchObject({ path: "out/report (2).csv", renamed: true, replaced: false });
    expect(second).toMatchObject({ path: "out/report (3).csv", renamed: true });
    expect(await project.read("out/report.csv")).toBe("old"); // never touched
    expect(await project.read("out/report (2).csv")).toBe("new-1");
    expect(await project.read("out/report (3).csv")).toBe("new-2");
  });

  it("replaces an existing file when asked to", async () => {
    const project = new FakeDirectory();
    await project.put("out/report.csv", "old contents that are longer");
    const written = await writeFileInto(asHandle(project), ["out"], "report.csv", "new", "replace");
    expect(written).toMatchObject({ path: "out/report.csv", replaced: true, renamed: false });
    expect(await project.read("out/report.csv")).toBe("new");
    expect(await project.listAll()).toEqual(["out/report.csv"]);
  });

  it("never writes over a folder that has the file's name", async () => {
    const project = new FakeDirectory();
    await project.put("out/report.csv/inner.txt", "x");
    const written = await writeFileInto(asHandle(project), ["out"], "report.csv", "new", "rename");
    expect(written.path).toBe("out/report (2).csv");
  });

  it("does not say it worked when the file landed short", async () => {
    const project = new FakeDirectory();
    project.failures.set("big.csv", "short");
    await expect(writeFileInto(asHandle(project), ["out"], "big.csv", "0123456789", "rename")).rejects.toThrow("out/big.csv was written incompletely (9 of 10 bytes).");
  });

  it("passes on a write that fails, so the step can say why", async () => {
    const project = new FakeDirectory();
    project.failures.set("full.csv", "throw");
    const failure = await writeFileInto(asHandle(project), [], "full.csv", "x", "rename").catch((e) => e);
    expect(describeFolderError(failure)).toBe("The disk is full.");
  });
});

describe("reading back and listing", () => {
  it("reads a file's text, and returns null when it isn't there", async () => {
    const project = new FakeDirectory();
    await project.put(".dlway/pipelines/p1/definition.json", '{"a":1}');
    expect(await readTextFrom(asHandle(project), [".dlway", "pipelines", "p1"], "definition.json")).toBe('{"a":1}');
    expect(await readTextFrom(asHandle(project), [".dlway", "pipelines", "p2"], "definition.json")).toBeNull();
    expect(await readTextFrom(asHandle(project), [".dlway", "pipelines", "p1"], "nope.json")).toBeNull();
  });

  it("lists only folders, sorted, and nothing when the folder doesn't exist", async () => {
    const project = new FakeDirectory();
    await project.put(".dlway/pipelines/b/definition.json", "{}");
    await project.put(".dlway/pipelines/a/definition.json", "{}");
    await project.put(".dlway/pipelines/loose.txt", "x");
    expect(await listFolders(asHandle(project), [".dlway", "pipelines"])).toEqual(["a", "b"]);
    expect(await listFolders(asHandle(project), ["nowhere"])).toEqual([]);
  });
});

describe("reasons a person can act on", () => {
  it("turns folder errors into plain sentences", () => {
    expect(describeFolderError(new DOMException("x", "NotAllowedError"))).toBe(FOLDER_NEEDS_PERMISSION);
    expect(describeFolderError(new DOMException("x", "NotFoundError"))).toContain("moved or deleted");
    expect(describeFolderError(new DOMException("x", "QuotaExceededError"))).toBe("The disk is full.");
    expect(describeFolderError(new DOMException("x", "InvalidStateError"))).toContain("in use");
    expect(describeFolderError(new Error("something else"))).toBe("something else");
  });

  it("gives the same reason when there is nowhere to write", async () => {
    setProjectFolderAccessForTests(async () => ({ ok: false, reason: "No project folder is connected." }));
    expect(await accessProjectFolder("p", { prompt: false })).toEqual({ ok: false, reason: "No project folder is connected." });
  });

  it("explains a browser that can't write to folders at all", async () => {
    // Node has no File System Access API, which is exactly the situation of an unsupported browser.
    const access = await accessProjectFolder("p", { prompt: false });
    expect(access.ok).toBe(false);
    if (!access.ok) expect(access.reason).toContain("Chrome, Edge");
  });
});
