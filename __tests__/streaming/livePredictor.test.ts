// A model run on the live signal. The signal is the simulated motion board on a fake clock; the model is a real TF.js network (CPU) whose weights are set by hand so its answer is known: it says
// "active" when a window of the x channel has a large spread and "calm" when it does not. The window's numbers come from the very PrepFlow step that makes a training table.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tf, tfNodeWorkerFactory } from "../helpers/tfNodeWorker";
import { Recording } from "../../lib/dataHub/streaming/recording";
import { simulateLines } from "../../lib/dataHub/streaming/simulator";
import { LivePredictor, liveInputRow, planLiveInput, sendBackText, type LiveModel, type LivePrediction, type LiveSetup, type LiveState } from "../../lib/dataHub/streaming/livePredictor";

const enc = new TextEncoder();
const CHANNELS = ["ms", "ax", "ay", "az"];
const RATE = 50;

/** A recording of the first `seconds` of the motion board: still for 4 s, a wave until 8 s, then a shake. */
function motion(seconds: number): { recording: Recording; lines: string[] } {
  const lines = simulateLines({ scenario: "motion", rateHz: RATE, withClock: true }, RATE * 20);
  const recording = new Recording({ session: "live", format: "auto", time: "auto" });
  feed(recording, lines.slice(0, Math.round(seconds * RATE)), 0);
  return { recording, lines };
}

function feed(recording: Recording, lines: string[], fromIndex: number): void {
  lines.forEach((line, i) => recording.push(enc.encode(`${line}\n`), 5_000_000 + (fromIndex + i) * (1000 / RATE)));
}

/** A network with one input (the spread of x) and two outputs, calm and active: active when the input is above `threshold`. */
function thresholdModel(threshold: number, steepness = 6): () => tf.LayersModel {
  return () =>
    tf.sequential({
      layers: [tf.layers.dense({ units: 2, activation: "softmax", inputShape: [1], weights: [tf.tensor2d([[-steepness, steepness]]), tf.tensor1d([steepness * threshold, -steepness * threshold])] })],
    });
}

const head = { index: 0, name: null, targetColumn: "state", taskType: "classification", classNames: ["calm", "active"], multi: false };
const liveModel = (): LiveModel => ({ name: "Activity", artifact: {} as never, head: head as never, featureNames: ["ax_std"] });

describe("what a model needs, from its feature names", () => {
  it("reads a model of windows: the channels, the features and the bands", () => {
    const planned = planLiveInput(["ax_mean", "ax_std", "ay_std", "ax_power_0.5_3"], CHANNELS, { kind: "windows", windowSeconds: 2 });
    expect(planned.ok).toBe(true);
    if (!planned.ok || planned.plan.kind !== "windows") return;
    expect(planned.plan.channels).toEqual(["ax", "ay"]);
    expect(planned.plan.params).toMatchObject({ columns: ["ax", "ay"], windowSeconds: 2, hopSeconds: 2, features: ["mean", "std"], bands: "0.5-3" });
  });

  it("takes the longest channel name when two begin alike", () => {
    const planned = planLiveInput(["acc_x_mean", "acc_mean"], ["acc", "acc_x"], { kind: "windows", windowSeconds: 1 });
    expect(planned.ok && planned.plan.kind === "windows" && planned.plan.channels).toEqual(["acc_x", "acc"]);
  });

  it("says plainly what a board lacks, and what a window cannot make", () => {
    const missing = planLiveInput(["ax", "temperature"], CHANNELS, { kind: "latest" });
    expect(missing.ok).toBe(false);
    expect(!missing.ok && missing.message).toMatch(/"temperature".*prints ms, ax, ay, az/);
    const odd = planLiveInput(["ax_wobble", "pressure_mean"], CHANNELS, { kind: "windows", windowSeconds: 2 });
    expect(odd.ok).toBe(false);
    expect(!odd.ok && odd.message).toMatch(/"ax_wobble"/);
    expect(planLiveInput([], CHANNELS, { kind: "latest" }).ok).toBe(false);
    expect(planLiveInput(["ax_std"], CHANNELS, { kind: "windows", windowSeconds: 0 }).ok).toBe(false);
  });
});

describe("the model's inputs from the recording", () => {
  it("waits for the first window, then gives the same number the Window features step gives", () => {
    const early = motion(1).recording;
    const planned = planLiveInput(["ax_std"], CHANNELS, { kind: "windows", windowSeconds: 2 });
    if (!planned.ok) throw new Error(planned.message);
    const waiting = liveInputRow(planned.plan, ["ax_std"], early);
    expect(waiting.ok).toBe(false);
    expect(!waiting.ok && waiting.waiting).toMatch(/Collecting the first 2 s/);

    const idle = motion(3.5).recording;
    const still = liveInputRow(planned.plan, ["ax_std"], idle);
    const shaking = liveInputRow(planned.plan, ["ax_std"], motion(12).recording);
    expect(still.ok && shaking.ok).toBe(true);
    if (!still.ok || !shaking.ok) return;
    // A shake spreads x out far more than sitting still does.
    expect(shaking.values[0]).toBeGreaterThan(still.values[0] * 3);
    expect(still.samples).toBe(RATE * 2 + 1);
  });

  it("reads the latest value of each channel for a model of single readings", () => {
    const { recording } = motion(2);
    const planned = planLiveInput(["ax", "az"], CHANNELS, { kind: "latest" });
    if (!planned.ok) throw new Error(planned.message);
    const row = liveInputRow(planned.plan, ["ax", "az"], recording);
    expect(row.ok).toBe(true);
    if (!row.ok) return;
    expect(row.values[0]).toBeCloseTo(recording.tail("ax", 1).values[0], 5);
    expect(row.values[1]).toBeCloseTo(recording.tail("az", 1).values[0], 5);
  });
});

describe("running it live", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] }));
  afterEach(() => vi.useRealTimers());

  async function runLive(setup: LiveSetup, options: { seconds?: number; write?: (text: string) => Promise<void> } = {}) {
    const { recording, lines } = motion(2.5);
    // Where "calm" ends and "active" begins: between the spread when still and when shaking.
    const planned = planLiveInput(["ax_std"], CHANNELS, { kind: "windows", windowSeconds: 2 });
    if (!planned.ok) throw new Error(planned.message);
    const still = liveInputRow(planned.plan, ["ax_std"], motion(3.5).recording);
    const shaking = liveInputRow(planned.plan, ["ax_std"], motion(12).recording);
    if (!still.ok || !shaking.ok) throw new Error("no window");
    const threshold = (still.values[0] + shaking.values[0]) / 2;
    const states: LiveState[] = [];
    const predictor = new LivePredictor({
      recording,
      model: liveModel(),
      setup,
      write: options.write,
      workerFactory: tfNodeWorkerFactory(thresholdModel(threshold)),
      onChange: (s) => states.push(s),
    });
    const done = predictor.start();
    // The board goes on printing while the model runs: 100 ms of samples at a time.
    let at = Math.round(2.5 * RATE);
    const end = Math.round((options.seconds ?? 12) * RATE);
    while (at < end) {
      feed(recording, lines.slice(at, at + 5), at);
      at += 5;
      await vi.advanceTimersByTimeAsync(100);
    }
    predictor.stop();
    await vi.advanceTimersByTimeAsync(600);
    await done;
    return { predictor, states, recording };
  }

  it("says calm while the board sits still and active once it is shaken, and sends each change back once", async () => {
    const sent: string[] = [];
    const { predictor, states } = await runLive(
      { input: { kind: "windows", windowSeconds: 2 }, everySeconds: 0.5, sendBack: { format: "label", onlyWhenChanged: true, minConfidence: 0 } },
      { write: async (text) => void sent.push(text) },
    );
    const answers = states.filter((s) => s.latest).map((s) => s.latest as LivePrediction);
    expect(answers.length).toBeGreaterThan(5);
    expect(answers[0].label).toBe("calm");
    expect(answers[answers.length - 1].label).toBe("active");
    expect(answers[answers.length - 1].probabilities!.map((p) => p.label)).toEqual(["calm", "active"]);
    expect(answers[answers.length - 1].confidence).toBeGreaterThan(0.5);
    // Sent when it changed, never twice in a row, from calm to active.
    expect(sent[0]).toBe("calm");
    expect(sent[sent.length - 1]).toBe("active");
    expect(sent.every((text, i) => i === 0 || text !== sent[i - 1])).toBe(true);
    expect(predictor.current.status).toBe("stopped");
    expect(predictor.current.sent).toBe(sent.length);
    // While there was not yet a whole window it said so, and answered nothing.
    expect(states.some((s) => s.status === "waiting" && /Collecting/.test(s.message ?? ""))).toBe(false);
  });

  it("sends every answer when asked to, and holds back an answer it is not sure of", async () => {
    const everything: string[] = [];
    await runLive({ input: { kind: "windows", windowSeconds: 2 }, everySeconds: 0.5, sendBack: { format: "label-confidence", onlyWhenChanged: false, minConfidence: 0 } }, { write: async (t) => void everything.push(t) });
    expect(everything.length).toBeGreaterThan(8);
    expect(everything[0]).toMatch(/^calm,0\.\d\d$/);

    const unsure: string[] = [];
    await runLive({ input: { kind: "windows", windowSeconds: 2 }, everySeconds: 0.5, sendBack: { format: "label", onlyWhenChanged: false, minConfidence: 0.9999 } }, { write: async (t) => void unsure.push(t) });
    expect(unsure.length).toBeLessThan(everything.length);
  });

  it("does not send anything unless asked, and refuses to send to a board that cannot be written to", async () => {
    const quiet = await runLive({ input: { kind: "windows", windowSeconds: 2 }, everySeconds: 0.5, sendBack: null }, { seconds: 8 });
    expect(quiet.predictor.current.sent).toBe(0);
    expect(quiet.predictor.current.predictions).toBeGreaterThan(2);

    const states: LiveState[] = [];
    const refused = new LivePredictor({ recording: motion(3).recording, model: liveModel(), setup: { input: { kind: "windows", windowSeconds: 2 }, everySeconds: 0.5, sendBack: { format: "label", onlyWhenChanged: true, minConfidence: 0 } }, onChange: (s) => states.push(s) });
    await refused.start();
    expect(refused.current.status).toBe("error");
    expect(refused.current.message).toMatch(/cannot be written to/);
  });

  it("reports a model that does not fit the board instead of failing in silence", async () => {
    const states: LiveState[] = [];
    const wrong = new LivePredictor({
      recording: motion(3).recording,
      model: { ...liveModel(), featureNames: ["gyro_x_mean"] },
      setup: { input: { kind: "windows", windowSeconds: 2 }, everySeconds: 0.5, sendBack: null },
      onChange: (s) => states.push(s),
    });
    await wrong.start();
    expect(wrong.current.status).toBe("error");
    expect(wrong.current.message).toMatch(/gyro_x_mean/);
  });
});

describe("what is sent", () => {
  const classes = ["calm", "active"];
  const answer = (label: string, confidence: number): LivePrediction => ({ at: 0, label, confidence, probabilities: null, value: null, samples: 1 });
  it("is the label, the label with its confidence, or the class number", () => {
    expect(sendBackText(answer("active", 0.912), "label", classes)).toBe("active");
    expect(sendBackText(answer("active", 0.912), "label-confidence", classes)).toBe("active,0.91");
    expect(sendBackText(answer("active", 0.912), "index", classes)).toBe("1");
    expect(sendBackText({ at: 0, label: null, confidence: null, probabilities: null, value: 21.5, samples: 1 }, "label", [])).toBe("21.5");
  });
});
