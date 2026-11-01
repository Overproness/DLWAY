import { describe, expect, it } from "vitest";
import { MAX_TEXT_FILE_BYTES, SNIFF_BYTES, classifyByName, looksLikeText, readFileForEditor, skippedLabel, skippedNotice } from "@/lib/studio/folderScan";

const file = (name: string, bytes: Uint8Array | string, size?: number) => {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  let read = 0; // bytes asked for through text()/arrayBuffer(), to prove a skipped file is never read whole
  return {
    name,
    size: size ?? data.length,
    get bytesRead() {
      return read;
    },
    slice: (start: number, end: number) => ({
      arrayBuffer: async () => {
        const part = data.slice(start, end);
        read += part.length;
        return part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) as ArrayBuffer;
      },
    }),
    text: async () => {
      read += data.length;
      return new TextDecoder().decode(data);
    },
  };
};

describe("classifyByName", () => {
  it("knows the weights, tables and images a project folder holds", () => {
    for (const name of ["data.parquet", "w.safetensors", "m.onnx", "a/b/c.PNG", "x.pt", "bundle.zip", "model.keras"]) expect(classifyByName(name)).toBe("binary");
  });
  it("knows text", () => {
    for (const name of ["train.py", "notes.md", "config.json", "data.csv", "a/b/run.jsonl", "model.ipynb"]) expect(classifyByName(name)).toBe("text");
  });
  it("leaves the rest to a look inside", () => {
    for (const name of ["LICENSE", "Makefile", "weights.dat", "x.unknownext"]) expect(classifyByName(name)).toBe("unknown");
  });
  it("reads a dotfile name as its extension", () => {
    expect(classifyByName(".gitignore")).toBe("text");
  });
});

describe("looksLikeText", () => {
  it("accepts ASCII and UTF-8", () => {
    expect(looksLikeText(new TextEncoder().encode("hello, wörld — ✓"))).toBe(true);
    expect(looksLikeText(new Uint8Array())).toBe(true);
  });
  it("refuses a NUL byte", () => {
    expect(looksLikeText(Uint8Array.from([104, 105, 0, 106]))).toBe(false);
  });
  it("refuses invalid UTF-8", () => {
    expect(looksLikeText(Uint8Array.from([0xff, 0xfe, 0xfd, 0x80]))).toBe(false);
  });
  it("does not count a character cut off at the end of the window against a file", () => {
    const bytes = new TextEncoder().encode("ab✓"); // ✓ is three bytes
    expect(looksLikeText(bytes.slice(0, bytes.length - 1))).toBe(true);
    expect(looksLikeText(bytes.slice(0, bytes.length - 2))).toBe(true);
  });
});

describe("readFileForEditor", () => {
  it("reads a small text file", async () => {
    const result = await readFileForEditor(file("a.py", "print(1)\n"));
    expect(result).toEqual({ kind: "text", text: "print(1)\n" });
  });

  it("never opens a file whose name says binary", async () => {
    const f = file("weights.safetensors", Uint8Array.from([1, 2, 3]), 54 * 1024 * 1024);
    const result = await readFileForEditor(f);
    expect(result).toEqual({ kind: "skipped", skipped: { reason: "binary", size: 54 * 1024 * 1024 } });
    expect(f.bytesRead).toBe(0);
  });

  it("leaves a text file over the limit out, and says it is large, not binary", async () => {
    const f = file("big.csv", "a,b\n1,2\n", MAX_TEXT_FILE_BYTES + 1);
    const result = await readFileForEditor(f);
    expect(result).toEqual({ kind: "skipped", skipped: { reason: "too-large", size: MAX_TEXT_FILE_BYTES + 1 } });
    expect(f.bytesRead).toBe(0);
  });

  it("looks inside an unfamiliar name and reads text", async () => {
    const result = await readFileForEditor(file("LICENSE", "MIT License\n"));
    expect(result).toEqual({ kind: "text", text: "MIT License\n" });
  });

  it("looks inside an unfamiliar name and leaves binary out, having read only the sniff window", async () => {
    const data = new Uint8Array(100_000).fill(7);
    data[10] = 0;
    const f = file("blob.dat", data);
    const result = await readFileForEditor(f);
    expect(result.kind).toBe("skipped");
    expect(f.bytesRead).toBe(SNIFF_BYTES);
  });

  it("calls a large unfamiliar text file large, and a large unfamiliar binary file binary", async () => {
    expect(await readFileForEditor(file("big.dat", "x".repeat(100), MAX_TEXT_FILE_BYTES + 5))).toEqual({
      kind: "skipped",
      skipped: { reason: "too-large", size: MAX_TEXT_FILE_BYTES + 5 },
    });
    expect(await readFileForEditor(file("big.dat", Uint8Array.from([0, 1, 2]), MAX_TEXT_FILE_BYTES + 5))).toEqual({
      kind: "skipped",
      skipped: { reason: "binary", size: MAX_TEXT_FILE_BYTES + 5 },
    });
  });
});

describe("labels", () => {
  it("labels the tree entry", () => {
    expect(skippedLabel({ reason: "binary", size: 54 * 1024 * 1024 })).toBe("binary · 54 MB");
    expect(skippedLabel({ reason: "too-large", size: 4.2 * 1024 * 1024 })).toBe("large · 4.2 MB");
    expect(skippedLabel({ reason: "binary", size: 900 })).toBe("binary · 900 B");
  });
  it("writes the notice the read-only editor shows", () => {
    const notice = skippedNotice("dlway/runs/r1/weights.safetensors", { reason: "binary", size: 2048 });
    expect(notice).toContain("weights.safetensors is a binary file (2.0 KB)");
    expect(notice).toContain("Save never touches it");
  });
});
