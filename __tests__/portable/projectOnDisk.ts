// Helpers for the tests that write a portable project to a temporary folder and run the Python runner on it.

import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import type { SharedDataset } from "@/components/studio/builder/types";
import type { ExportedFile } from "@/lib/portable/data/exportVersion";

export const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;

/** Whether this interpreter can import everything the runner needs. */
export function pythonCanRun(): boolean {
  if (!python) return false;
  try {
    execFileSync(python, ["-c", "import torch, numpy, pyarrow, safetensors, jsonschema, PIL"], { stdio: "ignore", timeout: 120000 });
    return true;
  } catch {
    return false;
  }
}

export function writeProject(dir: string, files: ExportedFile[]): void {
  for (const file of files) {
    const target = join(dir, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.bytes);
  }
}

export interface Ran {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs the interpreter and resolves with its exit code, whatever it was. */
export function runPython(args: string[], cwd: string, timeout = 280000): Promise<Ran> {
  return new Promise((done) => {
    execFile(python!, args, { cwd, timeout, maxBuffer: 1 << 26, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : 1) : 0;
      done({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

const buffer = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

export async function readParquet(path: string): Promise<Record<string, unknown>[]> {
  const bytes = readFileSync(path);
  return (await parquetReadObjects({ file: buffer(new Uint8Array(bytes)), compressors })) as Record<string, unknown>[];
}

const FIXTURES = resolve(process.cwd(), "__tests__/fixtures/portable/v1");

/** The rows of a fixture's data.parquet as the Builder would hold them (the fixture's own `__split` column is left out: the exporter makes its own). */
export async function fixtureDataset(slug: "iris-mlp" | "digits-cnn", dataFolder: "iris" | "digits"): Promise<SharedDataset> {
  const rows = await readParquet(join(FIXTURES, slug, "dlway/datasets", dataFolder, "v1/data.parquet"));
  const headers = Object.keys(rows[0]).filter((name) => name !== "__split");
  const records = rows.map((row) => Object.fromEntries(headers.map((h) => [h, row[h] as string | number])));
  return { name: dataFolder, headers, rows: records.map((r) => headers.map((h) => r[h])), records };
}

// ─── A PNG encoder, enough for 8-bit grayscale test images ──────────────────────────────────────

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** An 8-bit grayscale PNG of `width` x `height` pixels (row-major, one byte each). */
export function pngGray(width: number, height: number, pixels: ArrayLike<number>): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8; // bit depth
  header[9] = 0; // grayscale
  const raw = new Uint8Array(height * (width + 1));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw[y * (width + 1) + 1 + x] = pixels[y * width + x];
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// ─── A project folder on disk, read the way the Web Studio reads the folder it was given ─────────

import { existsSync, readdirSync, statSync } from "node:fs";
import type { ProjectFiles } from "@/lib/portable/read";

export function diskFiles(root: string): ProjectFiles {
  return {
    folders: async (dir) => {
      const path = join(root, dir);
      return existsSync(path) ? readdirSync(path, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : [];
    },
    bytes: async (path) => {
      const full = join(root, path);
      return existsSync(full) && statSync(full).isFile() ? new Uint8Array(readFileSync(full)) : null;
    },
    modifiedAt: async (path) => {
      const full = join(root, path);
      return existsSync(full) ? statSync(full).mtimeMs : null;
    },
  };
}
