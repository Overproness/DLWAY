import { describe, expect, it, vi } from "vitest";
import { withScopedFiles } from "@/lib/dataHub/engine/scopedFiles";
import type { EngineHandle } from "@/lib/dataHub/engine/types";

describe("Data Hub session file cleanup", () => {
  it("releases local and remote shards exactly once after closing the connection", async () => {
    const events: string[] = [];
    const engine = {
      registerFile: vi.fn(), registerFileURL: vi.fn(),
      close: vi.fn(async () => { events.push("close"); }),
      dropFile: vi.fn(async (name: string) => { events.push(name); }),
    } as unknown as EngineHandle;
    const scoped = withScopedFiles(engine);
    await scoped.registerFile("local.csv", new Blob(["a\n1"]));
    await scoped.registerFileURL("remote-0.parquet", "https://example.com/0.parquet");
    await scoped.registerFileURL("remote-1.parquet", "https://example.com/1.parquet");
    await scoped.dropFile("local.csv");
    await Promise.all([scoped.close(), scoped.close()]);
    expect(events).toEqual(["local.csv", "close", "remote-0.parquet", "remote-1.parquet"]);
    expect(engine.close).toHaveBeenCalledTimes(1);
  });

  it("still attempts every owned file when one drop or connection close fails", async () => {
    const engine = {
      registerFile: vi.fn(), registerFileURL: vi.fn(),
      close: vi.fn().mockRejectedValue(new Error("worker closed")),
      dropFile: vi.fn().mockRejectedValue(new Error("file busy")),
    } as unknown as EngineHandle;
    const scoped = withScopedFiles(engine);
    await scoped.registerFile("a", new Blob());
    await scoped.registerFile("b", new Blob());
    await expect(scoped.close()).rejects.toThrow("worker closed");
    expect(engine.dropFile).toHaveBeenCalledWith("a");
    expect(engine.dropFile).toHaveBeenCalledWith("b");
  });
});
