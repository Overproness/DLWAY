// Binary frames: how a frame is described, the checksums (against their published check values), finding frames in a stream cut anywhere, getting back in step after lost or damaged bytes,
// and a recording made from frames: its numbers, its time axis, its labels and what it says about bytes it could not read.
import { describe, it, expect } from "vitest";
import { FrameDecoder, arduinoSender, checksum, frameChannels, frameProblem, frameSize, parseFields, parseHeader, type FrameSpec } from "../../lib/dataHub/streaming/binary";
import { createLineParser } from "../../lib/dataHub/streaming/parsers";
import { Recording } from "../../lib/dataHub/streaming/recording";

const fields = (text: string) => {
  const parsed = parseFields(text);
  if (!Array.isArray(parsed)) throw new Error(parsed.problem);
  return parsed;
};

const spec = (patch: Partial<FrameSpec> = {}): FrameSpec => ({ header: [0xaa, 0x55], fields: fields("ms:u32, ax:i16*0.001, t:i16*0.01-40"), littleEndian: true, checksum: "sum8", checksumCovers: "fields", ...patch });

/** One frame as a board would send it. */
function frame(s: FrameSpec, ms: number, ax: number, t: number): Uint8Array {
  const body = new DataView(new ArrayBuffer(8));
  body.setUint32(0, ms, s.littleEndian);
  body.setInt16(4, ax, s.littleEndian);
  body.setInt16(6, t, s.littleEndian);
  const bytes = new Uint8Array(body.buffer);
  const covered = s.checksumCovers === "frame" ? new Uint8Array([...s.header, ...bytes]) : bytes;
  const sum = s.checksum === "none" ? [] : (() => {
    const c = checksum(s.checksum, covered);
    if (!s.checksum.startsWith("crc16")) return [c];
    return s.littleEndian ? [c & 0xff, c >> 8] : [c >> 8, c & 0xff];
  })();
  return new Uint8Array([...s.header, ...bytes, ...sum]);
}

const join = (...parts: ArrayLike<number>[]) => new Uint8Array(parts.flatMap((p) => Array.from(p)));

describe("describing a frame", () => {
  it("reads header bytes written in the usual ways, and refuses what is not hex", () => {
    for (const text of ["AA 55", "aa55", "0xAA, 0x55", "AA:55"]) expect(parseHeader(text), text).toEqual([0xaa, 0x55]);
    expect(parseHeader("")).toEqual([]);
    expect(parseHeader("$$")).toMatchObject({ problem: expect.stringMatching(/hex/) });
    expect(parseHeader("A")).toHaveProperty("problem");
    expect(parseHeader("00".repeat(9))).toHaveProperty("problem");
  });

  it("reads fields with scales, offsets and skipped bytes", () => {
    expect(fields("ms:u32, ax:i16*0.001, _:u8, temp:i16*0.01-40, p:f32+1e3")).toEqual([
      { name: "ms", type: "u32" },
      { name: "ax", type: "i16", scale: 0.001 },
      { name: "_", type: "u8" },
      { name: "temp", type: "i16", scale: 0.01, offset: -40 },
      { name: "p", type: "f32", offset: 1000 },
    ]);
    expect(parseFields("a:u24")).toMatchObject({ problem: expect.stringMatching(/not a field/) });
    expect(parseFields("a:u8, a:u8")).toMatchObject({ problem: expect.stringMatching(/Two fields/) });
    expect(parseFields("_:u8")).toHaveProperty("problem");
    expect(parseFields("")).toHaveProperty("problem");
  });

  it("works out a frame's size and channels, and wants a header where the bytes are a stream", () => {
    const s = spec();
    expect(frameSize(s)).toBe(2 + 8 + 1);
    expect(frameChannels(s)).toEqual(["ms", "ax", "t"]);
    expect(frameProblem(s, true)).toBeNull();
    expect(frameProblem(spec({ header: [] }), true)).toMatch(/header/);
    expect(frameProblem(spec({ header: [] }), false)).toBeNull();
  });

  it("gives the published check value of each checksum for \"123456789\"", () => {
    const check = new TextEncoder().encode("123456789");
    expect(checksum("crc8", check)).toBe(0xf4);
    expect(checksum("crc16-ccitt", check)).toBe(0x29b1);
    expect(checksum("crc16-modbus", check)).toBe(0x4b37);
    expect(checksum("sum8", check)).toBe(0xdd);
    expect(checksum("xor8", check)).toBe(0x31);
  });
});

describe("decoding a stream", () => {
  const s = spec();
  const stream = join(frame(s, 1000, 250, 6500), frame(s, 1010, -250, 6600), frame(s, 1020, 32767, -100));
  const expected = [[1000, 0.25, 25], [1010, -0.25, 26], [1020, 32.767, -41]];
  const close = (rows: number[][]) => rows.map((r) => r.map((v) => Number(v.toFixed(6))));

  it("finds the same frames however the bytes are cut up", () => {
    for (const size of [1, 2, 3, 7, 11, 12, 100]) {
      const decoder = new FrameDecoder(s);
      const rows: number[][] = [];
      for (let at = 0; at < stream.length; at += size) rows.push(...decoder.push(stream.slice(at, at + size)).frames);
      expect(close(rows), `pieces of ${size}`).toEqual(expected);
    }
  });

  it("reads each kind of number, in either byte order, with each checksum over the fields or the whole frame", () => {
    for (const littleEndian of [true, false]) {
      for (const kind of ["none", "sum8", "xor8", "crc8", "crc16-ccitt", "crc16-modbus"] as const) {
        for (const checksumCovers of ["fields", "frame"] as const) {
          const one = spec({ littleEndian, checksum: kind, checksumCovers });
          const got = new FrameDecoder(one).push(frame(one, 123456, -5, 4000));
          expect(close(got.frames), `${littleEndian} ${kind} ${checksumCovers}`).toEqual([[123456, -0.005, 0]]);
          expect(got.bad).toEqual([]);
        }
      }
    }
    const every: FrameSpec = { header: [0x24], fields: fields("a:u8, b:i8, c:u16, d:i16, e:u32, f:i32, g:f32, h:f64"), littleEndian: false, checksum: "none", checksumCovers: "fields" };
    const view = new DataView(new ArrayBuffer(1 + 1 + 1 + 2 + 2 + 4 + 4 + 4 + 8));
    view.setUint8(0, 0x24);
    view.setUint8(1, 200);
    view.setInt8(2, -100);
    view.setUint16(3, 60000);
    view.setInt16(5, -30000);
    view.setUint32(7, 4000000000);
    view.setInt32(11, -2000000000);
    view.setFloat32(15, 1.5);
    view.setFloat64(19, -2.25);
    expect(new FrameDecoder(every).push(new Uint8Array(view.buffer)).frames).toEqual([[200, -100, 60000, -30000, 4000000000, -2000000000, 1.5, -2.25]]);
  });

  it("says nothing about the tail of a frame cut off where listening began", () => {
    const got = new FrameDecoder(s).push(join(stream.slice(5)));
    expect(got.frames).toHaveLength(2);
    expect(got.bad).toEqual([]);
  });

  it("gets back in step after lost bytes and a damaged frame, and says what it skipped", () => {
    const decoder = new FrameDecoder(s);
    const first = frame(s, 1, 1, 1);
    const damaged = frame(s, 2, 2, 2);
    damaged[5] ^= 0xff; // the checksum no longer matches
    const short = frame(s, 3, 3, 3).slice(0, 6); // bytes lost on the way
    const got = decoder.push(join(first, damaged, short, frame(s, 4, 4, 4), [9, 9, 9], frame(s, 5, 5, 5)));
    expect(got.frames.map((r) => r[0])).toEqual([1, 4, 5]);
    expect(got.bad).toHaveLength(2);
    expect(got.bad[0].reason).toMatch(/checksum.*17 bytes skipped/);
    expect(got.bad[1].reason).toMatch(/3 bytes skipped/);
    expect(got.bad[1].hex).toBe("09 09 09");
  });

  it("reports a long run of rubbish without waiting for a good frame", () => {
    const got = new FrameDecoder(s).push(new Uint8Array(200).fill(1));
    expect(got.frames).toEqual([]);
    expect(got.bad).toHaveLength(1);
  });

  it("without a header reads whole messages, and drops the rest of a message that does not divide", () => {
    const bare = spec({ header: [], checksum: "none" });
    const decoder = new FrameDecoder(bare);
    expect(decoder.push(join(frame(bare, 1, 1, 1), frame(bare, 2, 2, 2)), true).frames.map((r) => r[0])).toEqual([1, 2]);
    const odd = decoder.push(join(frame(bare, 3, 3, 3), [1, 2, 3]), true);
    expect(odd.frames.map((r) => r[0])).toEqual([3]);
    expect(odd.bad[0].reason).toMatch(/whole number of frames/);
    // Nothing carried over.
    expect(decoder.push(frame(bare, 4, 4, 4), true).frames.map((r) => r[0])).toEqual([4]);
  });

  it("gives a missing value for a float that is not a number", () => {
    const f: FrameSpec = { header: [1], fields: fields("v:f32"), littleEndian: true, checksum: "none", checksumCovers: "fields" };
    expect(new FrameDecoder(f).push(new Uint8Array([1, 0, 0, 0xc0, 0x7f])).frames[0][0]).toBeNaN();
  });

  it("is not a line format", () => {
    expect(createLineParser({ format: "binary", frame: s })("1,2")).toMatchObject({ ok: false });
  });
});

describe("a recording of binary frames", () => {
  const s = spec();

  it("takes its numbers from the frames and its time from the board's clock, with labels", () => {
    const recording = new Recording({ session: "run", format: { format: "binary", frame: s }, time: "auto" });
    recording.setLabel("idle");
    recording.push(frame(s, 5000, 100, 6500), 1_000_000);
    recording.setLabel("wave");
    recording.push(join(frame(s, 5010, 200, 6500), frame(s, 5020, 300, 6500)), 1_000_020);
    const snap = recording.snapshot();
    expect(recording.stats()).toMatchObject({ phase: "recording", rows: 3, parseErrors: 0, channels: ["ms", "ax", "t"] });
    expect(Array.from(snap.t, (v) => Number(v.toFixed(3)))).toEqual([0, 0.01, 0.02]);
    expect(Array.from(snap.channels[1].data, (v) => Number(v.toFixed(3)))).toEqual([0.1, 0.2, 0.3]);
    expect(Array.from(snap.labelIdx, (i) => snap.labels[i])).toEqual(["idle", "wave", "wave"]);
    expect(recording.timeSource).toMatchObject({ source: "device", deviceColumn: "ms" });
    expect(recording.meta().format).toMatchObject({ format: "binary" });
  });

  it("counts damaged bytes, shows them, and says when nothing matches at all", () => {
    const recording = new Recording({ session: "run", format: { format: "binary", frame: s }, time: { source: "computer" } });
    recording.push(join(frame(s, 1, 1, 1), [7, 7], frame(s, 2, 2, 2)), 1000);
    expect(recording.parseErrors).toBe(1);
    expect(recording.badLines[0]).toMatchObject({ line: "07 07" });
    expect(recording.sampleLines[0]).toMatch(/^([0-9A-F]{2} )+[0-9A-F]{2}$/);

    const wrong = new Recording({ session: "run", format: { format: "binary", frame: spec({ header: [0x01, 0x02] }) }, time: "auto" });
    wrong.push(new Uint8Array(4000).fill(0x33), 1000);
    expect(wrong.rowCount).toBe(0);
    expect(wrong.failure).toMatch(/No frame has matched/);
  });

  it("is put back from its safekeeping chunks", () => {
    const recording = new Recording({ session: "run", format: { format: "binary", frame: s }, time: "auto" });
    recording.push(join(frame(s, 0, 1, 1), frame(s, 10, 2, 2)), 1000);
    const restored = Recording.restore(recording.meta(), [recording.takeChunk()!]);
    expect(restored.rowCount).toBe(2);
    expect(restored.snapshot().channels.map((c) => c.name)).toEqual(["ms", "ax", "t"]);
  });
});

describe("the Arduino code for a frame", () => {
  it("declares the fields in order, packed, and sends header, fields and checksum", () => {
    const code = arduinoSender(spec({ checksum: "crc16-modbus", fields: fields("ms:u32, _:u8, ax:i16*0.001") }));
    expect(code).toContain("struct __attribute__((packed)) Reading {");
    expect(code.indexOf("uint32_t ms;")).toBeLessThan(code.indexOf("uint8_t unused1;"));
    expect(code).toContain("int16_t ax; // value = raw * 0.001 + 0");
    expect(code).toContain("const uint8_t header[] = {0xAA, 0x55};");
    expect(code).toContain("0xA001");
    expect(code).toContain("Serial.write((const uint8_t *)&c, sizeof(c));");
    expect(arduinoSender(spec({ checksum: "none" }))).not.toContain("checksum(");
  });
});
