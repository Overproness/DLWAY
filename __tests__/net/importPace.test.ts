import { describe, expect, it } from "vitest";
import { DOWNLOAD_LIMIT_CHOICES, PACE_RULES, chunkBytesForLimit, createPacer, describeLimit, downloadControls, getDownloadLimit, getImportPace, setDownloadLimit, setImportPace } from "@/lib/net/importPace";

function memory() {
  const store = new Map<string, string>();
  return { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
}

describe("the import throttles", () => {
  it("start with no cap and a normal pace", () => {
    const storage = memory();
    expect(getDownloadLimit(storage)).toBeNull();
    expect(getImportPace(storage)).toBe("normal");
    expect(downloadControls(storage)).toEqual({});
  });

  it("keep a speed cap, hand it to the download manager, and clear it", () => {
    const storage = memory();
    expect(setDownloadLimit(1024 * 1024, storage)).toBe(true);
    expect(getDownloadLimit(storage)).toBe(1024 * 1024);
    expect(downloadControls(storage)).toEqual({ bytesPerSecond: 1024 * 1024 });
    setDownloadLimit(null, storage);
    expect(getDownloadLimit(storage)).toBeNull();
    expect(downloadControls(storage)).toEqual({});
  });

  it("ignore a stored cap that is not a positive number", () => {
    const storage = memory();
    storage.setItem("dlway:download-limit", "fast");
    expect(getDownloadLimit(storage)).toBeNull();
    storage.setItem("dlway:download-limit", "-5");
    expect(getDownloadLimit(storage)).toBeNull();
  });

  it("keep the gentle pace", () => {
    const storage = memory();
    setImportPace("gentle", storage);
    expect(getImportPace(storage)).toBe("gentle");
    setImportPace("normal", storage);
    expect(getImportPace(storage)).toBe("normal");
  });

  it("do nothing, and say so, when the browser keeps nothing", () => {
    expect(setDownloadLimit(1, null)).toBe(false);
    expect(setImportPace("gentle", null)).toBe(false);
    expect(getDownloadLimit(null)).toBeNull();
  });

  it("cut a capped download into pieces of about two seconds, so progress moves and Cancel is answered", () => {
    expect(chunkBytesForLimit(null)).toBeUndefined();
    expect(chunkBytesForLimit(250 * 1024)).toBe(500 * 1024);
    expect(chunkBytesForLimit(1024 * 1024)).toBe(2 * 1024 * 1024);
    expect(chunkBytesForLimit(100 * 1024 * 1024)).toBe(8 * 1024 * 1024);
    expect(chunkBytesForLimit(10 * 1024)).toBe(128 * 1024);
  });

  it("name the speeds offered", () => {
    expect(DOWNLOAD_LIMIT_CHOICES[0]).toEqual({ label: "No limit", value: null });
    expect(describeLimit(512000)).toBe("500 KB/s");
    expect(describeLimit(300 * 1024)).toBe("300 KB/s");
    expect(describeLimit(null)).toBe("No limit");
  });
});

describe("pacing a long loop", () => {
  it("hands the page back every few files at a normal pace, without resting", async () => {
    const rests: number[] = [];
    const pacer = createPacer("normal", undefined, async (ms) => void rests.push(ms));
    for (let i = 0; i < 24; i++) await pacer.tick();
    expect(rests).toHaveLength(24 / PACE_RULES.normal.everyItems);
    expect(rests.every((ms) => ms === 0)).toBe(true);
  });

  it("rests longer and more often when gentle", async () => {
    const rests: number[] = [];
    const pacer = createPacer("gentle", undefined, async (ms) => void rests.push(ms));
    for (let i = 0; i < 24; i++) await pacer.tick();
    expect(rests).toHaveLength(24 / PACE_RULES.gentle.everyItems);
    expect(rests.every((ms) => ms === PACE_RULES.gentle.restMs)).toBe(true);
  });

  it("follows the setting while the loop runs: switching to gentle takes effect at once", async () => {
    let pace: "normal" | "gentle" = "normal";
    const rests: number[] = [];
    const pacer = createPacer(() => pace, undefined, async (ms) => void rests.push(ms));
    for (let i = 0; i < 8; i++) await pacer.tick();
    expect(rests).toEqual([0]);
    pace = "gentle";
    for (let i = 0; i < 8; i++) await pacer.tick();
    expect(rests.filter((ms) => ms === PACE_RULES.gentle.restMs).length).toBeGreaterThan(0);
  });

  it("stops the loop when cancelled", async () => {
    const controller = new AbortController();
    const pacer = createPacer("normal", controller.signal, async () => {});
    await pacer.tick();
    controller.abort();
    await expect(pacer.tick()).rejects.toThrow();
  });

  it("stops the loop when cancelled during a rest", async () => {
    const controller = new AbortController();
    const pacer = createPacer("gentle", controller.signal, async () => controller.abort());
    await pacer.tick();
    await expect(pacer.tick()).rejects.toThrow();
  });
});
