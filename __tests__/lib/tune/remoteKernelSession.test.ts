// The Python session kept in a connected Jupyter kernel, against a fake kernel that says exactly what it was sent and answers as the remote runtime store does.
import { describe, it, expect } from "vitest";
import { RemoteKernelSession, RESULT_MARKER, wrapCall, type RemoteKernelDeps } from "../../../lib/ml/tune/remoteKernelSession";
import { PythonCancelled, type PythonSessionLike } from "../../../lib/ml/tune/pythonSession";
import { createOptunaSampler, OPTUNA_PACKAGES, OPTUNA_SETUP } from "../../../lib/ml/tune/optuna";

type Handlers = Parameters<RemoteKernelDeps["execute"]>[1];

/** A kernel whose answers the test scripts. `answer` is called with each code and the handlers, and may finish the run now or later. */
function fakeKernel(answer: (code: string, handlers: Handlers, index: number) => void) {
  const codes: string[] = [];
  let running = 0;
  let maxRunning = 0;
  let interrupts = 0;
  const deps: RemoteKernelDeps = {
    execute(code, handlers) {
      running++;
      maxRunning = Math.max(maxRunning, running);
      const index = codes.push(code) - 1;
      const done = handlers.onDone;
      answer(code, { ...handlers, onDone: () => { running--; done(); } }, index);
      return String(index);
    },
    async interrupt() {
      interrupts++;
    },
  };
  return { deps, codes, get maxRunning() { return maxRunning; }, get interrupts() { return interrupts; } };
}

const reply = (text: string): Parameters<typeof fakeKernel>[0] => (_code, h) => queueMicrotask(() => { h.onOutput(text); h.onDone(); });

const decode = (code: string): unknown => {
  const match = code.match(/b64decode\("([^"]+)"\)/);
  return match ? JSON.parse(Buffer.from(match[1], "base64").toString("utf-8")) : undefined;
};

describe("wrapCall", () => {
  it("hands data to Python as base64 JSON, never as source, and prints the captured value after a marker", () => {
    const data = { name: 'it\'s "quoted"\nnew line', list: [1, 2.5, null], unicode: "é→日本" };
    const code = wrapCall("result = len(df['list'])", { dataIn: data, dataInName: "df", captureVar: "result" });
    expect(code).not.toContain("quoted");
    expect(decode(code)).toEqual(data);
    expect(code).toContain("result = len(df['list'])");
    expect(code.trimEnd().split("\n").pop()).toBe(`print(${JSON.stringify(RESULT_MARKER)} + _dlway_json.dumps(result, default=str))`);
  });

  it("uses `df` for data unless told otherwise, and has nothing extra when asked for nothing", () => {
    expect(wrapCall("x = 1", { dataIn: 1 })).toMatch(/^df = _dlway_json\.loads/m);
    expect(wrapCall("x = 1")).toBe("import base64 as _dlway_b64, json as _dlway_json\nx = 1");
  });

  it("refuses a name that is not a Python identifier", () => {
    expect(() => wrapCall("x = 1", { dataIn: 1, dataInName: "x; import os" })).toThrow(/not a Python name/);
    expect(() => wrapCall("x = 1", { captureVar: "x)\nimport os" })).toThrow(/not a Python name/);
  });
});

describe("RemoteKernelSession", () => {
  it("starts by checking the kernel answers", async () => {
    const kernel = fakeKernel(reply("Python 3.11.9\n"));
    const session = new RemoteKernelSession(kernel.deps);
    await session.start();
    expect(kernel.codes).toHaveLength(1);
    expect(kernel.codes[0]).toContain("sys.version");
    expect(session.log).toEqual(["Python 3.11.9"]);
  });

  it("says so when no kernel is connected", async () => {
    const session = new RemoteKernelSession({ execute: () => null, interrupt: async () => {} });
    await expect(session.start()).rejects.toThrow(/No remote Python kernel is connected/);
  });

  it("returns the captured value, and keeps what else was printed out of it", async () => {
    const kernel = fakeKernel(reply(`warming up\n${RESULT_MARKER}{"number": 3, "params": {"depth": 7}}\n`));
    const session = new RemoteKernelSession(kernel.deps);
    await session.start().catch(() => undefined);
    const value = await session.run("_asked = _ask()", { captureVar: "_asked" });
    expect(value).toEqual({ number: 3, params: { depth: 7 } });
    expect(session.log).toContain("warming up");
    expect(session.log.join("\n")).not.toContain(RESULT_MARKER);
  });

  it("reads a value whose output arrives in pieces", async () => {
    const kernel = fakeKernel((_c, h) => queueMicrotask(() => {
      const whole = `${RESULT_MARKER}{"a": [1, 2, 3]}\n`;
      for (let i = 0; i < whole.length; i += 7) h.onOutput(whole.slice(i, i + 7));
      h.onDone();
    }));
    expect(await new RemoteKernelSession(kernel.deps).run("x = 1", { captureVar: "x" })).toEqual({ a: [1, 2, 3] });
  });

  it("resolves with nothing when no value was asked for", async () => {
    const kernel = fakeKernel(reply("fine\n"));
    expect(await new RemoteKernelSession(kernel.deps).run("pass")).toBeUndefined();
  });

  it("rejects with the kernel's error, traceback and all", async () => {
    const kernel = fakeKernel((_c, h) => queueMicrotask(() => { h.onError("Traceback (most recent call last):\nValueError: bad"); h.onDone(); }));
    await expect(new RemoteKernelSession(kernel.deps).run("raise ValueError('bad')")).rejects.toThrow(/ValueError: bad/);
  });

  it("rejects when the captured value cannot be read", async () => {
    const kernel = fakeKernel(reply(`${RESULT_MARKER}{not json\n`));
    await expect(new RemoteKernelSession(kernel.deps).run("x = 1", { captureVar: "x" })).rejects.toThrow(/could not be read/);
  });

  it("runs one call at a time, in the order asked, even when they are asked together", async () => {
    const order: string[] = [];
    const kernel = fakeKernel((code, h, i) => setTimeout(() => { order.push(`done ${i}`); h.onOutput(`${RESULT_MARKER}${i}\n`); h.onDone(); }, 15 - i * 5));
    const session = new RemoteKernelSession(kernel.deps);
    const results = await Promise.all([0, 1, 2].map((n) => session.run(`x = ${n}`, { captureVar: "x" })));
    expect(results).toEqual([0, 1, 2]);
    expect(order).toEqual(["done 0", "done 1", "done 2"]);
    expect(kernel.maxRunning).toBe(1);
  });

  it("installs only what the kernel lacks, with the packages handed over as data", async () => {
    const kernel = fakeKernel(reply("Installing optuna…\n"));
    const session = new RemoteKernelSession(kernel.deps);
    await session.install(["optuna"]);
    const code = kernel.codes[0];
    expect(decode(code)).toEqual(["optuna"]);
    expect(code).toContain("_dlway_pkgs = ");
    expect(code).toContain("find_spec");
    expect(code).toContain('"pip", "install"');
  });

  it("stops a call that is aborted: interrupts the kernel, rejects at once, and holds the next call until the kernel lets go", async () => {
    let finishFirst: (() => void) | null = null;
    const kernel = fakeKernel((_c, h, i) => {
      if (i === 0) finishFirst = () => h.onDone();
      else queueMicrotask(() => h.onDone());
    });
    const session = new RemoteKernelSession(kernel.deps);
    const controller = new AbortController();
    const first = session.run("while True: pass", { signal: controller.signal });
    const second = session.run("x = 1");
    await Promise.resolve();
    controller.abort();
    await expect(first).rejects.toBeInstanceOf(PythonCancelled);
    expect(kernel.interrupts).toBe(1);
    // The kernel is still busy with the first call: the second has not been sent.
    await new Promise((r) => setTimeout(r, 20));
    expect(kernel.codes).toHaveLength(1);
    finishFirst!();
    await second;
    expect(kernel.codes).toHaveLength(2);
    expect(kernel.maxRunning).toBe(1);
  });

  it("is cancelled before it starts when already aborted", async () => {
    const kernel = fakeKernel(reply(""));
    const controller = new AbortController();
    controller.abort();
    await expect(new RemoteKernelSession(kernel.deps).run("x = 1", { signal: controller.signal })).rejects.toBeInstanceOf(PythonCancelled);
    expect(kernel.codes).toHaveLength(0);
  });

  it("ends with terminate: the call in progress is stopped, and later calls are cancelled", async () => {
    const kernel = fakeKernel(() => {});
    const session = new RemoteKernelSession(kernel.deps);
    const running = session.run("while True: pass");
    await Promise.resolve();
    session.terminate();
    await expect(running).rejects.toBeInstanceOf(PythonCancelled);
    expect(kernel.interrupts).toBe(1);
  });

  it("asks for the unpinned package, because a real environment has no use for the browser's pins", () => {
    expect(new RemoteKernelSession(fakeKernel(reply("")).deps).optunaPackages).toEqual(["optuna"]);
    expect(OPTUNA_PACKAGES.some((p) => /==/.test(p))).toBe(true);
  });
});

describe("Optuna on a session of the caller's choosing", () => {
  const space = { params: [{ kind: "int" as const, name: "depth", min: 2, max: 20 }] };

  function recorder(): PythonSessionLike & { calls: [string, unknown][]; terminated: boolean } {
    const calls: [string, unknown][] = [];
    let next = 0;
    return {
      calls,
      terminated: false,
      optunaPackages: ["optuna"],
      async start() { calls.push(["start", null]); },
      async install(packages) { calls.push(["install", packages]); },
      async run(code, options) {
        calls.push([code.startsWith("import optuna") || code.trim().startsWith("import optuna") ? "setup" : code, options?.dataIn]);
        return options?.captureVar === "_asked" ? { number: next++, params: { depth: 9 } } : undefined;
      },
      terminate() { this.terminated = true; },
    };
  }

  it("uses it, installs what it asks for, and ends it with the sampler", async () => {
    const session = recorder();
    const statuses: string[] = [];
    const sampler = await createOptunaSampler({ space, seed: 3, direction: "maximize", session, onStatus: (m) => statuses.push(m) });
    expect(statuses[0]).toBe("Checking the remote kernel…");
    expect(session.calls.map(([name]) => name).slice(0, 3)).toEqual(["start", "install", "setup"]);
    expect(session.calls[1][1]).toEqual(["optuna"]);
    expect(session.calls[2][1]).toMatchObject({ space: space.params, seed: 3, direction: "maximize", replay: [] });
    expect(OPTUNA_SETUP).toContain("_ask");

    expect(await sampler.suggest(0, [])).toEqual({ depth: 9 });
    await sampler.tell?.({ number: 0, params: { depth: 9 }, state: "complete", value: 0.7 } as never);
    expect(session.calls.at(-1)).toEqual(["_tell(_result)", { number: 0, state: "complete", value: 0.7 }]);
    sampler.dispose?.();
    expect(session.terminated).toBe(true);
  });

  it("ends the session and says what went wrong when it cannot be set up", async () => {
    const session = recorder();
    session.install = async () => { throw new Error("No matching distribution found for optuna"); };
    await expect(createOptunaSampler({ space, seed: 1, direction: "maximize", session })).rejects.toThrow(/Optuna could not be set up: No matching distribution/);
    expect(session.terminated).toBe(true);
  });
});
