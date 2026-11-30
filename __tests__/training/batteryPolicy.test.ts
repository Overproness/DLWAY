import { afterEach, describe, expect, it, vi } from "vitest";
import { PauseGate } from "@/lib/jobs/pauseGate";
import type { BatteryLike } from "@/lib/training/battery";
import { BATTERY_PAUSE_KEY, DEFAULT_BATTERY_POLICY, getBatteryPolicy, guardWithBattery, setBatteryPolicy } from "@/lib/training/batteryPolicy";

class FakeBattery implements BatteryLike {
  listeners = new Map<string, Set<() => void>>();
  constructor(public level: number, public charging: boolean) {}
  addEventListener(type: string, listener: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }
  set(level: number, charging: boolean) {
    this.level = level;
    this.charging = charging;
    for (const set of this.listeners.values()) for (const listener of set) listener();
  }
}
const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the battery setting", () => {
  it("is on at 20% until the person changes it, and keeps what they set", () => {
    const storage = memory();
    expect(getBatteryPolicy(storage)).toEqual(DEFAULT_BATTERY_POLICY);
    expect(DEFAULT_BATTERY_POLICY).toEqual({ on: true, threshold: 0.2 });
    expect(setBatteryPolicy({ threshold: 0.3 }, storage)).toBe(true);
    expect(getBatteryPolicy(storage)).toEqual({ on: true, threshold: 0.3 });
    setBatteryPolicy({ on: false }, storage);
    expect(getBatteryPolicy(storage)).toEqual({ on: false, threshold: 0.3 });
  });

  it("falls back to the default for anything unreadable or out of range", () => {
    const storage = memory();
    storage.setItem(BATTERY_PAUSE_KEY, "not json");
    expect(getBatteryPolicy(storage)).toEqual(DEFAULT_BATTERY_POLICY);
    storage.setItem(BATTERY_PAUSE_KEY, JSON.stringify({ on: true, threshold: 0.95 }));
    expect(getBatteryPolicy(storage).threshold).toBe(0.2);
  });
});

describe("guarding work that can pause", () => {
  it("holds the work when unplugged below the line, says why, and lets it go when the charger is back", async () => {
    const battery = new FakeBattery(0.15, false);
    const gate = new PauseGate();
    const messages: string[] = [];
    const { watch, stop } = await guardWithBattery(gate, { getBattery: async () => battery, policy: DEFAULT_BATTERY_POLICY, onMessage: (m) => messages.push(m) });
    expect(watch?.supported).toBe(true);
    expect(gate.requested).toBe(true);
    expect(messages[0]).toBe("Paused to save your work: battery 15%. Plug in to continue, or continue anyway.");
    battery.set(0.15, true);
    expect(gate.requested).toBe(false);
    expect(messages[1]).toMatch(/charging again/);
    stop();
  });

  it("does nothing when the person turned it off, or the browser has no battery information", async () => {
    const gate = new PauseGate();
    const low = new FakeBattery(0.05, false);
    expect((await guardWithBattery(gate, { getBattery: async () => low, policy: { on: false, threshold: 0.2 } })).watch).toBeNull();
    expect(gate.requested).toBe(false);
    expect((await guardWithBattery(gate, { getBattery: undefined, policy: DEFAULT_BATTERY_POLICY })).watch).toBeNull();
    expect(gate.requested).toBe(false);
  });

  it("never undoes a pause the person asked for", async () => {
    const battery = new FakeBattery(0.5, true);
    const gate = new PauseGate();
    const { stop } = await guardWithBattery(gate, { getBattery: async () => battery, policy: DEFAULT_BATTERY_POLICY });
    gate.request(); // the person's own Pause
    battery.set(0.1, false);
    battery.set(0.1, true);
    expect(gate.requested).toBe(true);
    stop();
  });
});

describe("a tuning search in the job centre", () => {
  it("pauses itself on a low battery and goes on when it is plugged in, logging both", async () => {
    const battery = new FakeBattery(0.12, false);
    vi.stubGlobal("navigator", { getBattery: async () => battery });
    const { enqueueLiveJob, liveJobHandler } = await import("@/lib/jobs/liveWork");
    const job = enqueueLiveJob({
      projectId: "p",
      kind: "tune",
      title: "search",
      pausable: true,
      run: async (ctx) => {
        await ctx.pause.hold(ctx.signal);
        return { done: true };
      },
    });
    const logs: string[] = [];
    let finished = false;
    const running = liveJobHandler({ job, signal: new AbortController().signal, report() {}, log: (_level, message) => logs.push(message) }).then(() => {
      finished = true;
    });
    await vi.waitFor(() => expect(logs[0]).toMatch(/Paused to save your work: battery 12%/));
    expect(finished).toBe(false);
    battery.set(0.12, true);
    await running;
    expect(finished).toBe(true);
    expect(logs.some((m) => /charging again/.test(m))).toBe(true);
  });

  it("leaves work that cannot pause alone", async () => {
    const battery = new FakeBattery(0.05, false);
    vi.stubGlobal("navigator", { getBattery: async () => battery });
    const { enqueueLiveJob, liveJobHandler } = await import("@/lib/jobs/liveWork");
    const job = enqueueLiveJob({ projectId: "p", kind: "error-analysis", title: "errors", run: async () => ({ ok: true }) });
    const logs: string[] = [];
    await liveJobHandler({ job, signal: new AbortController().signal, report() {}, log: (_l, m) => logs.push(m) });
    expect(logs).toEqual([]);
  });
});
