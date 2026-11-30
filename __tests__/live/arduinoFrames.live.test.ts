// Opt-in: the Arduino code the recorder writes for a described frame is compiled with a real C++ compiler (with a stand-in for Serial), run, and what it "sends" is decoded again. This checks the
// layout of the struct, the byte order, the header and every checksum against the compiler rather than against our own idea of them. Skipped unless DLWAY_LIVE_CPP is set (needs g++ on the PATH).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FrameDecoder, arduinoSender, parseFields, type ChecksumKind, type FrameSpec } from "../../lib/dataHub/streaming/binary";

const ENABLED = !!process.env.DLWAY_LIVE_CPP;

const FIELDS = "ms:u32, flag:u8, small:i8, a:u16, b:i16*0.001, c:u32, d:i32, _:u16, e:f32, g:f64";
const VALUES = "{4000000000u, 200, -100, 60000, -30000, 3000000000u, -2000000000, 7, 1.5f, -2.25}";

function bytesSent(spec: FrameSpec): Uint8Array {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-frame-"));
  const source = [
    "#include <cstdint>",
    "#include <cstddef>",
    "#include <cstdio>",
    "#include <cstring>",
    "#ifdef _WIN32",
    "#include <fcntl.h>",
    "#include <io.h>",
    "#endif",
    "struct SerialStandIn { void write(const uint8_t *p, size_t n) { fwrite(p, 1, n, stdout); } } Serial;",
    arduinoSender(spec),
    "int main() {",
    "#ifdef _WIN32",
    "  _setmode(_fileno(stdout), _O_BINARY);",
    "#endif",
    `  Reading r = ${VALUES};`,
    "  sendReading(r);",
    "  sendReading(r);",
    "  return 0;",
    "}",
  ].join("\n");
  fs.writeFileSync(path.join(dir, "frame.cpp"), source);
  execFileSync("g++", ["-std=c++17", "-o", "frame.exe", "frame.cpp"], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
  const out = execFileSync(path.join(dir, "frame.exe"), { cwd: dir });
  fs.rmSync(dir, { recursive: true, force: true });
  return new Uint8Array(out);
}

describe.skipIf(!ENABLED)("frames sent by the compiled Arduino code", { timeout: 240_000 }, () => {
  const kinds: ChecksumKind[] = ["none", "sum8", "xor8", "crc8", "crc16-ccitt", "crc16-modbus"];
  for (const kind of kinds) {
    for (const checksumCovers of kind === "none" ? (["fields"] as const) : (["fields", "frame"] as const)) {
      it(`${kind} over the ${checksumCovers} is decoded to the values that were put in`, () => {
        const fields = parseFields(FIELDS);
        if (!Array.isArray(fields)) throw new Error(fields.problem);
        const spec: FrameSpec = { header: [0xaa, 0x55], fields, littleEndian: true, checksum: kind, checksumCovers };
        const decoded = new FrameDecoder(spec).push(bytesSent(spec));
        expect(decoded.bad).toEqual([]);
        expect(decoded.frames).toHaveLength(2);
        const expected = [4000000000, 200, -100, 60000, -30, 3000000000, -2000000000, 1.5, -2.25];
        decoded.frames[1].forEach((value, i) => expect(value).toBeCloseTo(expected[i], 9));
      });
    }
  }
});

describe.skipIf(!ENABLED)("the binary example sketch", { timeout: 120_000 }, () => {
  it("compiles, and its frames are read with the description written at its top", () => {
    const sketch = fs.readFileSync(path.join(__dirname, "..", "..", "public", "examples", "sketches", "arduino_binary_frames.ino"), "utf-8");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-sketch-"));
    const source = [
      "#include <cstdint>",
      "#include <cstddef>",
      "#include <cstdio>",
      "#ifdef _WIN32",
      "#include <fcntl.h>",
      "#include <io.h>",
      "#endif",
      "struct SerialStandIn { void begin(long) {} void write(const uint8_t *p, size_t n) { fwrite(p, 1, n, stdout); } } Serial;",
      "static unsigned long clockMs = 0;",
      "unsigned long millis() { return clockMs; }",
      "int analogRead(int pin) { return 100 + pin; }",
      "const int A0 = 0, A1 = 1;",
      sketch,
      "int main() {",
      "#ifdef _WIN32",
      "  _setmode(_fileno(stdout), _O_BINARY);",
      "#endif",
      "  setup();",
      "  for (clockMs = 0; clockMs < 10; clockMs++) loop();",
      "  return 0;",
      "}",
    ].join("\n");
    fs.writeFileSync(path.join(dir, "sketch.cpp"), source);
    execFileSync("g++", ["-std=c++17", "-o", "sketch.exe", "sketch.cpp"], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
    const sent = new Uint8Array(execFileSync(path.join(dir, "sketch.exe"), { cwd: dir }));
    fs.rmSync(dir, { recursive: true, force: true });
    const fields = parseFields("ms:u32, a0:u16, a1:u16");
    if (!Array.isArray(fields)) throw new Error(fields.problem);
    const decoded = new FrameDecoder({ header: [0xaa, 0x55], fields, littleEndian: true, checksum: "sum8", checksumCovers: "fields" }).push(sent);
    expect(decoded.bad).toEqual([]);
    expect(decoded.frames).toEqual([0, 2, 4, 6, 8].map((ms) => [ms, 100, 101]));
  });
});
