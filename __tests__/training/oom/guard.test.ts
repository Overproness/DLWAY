// The out-of-memory guard (lib/training/oom/python/dlway_oom.py), run on a CPU-only PyTorch with errors injected: what it calls recoverable, the ladder it climbs, that a
// recovered step is the same step (equal parameters), and what it does when nothing is left. Needs Python with torch and numpy (DLWAY_PYTHON); skipped without it.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OOM_GUARD_PY, OOM_GUARD_VERSION } from "@/lib/training/oom/guardPy";

const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;
const ready = (() => {
  if (!python) return false;
  try {
    execFileSync(python, ["-c", "import torch, numpy"], { stdio: "ignore", timeout: 120000 });
    return true;
  } catch {
    return false;
  }
})();

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "dlway-oom-"));
  writeFileSync(join(dir, "dlway_oom.py"), OOM_GUARD_PY);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Runs a script beside the guard; its last line of output is JSON. */
function run(script: string, env: Record<string, string> = {}): { code: number; out: unknown; stderr: string } {
  const file = join(dir, `case-${Math.random().toString(36).slice(2)}.py`);
  writeFileSync(file, `import json, sys\nsys.path.insert(0, ${JSON.stringify(dir)})\nimport torch\nimport dlway_oom as g\n${script}`);
  try {
    const stdout = execFileSync(python!, ["-X", "utf8", file], { env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", ...env }, encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out: JSON.parse(stdout.trim().split("\n").pop()!), stderr: "" };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    const last = String(failed.stdout ?? "").trim().split("\n").pop() ?? "";
    let out: unknown = null;
    try {
      out = JSON.parse(last);
    } catch {
      /* the script ended before it printed */
    }
    return { code: failed.status ?? 1, out, stderr: String(failed.stderr ?? "") };
  }
}

/** A tiny model and a deterministic step, shared by the equality cases. */
const MODEL = `
def make():
    torch.manual_seed(7)
    return torch.nn.Sequential(torch.nn.Linear(6, 12), torch.nn.Tanh(), torch.nn.Linear(12, 3))
data_x = torch.randn(64, 6, generator=torch.Generator().manual_seed(3))
data_y = torch.randint(0, 3, (64,), generator=torch.Generator().manual_seed(4))
def micro_for(model):
    def run_micro(rows, weight):
        idx = torch.tensor(list(rows))
        loss = torch.nn.functional.cross_entropy(model(data_x[idx]), data_y[idx])  # the mean over these rows
        (loss * weight).backward()
        return float(loss.detach()) * weight
    return run_micro
def flat(model):
    return [float(v) for p in model.parameters() for v in p.detach().flatten()]
`;

describe.skipIf(!ready)("what counts as running out of memory", () => {
  it("knows its own version and ships as the file in the repository", () => {
    expect(OOM_GUARD_VERSION).toBe(1);
    expect(OOM_GUARD_PY).toBe(readFileSync(join(process.cwd(), "lib/training/oom/python/dlway_oom.py"), "utf8").replace(/\r\n/g, "\n"));
  });

  it("calls the allocator's error and the library failures recoverable, a broken CUDA context fatal, and everything else not its business", () => {
    const { out } = run(`
cases = {
  "torch OOM": g.classify(torch.OutOfMemoryError("CUDA out of memory. Tried to allocate 2.00 GiB")),
  "cublas": g.classify(RuntimeError("CUDA error: CUBLAS_STATUS_ALLOC_FAILED when calling cublasCreate(handle)")),
  "cudnn": g.classify(RuntimeError("cuDNN error: CUDNN_STATUS_NOT_ENOUGH_WORKSPACE")),
  "plain text": g.classify(RuntimeError("CUDA error: out of memory")),
  "mps": g.classify(RuntimeError("MPS backend out of memory (MPS allocated: 1.2 GB)")),
  "host": g.classify(MemoryError()),
  "illegal": g.classify(RuntimeError("CUDA error: an illegal memory access was encountered")),
  "assert": g.classify(RuntimeError("CUDA error: device-side assert triggered")),
  "value": g.classify(ValueError("expected 3 got 4")),
  "shape": g.classify(RuntimeError("mat1 and mat2 shapes cannot be multiplied (4x3 and 5x2)")),
}
print(json.dumps(cases))
`);
    expect(out).toEqual({
      "torch OOM": "oom",
      cublas: "oom",
      cudnn: "oom",
      "plain text": "oom",
      mps: "oom",
      host: "oom",
      illegal: "fatal-cuda",
      assert: "fatal-cuda",
      value: "other",
      shape: "other",
    });
  });

  it("reads how much the failed allocation asked for", () => {
    const { out } = run(`print(json.dumps([g.requested_bytes("Tried to allocate 2.00 GiB (GPU 0; 6 GiB total"), g.requested_bytes("Tried to allocate 512.00 MiB"), g.requested_bytes("no number here")]))`);
    expect(out).toEqual([2 * 1024 ** 3, 512 * 1024 ** 2, null]);
  });

  it("halves to the largest divisor of the effective batch, so every optimizer step keeps the same rows", () => {
    const { out } = run(`
def ladder(total):
    seq, micro = [total], total
    while micro > 1:
        micro = g.largest_divisor_at_most(total, micro // 2)
        seq.append(micro)
    return seq
print(json.dumps({"32": ladder(32), "10": ladder(10), "7": ladder(7), "12": ladder(12), "1": ladder(1)}))
`);
    expect(out).toEqual({ "32": [32, 16, 8, 4, 2, 1], "10": [10, 5, 2, 1], "7": [7, 1], "12": [12, 6, 3, 1], "1": [1] });
  });
});

describe.skipIf(!ready)("a recovered step is the step", () => {
  const BOTH = `${MODEL}
def one_step(guard_kwargs, inject=None, policy=None, hooks=None):
    model = make()
    optimizer = torch.optim.SGD(model.parameters(), lr=0.1)
    events = []
    guard = g.OomGuard(events.append, effective_batch=32, inject=inject, policy=policy, hooks=hooks, **guard_kwargs)
    loss = guard.step(list(range(32)), micro_for(model), zero_grad=lambda: optimizer.zero_grad(set_to_none=True), optimizer_step=optimizer.step)
    return model, guard, events, loss
`;

  it("gives the same parameters after an out-of-memory error in the backward pass as after none, within 1e-6, having kept the effective batch", () => {
    const { out } = run(`${BOTH}
plain, g0, e0, l0 = one_step({})
hurt, g1, e1, l1 = one_step({}, inject="step=1,micro>8,phase=backward")
worst = max(abs(a - b) for a, b in zip(flat(plain), flat(hurt)))
print(json.dumps({"worst": worst, "loss": [l0, l1], "plain": g0.settings(), "hurt": g1.settings(), "kinds": [e["kind"] for e in e1],
  "actions": [e.get("action") for e in e1 if e["kind"] == "recovery"], "phases": [e.get("phase") for e in e1 if e["kind"] == "oom"],
  "effective": [e.get("effectiveBatch") for e in e1], "changes": [e.get("changesNumbers") for e in e1 if e["kind"] == "recovery"]}))
`);
    const result = out as { worst: number; loss: number[]; plain: Record<string, unknown>; hurt: Record<string, unknown>; kinds: string[]; actions: string[]; phases: string[]; effective: number[]; changes: boolean[] };
    expect(result.worst).toBeLessThan(1e-6);
    expect(result.loss[1]).toBeCloseTo(result.loss[0], 6);
    expect(result.plain).toMatchObject({ microBatch: 32, accumulation: 1 });
    // 32 fails, 16 fails, 8 works: the guard halved twice, each time after an OOM it reported, and the step the rows see is still 32.
    expect(result.hurt).toMatchObject({ microBatch: 8, accumulation: 4, checkpointing: false, precision: "fp32" });
    expect(result.kinds).toEqual(["oom", "recovery", "oom", "recovery"]);
    expect(result.actions).toEqual(["split", "split"]);
    expect(result.phases).toEqual(["backward", "backward"]);
    expect(result.effective.every((n) => n === 32)).toBe(true);
    expect(result.changes).toEqual([false, false]);
  });

  it("gives the same parameters when the error is in the forward pass, and when it fires once only", () => {
    const { out } = run(`${BOTH}
plain, _, _, _ = one_step({})
forward, gf, ef, _ = one_step({}, inject="step=1,micro>16,phase=forward")
once, go, eo, _ = one_step({}, inject="step=1,phase=backward,times=1")
print(json.dumps({"forward": max(abs(a - b) for a, b in zip(flat(plain), flat(forward))), "once": max(abs(a - b) for a, b in zip(flat(plain), flat(once))),
  "forwardSettings": gf.settings(), "onceSettings": go.settings(), "onceEvents": [e["kind"] for e in eo]}))
`);
    const result = out as { forward: number; once: number; forwardSettings: { microBatch: number }; onceSettings: { microBatch: number }; onceEvents: string[] };
    expect(result.forward).toBeLessThan(1e-6);
    expect(result.once).toBeLessThan(1e-6);
    expect(result.forwardSettings.microBatch).toBe(16);
    expect(result.onceSettings.microBatch).toBe(16);
    expect(result.onceEvents).toEqual(["oom", "recovery"]);
  });

  it("keeps the split for the next step, so it does not fail the same way again", () => {
    const { out } = run(`${MODEL}
model = make()
optimizer = torch.optim.SGD(model.parameters(), lr=0.1)
events = []
guard = g.OomGuard(events.append, effective_batch=32, inject="micro>8,phase=forward")
for step in range(3):
    guard.step(list(range(32)), micro_for(model), zero_grad=lambda: optimizer.zero_grad(set_to_none=True), optimizer_step=optimizer.step)
print(json.dumps({"ooms": len([e for e in events if e["kind"] == "oom"]), "micro": guard.micro_batch, "steps": guard.step_index}))
`);
    expect(out).toEqual({ ooms: 2, micro: 8, steps: 3 });
  });

  it("is a plain step when nothing goes wrong, and when the guard is switched off", () => {
    const { out } = run(`${BOTH}
plain, gp, ep, _ = one_step({})
off, go, eo, _ = one_step({}, policy={"enabled": False})
print(json.dumps({"events": ep, "diff": max(abs(a - b) for a, b in zip(flat(plain), flat(off))), "micro": gp.micro_batch}))
`);
    expect(out).toEqual({ events: [], diff: 0, micro: 32 });
  });
});

describe.skipIf(!ready)("the ladder past splitting", () => {
  const STEP = `${MODEL}
def guarded(inject, policy=None, hooks=None, effective=4, micro=None, state_path=None):
    model = make()
    optimizer = torch.optim.SGD(model.parameters(), lr=0.1)
    events = []
    guard = g.OomGuard(events.append, effective_batch=effective, micro_batch=micro, inject=inject, policy=policy, hooks=hooks, state_path=state_path)
    try:
        guard.step(list(range(effective)), micro_for(model), zero_grad=lambda: optimizer.zero_grad(set_to_none=True), optimizer_step=optimizer.step)
        outcome = "done"
    except g.RecoveryFailed as error:
        outcome = "failed:" + error.reason
    return guard, events, outcome
`;

  it("turns on activation checkpointing at one row at a time, then stops with a diagnosis when that is not enough", () => {
    const { out } = run(`${STEP}
calls = []
guard, events, outcome = guarded("phase=forward,micro>0", hooks={"checkpointing": lambda: calls.append("on")})
print(json.dumps({"outcome": outcome, "calls": calls, "actions": [e.get("action") for e in events if e["kind"] == "recovery"], "last": events[-1]["kind"], "reason": events[-1].get("reason"), "settings": guard.settings()}))
`);
    expect(out).toMatchObject({ outcome: "failed:static", calls: ["on"], actions: ["split", "split", "checkpointing"], last: "recovery-failed", reason: "static" });
  });

  it("changes the precision only where the person allowed it, and says the numbers changed", () => {
    const { out } = run(`${STEP}
chosen = []
hooks = {"checkpointing": lambda: None, "precision": lambda name: chosen.append(name) or "bf16"}
refused, er, _ = guarded("phase=forward,micro>0,times=4", policy={"precision": "never"}, hooks=hooks, effective=1)
allowed, ea, outcome = guarded("phase=forward,micro>0,times=2", policy={"precision": "allowed"}, hooks=hooks, effective=1)
print(json.dumps({"refused": [e.get("action") for e in er if e["kind"] == "recovery"], "allowed": [e.get("action") for e in ea if e["kind"] == "recovery"], "precision": allowed.settings()["precision"],
  "changes": [e.get("changesNumbers") for e in ea if e["kind"] == "recovery"], "outcome": outcome}))
`);
    const result = out as { refused: string[]; allowed: string[]; precision: string; changes: boolean[]; outcome: string };
    expect(result.refused).not.toContain("precision");
    expect(result.allowed).toEqual(["checkpointing", "precision"]);
    expect(result.changes).toEqual([false, true]);
    expect(result.precision).toBe("bf16");
    expect(result.outcome).toBe("done");
  });

  it("never retries an optimizer-phase error in place: it reloads the last checkpoint, and fails when it cannot", () => {
    const { out } = run(`${STEP}
reloads = []
guard, events, outcome = guarded("phase=optimizer,times=1", hooks={"reload": lambda: reloads.append(1) or True})
nohook, e2, outcome2 = guarded("phase=optimizer,times=1", policy={"restart": False})
print(json.dumps({"outcome": outcome, "reloads": len(reloads), "actions": [e.get("action") for e in events if e["kind"] == "recovery"], "micro": guard.micro_batch,
  "outcome2": outcome2, "phase": [e.get("phase") for e in events if e["kind"] == "oom"]}))
`);
    expect(out).toEqual({ outcome: "done", reloads: 1, actions: ["reload"], micro: 4, outcome2: "failed:static", phase: ["optimizer"] });
  });

  it("stops after max_recoveries so a run never loops, and says how many", () => {
    const { out } = run(`${STEP}
guard, events, outcome = guarded("phase=forward,micro>0", policy={"max_recoveries": 1}, effective=64, micro=64)
failed = [e for e in events if e["kind"] == "recovery-failed"][0]
print(json.dumps({"outcome": outcome, "reason": failed["reason"], "message": failed["message"]}))
`);
    const result = out as { outcome: string; reason: string; message: string };
    expect(result.outcome).toBe("failed:limit");
    expect(result.reason).toBe("limit");
    expect(result.message).toContain("Recovered 1 times and still running out of memory");
  });

  it("asks its launcher for a restart (exit code 3) when the CUDA context is gone, having saved where it had got to", () => {
    const state = join(dir, "oom_state.json");
    const { code } = run(`${STEP}
guard, events, outcome = guarded("fatal,phase=forward,times=1", effective=8, micro=4, state_path=${JSON.stringify(state)})
`);
    expect(code).toBe(3);
    const saved = JSON.parse(readFileSync(state, "utf8"));
    expect(saved).toMatchObject({ guardVersion: 1, effectiveBatch: 8, state: { microBatch: 4, restarts: 1 } });
  });

  it("takes its state back from a checkpoint and puts the switched-on settings back through the hooks", () => {
    const { out } = run(`${STEP}
calls = []
guard, events, _ = guarded("phase=forward,micro>0,times=3", hooks={"checkpointing": lambda: calls.append("ckpt")}, effective=4)
saved = guard.state_dict()
fresh = g.OomGuard(lambda e: None, effective_batch=4, hooks={"checkpointing": lambda: calls.append("restored")})
fresh.load_state_dict(json.loads(json.dumps(saved)))
print(json.dumps({"saved": saved, "restored": fresh.settings(), "calls": calls}))
`);
    const result = out as { saved: { microBatch: number; checkpointing: boolean; recoveries: number }; restored: { microBatch: number; accumulation: number }; calls: string[] };
    expect(result.restored.microBatch).toBe(result.saved.microBatch);
    expect(result.restored.accumulation).toBe(4 / result.saved.microBatch);
    expect(result.saved.recoveries).toBeGreaterThan(0);
    expect(result.calls.filter((c) => c === "restored")).toHaveLength(result.saved.checkpointing ? 1 : 0);
  });

  it("splits an evaluation pass without touching the training settings", () => {
    const { out } = run(`${STEP}
events = []
guard = g.OomGuard(events.append, effective_batch=16, inject="phase=eval,micro>4")
results = guard.eval_step(list(range(16)), lambda chunk: len(chunk))
print(json.dumps({"results": results, "train": guard.micro_batch, "eval": guard.state["evalMicroBatch"], "kinds": [e.get("phase") for e in events if e["kind"] == "recovery"]}))
`);
    expect(out).toEqual({ results: [4, 4, 4, 4], train: 16, eval: 4, kinds: ["eval", "eval"] });
  });

  it("says what it can when nothing fits and there is no GPU to measure, instead of making numbers up", () => {
    const { out } = run(`print(json.dumps(g.OomGuard(None, effective_batch=4).diagnose()))`);
    expect(out).toMatchObject({ staticBytes: null, perRowBytes: null, deviceTotalBytes: null, device: "cpu", message: expect.stringContaining("nothing smaller was left to try") });
  });

  describe("the Windows memory cap (a driver that lends a card's work to system memory turns an out-of-memory error into a crawl)", () => {
    // A stand-in `torch.cuda` with a 6 GB card of which 5 GB is free, so the logic is tested on any machine; the real card's behaviour is scripts/oom-hardware-check.py.
    const FAKE = `
GB = 1024 ** 3
class FakeCuda:
    calls = []
    def is_available(self): return True
    def mem_get_info(self): return (5 * GB, 6 * GB)
    def memory_reserved(self): return GB // 2
    def memory_allocated(self): return 0
    def max_memory_allocated(self): return 0
    def get_device_name(self): return "Fake 6GB"
    def set_per_process_memory_fraction(self, fraction): FakeCuda.calls.append(fraction)
    def empty_cache(self): pass
    def reset_peak_memory_stats(self): pass
torch.cuda = FakeCuda()
`;
    it("limits a Windows process to 95% of what is free (and what it already holds), and says so", () => {
      const { out } = run(`${FAKE}
sys.platform = "win32"
events = []
guard = g.OomGuard(events.append, effective_batch=8)
print(json.dumps({"cap": guard.cap_bytes, "fractions": FakeCuda.calls, "warning": [e["message"] for e in events if e["kind"] == "warning"], "memory": guard.memory()["capBytes"]}))
`);
      const result = out as { cap: number; fractions: number[]; warning: string[]; memory: number };
      const expected = Math.floor(5.5 * 1024 ** 3 * 0.95);
      expect(result.cap).toBe(expected);
      expect(result.memory).toBe(expected);
      expect(result.fractions).toHaveLength(1);
      expect(result.fractions[0]).toBeCloseTo(expected / (6 * 1024 ** 3), 9);
      expect(result.warning).toHaveLength(1);
      expect(result.warning[0]).toMatch(/lend a graphics card's work to ordinary memory/);
      expect(result.warning[0]).toMatch(/GB of the card/);
    });

    it("does nothing off Windows, with no card, with the guard off, with the policy off, or when DLWAY_OOM_NO_CAP is set", () => {
      const { out } = run(`${FAKE}
sys.platform = "linux"
linux = g.OomGuard(None, effective_batch=8).cap_bytes
sys.platform = "win32"
off = g.OomGuard(None, effective_batch=8, policy={"enabled": False}).cap_bytes
no_policy = g.OomGuard(None, effective_batch=8, policy={"cap_device_memory": False}).cap_bytes
FakeCuda.is_available = lambda self: False
no_card = g.OomGuard(None, effective_batch=8).cap_bytes
print(json.dumps({"linux": linux, "off": off, "noPolicy": no_policy, "noCard": no_card, "calls": FakeCuda.calls}))
`);
      expect(out).toEqual({ linux: null, off: null, noPolicy: null, noCard: null, calls: [] });
      const { out: env } = run(`${FAKE}
sys.platform = "win32"
print(json.dumps({"cap": g.OomGuard(None, effective_batch=8).cap_bytes, "calls": FakeCuda.calls}))
`, { DLWAY_OOM_NO_CAP: "1" });
      expect(env).toEqual({ cap: null, calls: [] });
    });

    it("never asks for more than the whole card", () => {
      const { out } = run(`${FAKE}
sys.platform = "win32"
FakeCuda.mem_get_info = lambda self: (6 * GB, 6 * GB)
FakeCuda.memory_reserved = lambda self: 2 * GB
g.cap_device_memory()
print(json.dumps(FakeCuda.calls))
`);
      expect(out).toEqual([1]);
    });
  });
});
