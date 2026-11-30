import { describe, expect, it } from "vitest";
import { announcedLength, readBody } from "@/lib/net/readBody";

function stream(parts: Uint8Array[], onPull?: (index: number) => void): Response {
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      onPull?.(index);
      if (index < parts.length) controller.enqueue(parts[index++]);
      else controller.close();
    },
  });
  return new Response(body, { headers: { "content-length": String(parts.reduce((n, p) => n + p.byteLength, 0)), "content-type": "application/zip" } });
}
const part = (n: number, fill = 1) => new Uint8Array(n).fill(fill);

describe("reading a response to the end", () => {
  it("returns the bytes, reports how far it got, and knows the announced length", async () => {
    const seen: [number, number | undefined][] = [];
    const response = stream([part(10), part(20), part(5)]);
    expect(announcedLength(response)).toBe(35);
    const blob = await readBody(response, { onProgress: (done, total) => seen.push([done, total]) });
    expect(blob.size).toBe(35);
    expect(blob.type).toBe("application/zip");
    expect(seen).toEqual([[10, 35], [30, 35], [35, 35]]);
  });

  it("stops when cancelled, and lets go of the connection", async () => {
    const controller = new AbortController();
    let pulled = 0;
    const response = stream([part(10), part(10), part(10), part(10)], () => void pulled++);
    await expect(
      readBody(response, { signal: controller.signal, onProgress: (done) => done >= 20 && controller.abort() }),
    ).rejects.toThrow();
    expect(pulled).toBeLessThan(6);
  });

  it("holds a read to the speed cap: a second's worth of bytes takes about a second", async () => {
    let clock = 0;
    const waits: number[] = [];
    const blob = await readBody(stream([part(1000), part(1000), part(1000)]), {
      bytesPerSecond: 1000,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    });
    expect(blob.size).toBe(3000);
    // Three seconds' worth of bytes: the clock ends at about three seconds.
    expect(clock).toBeGreaterThanOrEqual(2900);
    expect(clock).toBeLessThanOrEqual(3100);
    expect(waits.length).toBe(3);
  });

  it("does not wait when there is no cap", async () => {
    const waits: number[] = [];
    await readBody(stream([part(1000), part(1000)]), { sleep: async (ms) => void waits.push(ms) });
    expect(waits).toEqual([]);
  });
});
