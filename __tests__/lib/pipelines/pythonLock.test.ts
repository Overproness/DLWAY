// Locking the offline copy of Python: the hashes recorded, what verification catches (a changed file, a missing one, nothing kept), the
// rules a lock itself must meet, the message to the keeping worker, and who may run Python at the same time as a locked step.

import { describe, it, expect, afterEach, vi } from "vitest";
import { PYTHON_CACHE, PYTHON_SW_URL } from "../../../lib/pipelines/code/pythonOffline";
import { MAX_PYTHON_LOCK_FILES, beginStrictPython, endStrictPython, lockPythonCopy, pythonLockProblems, verifyPythonLock } from "../../../lib/pipelines/code/pythonLock";
import { withPythonGate } from "../../../lib/pipelines/code/pythonGate";

const RUNTIME = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.asm.wasm";
const INDEX = "https://pypi.org/simple/tabulate/?__accept=application%2Fvnd.pypi.simple.v1%2Bjson";
const WHEEL = "https://files.pythonhosted.org/packages/40/44/tabulate-0.9.0-py3-none-any.whl";

const sha = async (text: string) => `sha256-${Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, "0")).join("")}`;

/** An in-memory Cache Storage holding the kept copy. */
function fakeCaches(files: Record<string, string>) {
  const store = new Map(Object.entries(files));
  vi.stubGlobal("caches", {
    has: async (name: string) => name === PYTHON_CACHE && store.size > 0,
    open: async () => ({
      keys: async () => [...store.keys()].map((url) => ({ url })),
      match: async (key: string | { url: string }) => {
        const text = store.get(typeof key === "string" ? key : key.url);
        return text === undefined ? undefined : new Response(text);
      },
    }),
  });
  return store;
}

afterEach(() => vi.unstubAllGlobals());

describe("recording a lock", () => {
  it("hashes every kept file, by the address the worker keeps it under", async () => {
    fakeCaches({ [RUNTIME]: "wasm-bytes", [INDEX]: '{"files":[]}', [WHEEL]: "wheel-bytes" });
    const result = await lockPythonCopy();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lock).toEqual({ [RUNTIME]: await sha("wasm-bytes"), [INDEX]: await sha('{"files":[]}'), [WHEEL]: await sha("wheel-bytes") });
    expect(result.files).toBe(3);
    expect(result.bytes).toBe("wasm-bytes".length + '{"files":[]}'.length + "wheel-bytes".length);
  });

  it("says nothing can be locked when nothing is kept", async () => {
    fakeCaches({});
    expect(await lockPythonCopy()).toMatchObject({ ok: false, message: expect.stringContaining("keep Python for offline use first") });
    vi.stubGlobal("caches", undefined);
    expect(await lockPythonCopy()).toMatchObject({ ok: false });
  });

  it("refuses to lock more files than a lock can hold", async () => {
    fakeCaches(Object.fromEntries(Array.from({ length: MAX_PYTHON_LOCK_FILES + 1 }, (_, i) => [`https://files.pythonhosted.org/packages/x/${i}.whl`, String(i)])));
    expect(await lockPythonCopy()).toMatchObject({ ok: false, message: expect.stringContaining("more than a lock can hold") });
  });
});

describe("checking the kept files against a lock", () => {
  async function locked() {
    const store = fakeCaches({ [RUNTIME]: "wasm-bytes", [WHEEL]: "wheel-bytes" });
    const made = await lockPythonCopy();
    if (!made.ok) throw new Error(made.message);
    return { store, lock: made.lock };
  }

  it("passes when every file is there and unchanged", async () => {
    const { lock } = await locked();
    expect(await verifyPythonLock(lock)).toEqual({ ok: true, files: 2 });
  });

  it("refuses a file whose contents changed, naming it", async () => {
    const { store, lock } = await locked();
    store.set(WHEEL, "tampered-bytes");
    const result = await verifyPythonLock(lock);
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("is not what this step was locked to") });
    expect(result.ok ? "" : result.message).toContain("files.pythonhosted.org");
    expect(result.ok ? "" : result.message).toContain("tabulate-0.9.0-py3-none-any.whl");
  });

  it("refuses a file that is no longer kept, and says how to get it back", async () => {
    const { store, lock } = await locked();
    store.delete(RUNTIME);
    const result = await verifyPythonLock(lock);
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("isn't kept on this device") });
    expect(result.ok ? "" : result.message).toContain("Keep Python for offline use here");
  });

  it("refuses when nothing at all is kept (an imported lock on a fresh browser)", async () => {
    const { lock } = await locked();
    fakeCaches({});
    expect(await verifyPythonLock(lock)).toMatchObject({ ok: false, message: expect.stringContaining("aren't kept on this device") });
  });

  it("is not fooled by an extra file nobody locked: only the locked ones are checked, and only they are allowed through", async () => {
    const { store, lock } = await locked();
    store.set("https://files.pythonhosted.org/packages/ee/evil-1.0-py3-none-any.whl", "extra");
    expect(await verifyPythonLock(lock)).toEqual({ ok: true, files: 2 });
    expect(Object.keys(lock)).not.toContain("https://files.pythonhosted.org/packages/ee/evil-1.0-py3-none-any.whl");
  });
});

describe("the rules a lock itself must meet", () => {
  const good = "sha256-" + "a".repeat(64);
  it("accepts kept Python files with a SHA-256, and no lock at all", () => {
    expect(pythonLockProblems(undefined)).toEqual([]);
    expect(pythonLockProblems({ [RUNTIME]: good, [INDEX]: good, [WHEEL]: good })).toEqual([]);
  });

  it("refuses an empty lock, an address that isn't a kept Python file, and a hash that isn't a SHA-256", () => {
    expect(pythonLockProblems({})).toEqual(["The Python lock is empty."]);
    expect(pythonLockProblems({ "https://evil.example/x.whl": good })[0]).toContain("isn't a kept Python file");
    expect(pythonLockProblems({ "https://cdn.jsdelivr.net/pyodide/v0.99.0/full/pyodide.js": good })[0]).toContain("isn't a kept Python file"); // another runtime version
    expect(pythonLockProblems({ [WHEEL]: "md5-abc" })[0]).toContain("isn't a kept Python file");
    expect(pythonLockProblems({ [WHEEL]: "sha256-" + "A".repeat(64) })).toHaveLength(1); // hex is lower case
  });
});

describe("telling the keeping worker to lock", () => {
  function controlledPage(options: { answer?: boolean; script?: string } = {}) {
    const posted: { message: Record<string, unknown> }[] = [];
    const worker = {
      scriptURL: `http://localhost:3000${options.script ?? PYTHON_SW_URL}`,
      postMessage(message: Record<string, unknown>, transfer: MessagePort[]) {
        posted.push({ message });
        if (options.answer !== false) transfer[0].postMessage({ ok: true });
      },
    };
    vi.stubGlobal("navigator", { serviceWorker: { controller: worker } });
    return posted;
  }

  it("sends the files the lock covers and when the lock lapses on its own, and ends it by the same id", async () => {
    const posted = controlledPage();
    const begun = await beginStrictPython([RUNTIME, WHEEL], 60_000);
    expect(begun.ok).toBe(true);
    if (!begun.ok) return;
    expect(posted[0].message).toMatchObject({ type: "strict", id: begun.run.id, keys: [RUNTIME, WHEEL] });
    expect(posted[0].message.until as number).toBeGreaterThan(Date.now() + 50_000);
    expect(posted[0].message.until as number).toBeLessThanOrEqual(Date.now() + 60_000);
    await endStrictPython(begun.run);
    expect(posted[1].message).toEqual({ type: "strict-end", id: begun.run.id });
  });

  it("won't run a locked step when no worker answers for the page, or the one that does isn't ours, or it doesn't acknowledge", async () => {
    vi.stubGlobal("navigator", { serviceWorker: { controller: null } });
    expect(await beginStrictPython([RUNTIME], 1000)).toMatchObject({ ok: false, message: expect.stringContaining("isn't answering for this page") });
    controlledPage({ script: "/some-other-worker.js" });
    expect(await beginStrictPython([RUNTIME], 1000)).toMatchObject({ ok: false, message: expect.stringContaining("isn't answering for this page") });
    controlledPage({ answer: false });
    vi.useFakeTimers();
    const pending = beginStrictPython([RUNTIME], 1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toMatchObject({ ok: false, message: expect.stringContaining("didn't acknowledge") });
    vi.useRealTimers();
  });
});

describe("who may run Python together", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

  it("lets runs that aren't locked share the runtime", async () => {
    let running = 0;
    let most = 0;
    const job = async () => {
      running++;
      most = Math.max(most, running);
      await tick();
      running--;
    };
    await Promise.all([withPythonGate(false, job), withPythonGate(false, job), withPythonGate(false, job)]);
    expect(most).toBe(3);
  });

  it("runs a locked step alone: it waits for the others, and they wait for it", async () => {
    const log: string[] = [];
    const job = (name: string) => async () => {
      log.push(`start ${name}`);
      await tick();
      log.push(`end ${name}`);
    };
    const first = withPythonGate(false, job("a"));
    const locked = withPythonGate(true, job("locked"));
    const after = withPythonGate(false, job("b"));
    await Promise.all([first, locked, after]);
    expect(log).toEqual(["start a", "end a", "start locked", "end locked", "start b", "end b"]);
  });

  it("lets the next run go even when a locked one fails", async () => {
    await expect(withPythonGate(true, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await withPythonGate(false, async () => "ok")).toBe("ok");
    expect(await withPythonGate(true, async () => "alone")).toBe("alone");
  });
});
