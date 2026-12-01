// The QR encoder (lib/deploy/share/qr.ts) held to an independent one: matrices made by Python's `qrcode` package (scripts/make-qr-fixtures.py) for every version from 1 to 10 and every mask,
// plus a reader written here from the standard (format bits, unmasking, error-correction check, bytes) that does not share the encoder's code path.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { QR_MAX_BYTES, encodeQr, qrSvg } from "@/lib/deploy/share/qr";

interface Case {
  text: string;
  version: number;
  mask: number;
  forcedMask: number | null;
  rows: string[];
}
const vectors = JSON.parse(readFileSync(join(__dirname, "../fixtures/qr/vectors.json"), "utf8")) as { versions: number[]; cases: Case[] };
const rowsOf = (modules: boolean[][]) => modules.map((row) => row.map((v) => (v ? "1" : "0")).join(""));

describe("the encoder against the qrcode package", () => {
  it("covers every version from 1 to 10, and every mask", () => {
    expect(vectors.versions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(new Set(vectors.cases.filter((c) => c.forcedMask !== null).map((c) => c.forcedMask)).size).toBe(8);
  });

  // With the mask the package used, every module has to be the same: the codewords, their interleaving, the function patterns, the format and version information.
  for (const [i, c] of vectors.cases.entries()) {
    it(`case ${i + 1}: version ${c.version}, mask ${c.mask}, ${new TextEncoder().encode(c.text).length} bytes — the same matrix`, () => {
      const code = encodeQr(c.text, { mask: c.mask });
      expect(code.version).toBe(c.version);
      expect(code.size).toBe(17 + 4 * c.version);
      expect(rowsOf(code.modules)).toEqual(c.rows);
    });
  }
});

// ── which mask: the standard's four penalty rules, written out a second time here, differently ──
function penaltyScore(rows: string[]): number {
  const n = rows.length;
  const dark = (r: number, c: number) => rows[r][c] === "1";
  let score = 0;
  // rule 1: five or more of one colour in a row or column
  const lines = [...rows, ...Array.from({ length: n }, (_, c) => rows.map((row) => row[c]).join(""))];
  for (const line of lines) for (const m of line.matchAll(/0{5,}|1{5,}/g)) score += m[0].length - 2;
  // rule 2: 2 x 2 blocks of one colour
  for (let r = 0; r + 1 < n; r++) for (let c = 0; c + 1 < n; c++) if (dark(r, c) === dark(r, c + 1) && dark(r, c) === dark(r + 1, c) && dark(r, c) === dark(r + 1, c + 1)) score += 3;
  // rule 3: 1:1:3:1:1 with four light modules on one side (found at every position, overlaps counted)
  for (const line of lines) for (const pattern of ["10111010000", "00001011101"]) for (let i = 0; i + 11 <= n; i++) if (line.startsWith(pattern, i)) score += 40;
  // rule 4: how far the share of dark modules is from half, in steps of 5 points
  const count = rows.join("").split("1").length - 1;
  score += Math.floor(Math.abs((count * 100) / (n * n) - 50) / 5) * 10;
  return score;
}

describe("the mask it picks is the one with the lowest penalty by the standard's rules", () => {
  for (const text of ["https://a.io", "https://huggingface.co/spaces/someone/iris-classifier", "Café ☕ — naïve résumé", "https://example.com/" + "x".repeat(100), "https://" + "q".repeat(150)]) {
    it(`for ${JSON.stringify(text.length > 30 ? text.slice(0, 27) + "…" : text)}`, () => {
      const chosen = encodeQr(text);
      const scores = Array.from({ length: 8 }, (_, mask) => penaltyScore(rowsOf(encodeQr(text, { mask }).modules)));
      expect(scores[chosen.mask]).toBe(Math.min(...scores));
      expect(chosen.mask).toBe(scores.indexOf(Math.min(...scores)));
    });
  }
});

// ── a reader, from the standard ──
const GF_EXP: number[] = [];
const GF_LOG: number[] = new Array(256).fill(0);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();
const gmul = (a: number, b: number) => (a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0);

/** The syndromes of a Reed-Solomon codeword are all zero when it has no error. */
function clean(block: number[], ec: number): boolean {
  for (let i = 0; i < ec; i++) {
    let value = 0;
    for (const byte of block) value = gmul(value, GF_EXP[i]) ^ byte;
    if (value !== 0) return false;
  }
  return true;
}

const EC_BLOCKS: Record<number, { ec: number; sizes: number[] }> = {
  1: { ec: 10, sizes: [16] }, 2: { ec: 16, sizes: [28] }, 3: { ec: 26, sizes: [44] }, 4: { ec: 18, sizes: [32, 32] }, 5: { ec: 24, sizes: [43, 43] },
  6: { ec: 16, sizes: [27, 27, 27, 27] }, 7: { ec: 18, sizes: [31, 31, 31, 31] }, 8: { ec: 22, sizes: [38, 38, 39, 39] },
  9: { ec: 22, sizes: [36, 36, 36, 37, 37] }, 10: { ec: 26, sizes: [43, 43, 43, 43, 44] },
};
const ALIGN: Record<number, number[]> = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };

/** Reads a matrix back to its text. Returns what it found on the way as well, so a failure says which part is wrong. */
function read(modules: boolean[][]) {
  const size = modules.length;
  const version = (size - 17) / 4;
  const at = (r: number, c: number) => (modules[r][c] ? 1 : 0);
  // format information, from the copy around the top-left finder (bits 14..0 as the standard orders them)
  const copyA = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  let format = 0;
  for (const [r, c] of copyA) format = (format << 1) | at(r, c);
  format ^= 0x5412;
  const level = format >>> 13;
  const mask = (format >>> 10) & 7;
  // the second copy must agree
  const copyB = [...Array(7).keys()].map((i) => [size - 1 - i, 8]).concat([...Array(8).keys()].map((i) => [8, size - 8 + i]));
  let formatB = 0;
  for (const [r, c] of copyB) formatB = (formatB << 1) | at(r, c);
  formatB ^= 0x5412;
  // which cells hold function patterns
  const fn = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (r0: number, c0: number, h: number, w: number) => {
    for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) if (r >= 0 && c >= 0 && r < size && c < size) fn[r][c] = true;
  };
  mark(0, 0, 9, 9);
  mark(0, size - 8, 9, 8);
  mark(size - 8, 0, 8, 9);
  for (let i = 0; i < size; i++) {
    fn[6][i] = true;
    fn[i][6] = true;
  }
  for (const r of ALIGN[version]) for (const c of ALIGN[version]) if (!((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6))) mark(r - 2, c - 2, 5, 5);
  if (version >= 7) {
    mark(0, size - 11, 6, 3);
    mark(size - 11, 0, 3, 6);
  }
  const masks = [(r: number, c: number) => (r + c) % 2 === 0, (r: number) => r % 2 === 0, (_r: number, c: number) => c % 3 === 0, (r: number, c: number) => (r + c) % 3 === 0,
    (r: number, c: number) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r: number, c: number) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r: number, c: number) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r: number, c: number) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0];
  const bits: number[] = [];
  let up = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [col, col - 1]) if (!fn[r][c]) bits.push(at(r, c) ^ (masks[mask](r, c) ? 1 : 0));
    }
    up = !up;
  }
  const words: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  const { ec, sizes } = EC_BLOCKS[version];
  const dataTotal = sizes.reduce((a, b) => a + b, 0);
  const blocks = sizes.map(() => ({ data: [] as number[], ec: [] as number[] }));
  let k = 0;
  const longest = Math.max(...sizes);
  for (let i = 0; i < longest; i++) sizes.forEach((size2, b) => { if (i < size2) blocks[b].data.push(words[k++]); });
  for (let i = 0; i < ec; i++) blocks.forEach((b) => b.ec.push(words[k++]));
  const allClean = blocks.every((b) => clean([...b.data, ...b.ec], ec));
  const data = blocks.flatMap((b) => b.data);
  // the stream: mode 0100, a length of 8 or 16 bits, then that many bytes
  const stream = data.flatMap((w) => [...w.toString(2).padStart(8, "0")].map(Number));
  const take = (n: number, from: number) => parseInt(stream.slice(from, from + n).join(""), 2);
  const mode = take(4, 0);
  const lengthBits = version < 10 ? 8 : 16;
  const length = take(lengthBits, 4);
  const bytes = Uint8Array.from({ length }, (_, i) => take(8, 4 + lengthBits + i * 8));
  return { level, mask, formatAgrees: format === formatB, mode, text: new TextDecoder().decode(bytes), allClean, dataTotal, wordCount: words.length };
}

describe("a code read back on its own terms", () => {
  const sample = ["https://a.io", "https://huggingface.co/spaces/someone/iris-classifier", "Café ☕ — naïve résumé", "x".repeat(60), "y".repeat(110), "z".repeat(213), "https://" + "q".repeat(150)];
  for (const text of sample) {
    it(`reads back ${JSON.stringify(text.length > 30 ? text.slice(0, 27) + "…" : text)} (${new TextEncoder().encode(text).length} bytes): level M, byte mode, both format copies agree, every block's error correction is clean`, () => {
      const code = encodeQr(text);
      const result = read(code.modules);
      expect(result.level).toBe(0); // M
      expect(result.mode).toBe(0b0100);
      expect(result.formatAgrees).toBe(true);
      expect(result.mask).toBe(code.mask);
      expect(result.allClean).toBe(true);
      expect(result.text).toBe(text);
    });
  }

  it("is right about its own capacity: the longest text fits, one byte more is refused with a sentence", () => {
    expect(QR_MAX_BYTES).toBe(213);
    expect(encodeQr("a".repeat(QR_MAX_BYTES)).version).toBe(10);
    expect(() => encodeQr("a".repeat(QR_MAX_BYTES + 1))).toThrow(/214 bytes long; a QR code made here holds up to 213/);
  });

  it("picks the smallest version that holds the text", () => {
    expect(encodeQr("a".repeat(14)).version).toBe(1);
    expect(encodeQr("a".repeat(15)).version).toBe(2);
  });

  it("makes the same code for the same text, and different codes for different text", () => {
    expect(encodeQr("https://a.io").modules).toEqual(encodeQr("https://a.io").modules);
    expect(encodeQr("https://a.io").modules).not.toEqual(encodeQr("https://b.io").modules);
  });
});

describe("the drawing", () => {
  it("is an SVG with the quiet zone of four modules, black on white, with one dark path", () => {
    const code = encodeQr("https://a.io");
    const svg = qrSvg(code, { label: "Link to <my page>" });
    expect(svg).toContain(`viewBox="0 0 ${code.size + 8} ${code.size + 8}"`);
    expect(svg).toContain('fill="#fff"');
    expect(svg).toContain('fill="#000"');
    expect(svg).toContain('aria-label="Link to my page"');
    expect(svg).not.toContain("<script");
    // the path draws exactly the dark modules
    const dark = code.modules.flat().filter(Boolean).length;
    const path = /<path d="([^"]*)"/.exec(svg)![1];
    const area = [...path.matchAll(/h(\d+)v1/g)].reduce((sum, m) => sum + Number(m[1]), 0);
    expect(area).toBe(dark);
  });
});
