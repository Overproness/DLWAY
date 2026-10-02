// Reading one file out of a downloaded zip: names from the directory, the file itself through a stream that stops at a limit, and
// the archive Kaggle really sends (its headers declare 4 GB for every file until the data has been read).

import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { strToU8, zipSync } from "fflate";
import { extractZipFile, listZipEntries } from "../../../lib/pipelines/data/zipFile";
import { chooseTableFile } from "../../../lib/pipelines/data/kaggleRef";

const kaggleIris = () => new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "kaggle-iris.zip")));

describe("an archive as Kaggle really sends it", () => {
  it("lists its files and picks the one table, ignoring the sqlite database", () => {
    const names = listZipEntries(kaggleIris());
    expect(names).toEqual(["Iris.csv", "database.sqlite"]);
    expect(chooseTableFile(names, undefined)).toEqual({ ok: true, name: "Iris.csv" });
  });

  it("reads the file whose declared size is the 4 GB placeholder, and the text is the real table", () => {
    const read = extractZipFile(kaggleIris(), "Iris.csv", 100 * 1024 * 1024);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const text = new TextDecoder().decode(read.bytes);
    expect(read.bytes.length).toBe(5107);
    expect(text.split("\n")[0]).toContain("SepalLengthCm");
    expect(text.trim().split("\n")).toHaveLength(151); // header + 150 flowers
  });
});

describe("extractZipFile", () => {
  const archive = zipSync({ "a.csv": strToU8("x,y\n1,2\n"), "dir/b.csv": strToU8("p\n7\n"), "stored.txt": [strToU8("plain"), { level: 0 }] });

  it("reads a file by its full path, whether it was compressed or only stored", () => {
    const b = extractZipFile(archive, "dir/b.csv", 1000);
    expect(b.ok && new TextDecoder().decode(b.bytes)).toBe("p\n7\n");
    const stored = extractZipFile(archive, "stored.txt", 1000);
    expect(stored.ok && new TextDecoder().decode(stored.bytes)).toBe("plain");
  });

  it("says a file isn't there", () => {
    expect(extractZipFile(archive, "nope.csv", 1000)).toMatchObject({ ok: false, reason: "missing" });
  });

  it("gives up on a file that unpacks to more than the limit, without inflating the rest of it", () => {
    // 50 MB of zeros compresses to a few kilobytes: the archive is small, what it unpacks to is not
    const bomb = zipSync({ "big.csv": new Uint8Array(50 * 1024 * 1024) });
    expect(bomb.length).toBeLessThan(200_000);
    const started = Date.now();
    const read = extractZipFile(bomb, "big.csv", 1024 * 1024);
    expect(read).toMatchObject({ ok: false, reason: "too-large", message: expect.stringContaining("larger than 1 MB") });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("reports an archive that is not a zip, or that is cut short", () => {
    expect(() => listZipEntries(new Uint8Array([1, 2, 3, 4, 5]))).toThrow();
    const noise = Uint8Array.from({ length: 4000 }, (_, i) => (i * 7919 + (i >> 3) * 104729) % 256); // does not compress, so a cut lands inside it
    const whole = zipSync({ "only.csv": noise });
    const read = extractZipFile(whole.slice(0, Math.floor(whole.length / 2)), "only.csv", 100_000);
    expect(read).toMatchObject({ ok: false, reason: "unreadable" });
  });
});
