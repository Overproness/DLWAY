import { describe, expect, it } from "vitest";
import { classifyAgent, decodeResultCode, describeDevice, encodeResultCode, RESULT_CODE_VERSION, type DeviceResult } from "@/lib/deploy/share/code";

const phone: DeviceResult = { device: "ios", browser: "safari", backend: "webgl", firstMs: 180.4, medianMs: 7.3, runs: 10, cores: 6, memoryGb: 4 };

describe("the speed result code", () => {
  it("round-trips a result (times to a tenth of a millisecond)", () => {
    const code = encodeResultCode(phone);
    expect(code).toMatch(/^DL1~ios~safari~webgl~1804~73~10~6~4~[A-Z]{2}$/);
    expect(decodeResultCode(code)).toEqual({ ok: true, result: phone });
  });

  it("round-trips every device, browser and back end the page can report", () => {
    for (const device of ["android", "ios", "desktop", "other"] as const) {
      for (const browser of ["chrome", "safari", "firefox", "edge", "other"] as const) {
        for (const backend of ["webgl", "webgpu", "wasm", "cpu", "onnx-wasm", "onnx-webgpu", "classical"]) {
          const result = { ...phone, device, browser, backend };
          expect(decodeResultCode(encodeResultCode(result))).toEqual({ ok: true, result });
        }
      }
    }
  });

  it("clamps what a page could report to what the code can hold", () => {
    const code = encodeResultCode({ ...phone, firstMs: 1e9, medianMs: -5, runs: 5000, cores: 70000, memoryGb: 8 });
    const decoded = decodeResultCode(code);
    expect(decoded.ok && decoded.result).toMatchObject({ firstMs: 99999.9, medianMs: 0, runs: 999, cores: 999, memoryGb: 8 });
  });

  it("is read through the spaces and line breaks a message adds, and in any letter case for its prefix", () => {
    const code = encodeResultCode(phone);
    expect(decodeResultCode(`  ${code.slice(0, 12)}\n${code.slice(12)}  `)).toEqual({ ok: true, result: phone });
    expect(decodeResultCode(code.replace("DL1", "dl1")).ok).toBe(false); // the check covers the text as written: a changed character is refused
  });

  it("refuses a code with a changed character, a missing part, an extra part, or the wrong version", () => {
    const code = encodeResultCode(phone);
    const bad = (text: string, reason: RegExp) => {
      const r = decodeResultCode(text);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.reason).toMatch(reason);
    };
    bad(code.replace("~73~", "~74~"), /check letters/);
    bad(code.replace("safari", "safarj"), /check letters/);
    bad(code.split("~").slice(0, 9).join("~"), /cut short/);
    bad(`${code}~x`, /cut short or has extra/);
    bad(code.replace("DL1", "DL2"), /version 2/);
    bad("hello", /not a speed code/);
    bad("", /not a speed code/);
  });

  it("refuses values that pass the check but mean nothing", () => {
    const forge = (parts: (string | number)[]): string => {
      // A well-formed code with a correct check, built by the encoder's own rules, but with a field it would never write.
      const body = parts.join("~");
      let h = 0x811c9dc5;
      for (let i = 0; i < body.length; i++) h = Math.imul(h ^ body.charCodeAt(i), 0x01000193) >>> 0;
      return `${body}~${String.fromCharCode(65 + (h % 26), 65 + (Math.floor(h / 26) % 26))}`;
    };
    expect(decodeResultCode(forge(["DL1", "fridge", "safari", "webgl", 10, 10, 10, 4, 4]))).toMatchObject({ ok: false, reason: expect.stringMatching(/Unknown device/) });
    expect(decodeResultCode(forge(["DL1", "ios", "netscape", "webgl", 10, 10, 10, 4, 4]))).toMatchObject({ ok: false, reason: expect.stringMatching(/Unknown browser/) });
    expect(decodeResultCode(forge(["DL1", "ios", "safari", "WebGL!", 10, 10, 10, 4, 4]))).toMatchObject({ ok: false, reason: expect.stringMatching(/back end/) });
    expect(decodeResultCode(forge(["DL1", "ios", "safari", "webgl", "abc", 10, 10, 4, 4]))).toMatchObject({ ok: false, reason: expect.stringMatching(/out of range/) });
    expect(decodeResultCode(forge(["DL1", "ios", "safari", "webgl", 10, 10, 0, 4, 4]))).toMatchObject({ ok: false, reason: expect.stringMatching(/no predictions/) });
  });

  it("names a device the way the table shows it", () => {
    expect(describeDevice({ device: "ios", browser: "safari" })).toBe("iPhone or iPad, Safari");
    expect(describeDevice({ device: "android", browser: "chrome" })).toBe("Android, Chrome");
    expect(RESULT_CODE_VERSION).toBe(1);
  });
});

describe("classifying a user agent into the two coarse classes", () => {
  const cases: [string, number, string, string][] = [
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1", 5, "ios", "safari"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0.6312.52 Mobile/15E148 Safari/604.1", 5, "ios", "chrome"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/124.0 Mobile/15E148 Safari/605.1.15", 5, "ios", "firefox"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15", 5, "ios", "safari"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15", 0, "desktop", "safari"],
    ["Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36", 5, "android", "chrome"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0", 0, "desktop", "edge"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0", 0, "desktop", "firefox"],
    ["SomeBot/1.0", 0, "other", "other"],
  ];
  for (const [agent, touch, device, browser] of cases) {
    it(`${device} ${browser}: ${agent.slice(0, 60)}…`, () => {
      expect(classifyAgent(agent, touch)).toEqual({ device, browser });
    });
  }
});

describe("a back end name the browser spells oddly", () => {
  it("is written in the code's own spelling, so the code can always be read back", () => {
    for (const [given, written] of [["WebGL", "webgl"], ["ONNX Runtime (WASM)", "onnx-runtime-wasm"], ["3d", "d"], ["", "unknown"], ["x".repeat(40), "x".repeat(24)]] as const) {
      const code = encodeResultCode({ ...phone, backend: given });
      const decoded = decodeResultCode(code);
      expect(decoded.ok && decoded.result.backend).toBe(written);
    }
  });
});
