import { describe, it, expect, vi, afterEach } from "vitest";
import {
  advanceThroughput,
  createByteReporter,
  throughputFields,
  THROUGHPUT_WARMUP_MS,
  type ThroughputState,
} from "../../lib/jobs/throughput";

const MB = 1024 * 1024;

function feed(samples: [number, number][]): ThroughputState {
  let state: ThroughputState | undefined;
  for (const [at, bytes] of samples) state = advanceThroughput(state, bytes, at);
  return state!;
}

describe("advanceThroughput", () => {
  it("converges on a steady rate", () => {
    const samples: [number, number][] = [];
    for (let i = 0; i <= 30; i++) samples.push([i * 100, i * MB]);
    const state = feed(samples);
    expect(state.rate / MB).toBeCloseTo(10, 5);
  });

  it("decays towards zero when the transfer stalls", () => {
    const samples: [number, number][] = [];
    for (let i = 0; i <= 10; i++) samples.push([i * 100, i * MB]);
    for (let i = 11; i <= 20; i++) samples.push([i * 100, 10 * MB]);
    const state = feed(samples);
    expect(state.rate).toBeLessThan(0.5 * MB);
  });

  it("keeps the start time but resets the byte baseline when the counter goes backwards", () => {
    const state = feed([
      [0, 0],
      [100, MB],
      [200, 10],
    ]);
    expect(state.startedAt).toBe(0);
    expect(state.lastBytes).toBe(10);
  });
});

describe("throughputFields", () => {
  it("withholds a rate during warm-up", () => {
    const state = feed([
      [0, 0],
      [500, 5 * MB],
    ]);
    expect(throughputFields(state, 100 * MB, 500)).toEqual({ bytesPerSec: undefined, etaSec: undefined });
  });

  it("reports rate and time left after warm-up", () => {
    const state = feed([
      [0, 0],
      [THROUGHPUT_WARMUP_MS, 15 * MB],
    ]);
    const fields = throughputFields(state, 25 * MB, THROUGHPUT_WARMUP_MS);
    expect(fields.bytesPerSec! / MB).toBeCloseTo(10, 5);
    expect(fields.etaSec).toBeCloseTo(1, 5);
  });

  it("leaves time left undefined without a total", () => {
    const state = feed([
      [0, 0],
      [THROUGHPUT_WARMUP_MS, 15 * MB],
    ]);
    expect(throughputFields(state, undefined, THROUGHPUT_WARMUP_MS).etaSec).toBeUndefined();
  });
});

describe("createByteReporter", () => {
  afterEach(() => vi.useRealTimers());

  it("throttles intermediate updates but always reports the final byte", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const report = vi.fn();
    const onBytes = createByteReporter(report, { total: 100, stage: "Storing…" });
    onBytes(10); // emits (first)
    onBytes(20); // throttled
    onBytes(100); // final — emits despite the interval
    expect(report).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenLastCalledWith({ bytesDone: 100, bytesTotal: 100, pct: 100, stage: "Storing…" });
  });

  it("offsets a file's bytes into a job-wide counter", () => {
    const report = vi.fn();
    const onBytes = createByteReporter(report, { total: 50, offset: 150, grandTotal: 200 });
    onBytes(50);
    expect(report).toHaveBeenCalledWith({ bytesDone: 200, bytesTotal: 200, pct: 100 });
  });
});
