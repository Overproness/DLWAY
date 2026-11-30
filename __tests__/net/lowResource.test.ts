import { describe, expect, it, vi } from "vitest";
import { DEFAULT_BATTERY_THRESHOLD, watchBattery, type BatteryLike } from "@/lib/training/battery";
import { dataSaverState, shouldAskFirst } from "@/lib/net/dataSaver";
import { PauseGate } from "@/lib/jobs/pauseGate";

function fakeBattery(level: number, charging: boolean) {
  const listeners = new Map<string, Set<() => void>>();
  const battery: BatteryLike & { set(level: number, charging: boolean): void } = {
    level,
    charging,
    addEventListener: (type, fn) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type, fn) => void listeners.get(type)?.delete(fn),
    set(nextLevel, nextCharging) {
      const chargingChanged = nextCharging !== battery.charging;
      battery.level = nextLevel;
      battery.charging = nextCharging;
      for (const fn of listeners.get(chargingChanged ? "chargingchange" : "levelchange") ?? []) fn();
    },
  };
  return battery;
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("battery awareness", () => {
  it("pauses at 20% unplugged, after saving a checkpoint, and goes on by itself when plugged in", async () => {
    const battery = fakeBattery(0.5, false);
    const gate = new PauseGate();
    const order: string[] = [];
    const watch = await watchBattery({
      getBattery: async () => battery,
      gate,
      checkpoint: async () => void order.push("checkpoint"),
      onPaused: (message) => order.push(message),
      onResumed: () => order.push("resumed"),
    });
    expect(watch.supported).toBe(true);
    expect(gate.requested).toBe(false);
    battery.set(0.19, false);
    await settle();
    expect(gate.requested).toBe(true);
    expect(watch.paused()).toBe(true);
    expect(order).toEqual(["checkpoint", "Paused to save your work: battery 19%. Plug in to continue, or continue anyway."]);
    battery.set(0.19, true);
    await settle();
    expect(gate.requested).toBe(false);
    expect(order[order.length - 1]).toBe("resumed");
    watch.stop();
  });

  it("does not pause at exactly the line, or while charging, and the line can be moved", async () => {
    const gate = new PauseGate();
    const battery = fakeBattery(0.2, false);
    await watchBattery({ getBattery: async () => battery, gate });
    expect(gate.requested).toBe(false);
    battery.set(0.05, true);
    await settle();
    expect(gate.requested).toBe(false);
    const strict = new PauseGate();
    const second = fakeBattery(0.35, false);
    await watchBattery({ getBattery: async () => second, gate: strict, threshold: 0.4 });
    expect(strict.requested).toBe(true);
    expect(DEFAULT_BATTERY_THRESHOLD).toBe(0.2);
  });

  it("pauses at once when it starts already low", async () => {
    const gate = new PauseGate();
    const watch = await watchBattery({ getBattery: async () => fakeBattery(0.1, false), gate });
    expect(gate.requested).toBe(true);
    expect(watch.paused()).toBe(true);
  });

  it("lets the person continue anyway, and catches the next dip after a charge", async () => {
    const battery = fakeBattery(0.15, false);
    const gate = new PauseGate();
    const watch = await watchBattery({ getBattery: async () => battery, gate });
    expect(gate.requested).toBe(true);
    watch.continueAnyway();
    expect(gate.requested).toBe(false);
    battery.set(0.1, false);
    await settle();
    expect(gate.requested).toBe(false); // they said continue
    battery.set(0.9, true);
    await settle();
    battery.set(0.15, false);
    await settle();
    expect(gate.requested).toBe(true);
  });

  it("never undoes a pause the person asked for, and lets go of its own when stopped", async () => {
    const battery = fakeBattery(0.5, true);
    const gate = new PauseGate();
    gate.request(); // the job centre's Pause button
    const watch = await watchBattery({ getBattery: async () => battery, gate });
    battery.set(0.05, false);
    await settle();
    battery.set(0.05, true);
    await settle();
    expect(gate.requested).toBe(true);
    gate.release();
    battery.set(0.1, false);
    await settle();
    expect(gate.requested).toBe(true);
    watch.stop();
    expect(gate.requested).toBe(false);
  });

  it("still pauses when the checkpoint fails", async () => {
    const gate = new PauseGate();
    await watchBattery({ getBattery: async () => fakeBattery(0.1, false), gate, checkpoint: async () => Promise.reject(new Error("disk full")) });
    expect(gate.requested).toBe(true);
  });

  it("does nothing where the browser has no battery information", async () => {
    const gate = new PauseGate();
    expect((await watchBattery({ getBattery: undefined, gate })).supported).toBe(false);
    expect((await watchBattery({ getBattery: vi.fn().mockRejectedValue(new Error("blocked")), gate })).supported).toBe(false);
    expect(gate.requested).toBe(false);
  });
});

describe("data saver", () => {
  it("is on when the browser asks for less data, on a 2G connection, or when chosen, and the manual choice wins", () => {
    expect(dataSaverState(null, { saveData: true })).toEqual({ active: true, reason: "save-data" });
    expect(dataSaverState(null, { effectiveType: "2g" })).toEqual({ active: true, reason: "slow-connection" });
    expect(dataSaverState(null, { effectiveType: "slow-2g" }).active).toBe(true);
    expect(dataSaverState(null, { effectiveType: "4g" }).active).toBe(false);
    expect(dataSaverState(null, undefined).active).toBe(false);
    expect(dataSaverState(true, { effectiveType: "4g" })).toEqual({ active: true, reason: "manual" });
    expect(dataSaverState(false, { saveData: true })).toEqual({ active: false, reason: null });
  });
  it("makes only large optional downloads wait for a say-so", () => {
    const on = dataSaverState(true, null);
    const off = dataSaverState(null, null);
    expect(shouldAskFirst(on, 400 * 1024 * 1024, true)).toBe(true);
    expect(shouldAskFirst(on, null, true)).toBe(true);
    expect(shouldAskFirst(on, 1024, true)).toBe(false);
    expect(shouldAskFirst(on, 400 * 1024 * 1024, false)).toBe(false);
    expect(shouldAskFirst(off, 400 * 1024 * 1024, true)).toBe(false);
  });
});
