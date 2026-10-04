import { beforeEach, describe, expect, it, vi } from "vitest";
import { openProfileSession, readProfileIssueRows } from "@/lib/dataHub/profile/session";
import { createEngine } from "@/lib/dataHub/engine";
import { getBlobByHash } from "@/lib/dataHub/storage/opfs";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { profileDataset } from "@/lib/dataHub/profile";
import type { EngineHandle } from "@/lib/dataHub/engine/types";

vi.mock("@/lib/dataHub/engine", () => ({ createEngine: vi.fn() }));
vi.mock("@/lib/dataHub/storage/opfs", () => ({ getBlobByHash: vi.fn() }));
vi.mock("@/lib/dataHub/store/datasetStore", () => ({ useDatasetStore: { getState: vi.fn() } }));

const version = { id: "v1", treeId: "tree1", primaryAssetPath: "iris.csv" };
const getAsset = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useDatasetStore.getState).mockReturnValue({ getAsset } as unknown as ReturnType<typeof useDatasetStore.getState>);
  getAsset.mockResolvedValue({ formatId: "csv", blob: { hash: "hash1", size: 20 } });
  vi.mocked(getBlobByHash).mockResolvedValue(new File(["a,b\n1,A\n1,A\n2,B\n"], "iris.csv"));
});

describe("profile sessions", () => {
  it("opens and profiles a small table without instantiating DuckDB", async () => {
    const session = await openProfileSession("p1", version, true);
    expect(session.source?.kind).toBe("js");
    expect((await profileDataset(session.source!))[0].count).toBe(3);
    expect(createEngine).not.toHaveBeenCalled();
    expect(getAsset).toHaveBeenCalledWith("tree1", "iris.csv");
    const duplicates = await readProfileIssueRows(session.source!, { kind: "duplicate-rows", count: 1 }, null);
    expect(duplicates.rowCount).toBe(1);
    expect(duplicates.columns[2].values).toEqual([2]);
    await session.close();
  });

  it("does not start the engine for a large CSV preview", async () => {
    vi.mocked(getBlobByHash).mockResolvedValue(new File(["a,b\n" + "1,text\n".repeat(50_000)], "large.csv"));
    const session = await openProfileSession("p1", version, false);
    expect(session.source).toBeNull();
    expect(session.sampleDf.rowCount).toBe(500);
    expect(createEngine).not.toHaveBeenCalled();
  });

  it("reuses a bounded parsed SQL table for full analysis and releases its resources", async () => {
    vi.mocked(getBlobByHash).mockResolvedValue(new File(["a,b\n" + "1,text\n".repeat(50_000)], "large.csv"));
    const engine = {
      query: vi.fn().mockResolvedValue({ columns: [{ name: "a", type: "Int64" }], rows: [[1]], rowCount: 1 }),
      registerFile: vi.fn().mockResolvedValue(undefined), dropFile: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    } as unknown as EngineHandle;
    vi.mocked(createEngine).mockResolvedValue(engine);
    const session = await openProfileSession("p1", version, true);
    expect(session.source?.kind).toBe("duckdb");
    expect(engine.query).toHaveBeenCalledWith(expect.stringContaining("CREATE TEMP TABLE"));
    if (session.source?.kind === "duckdb") expect(session.source.tableSql).not.toContain("read_csv_auto");
    await session.close();
    expect(engine.query).toHaveBeenCalledWith(expect.stringContaining("DROP TABLE IF EXISTS"));
    expect(engine.dropFile).toHaveBeenCalledOnce();
    expect(engine.close).toHaveBeenCalledOnce();
  });

  it("propagates startup failure and cancellation without a saved result", async () => {
    getAsset.mockResolvedValue({ formatId: "parquet", blob: { hash: "hash1" } });
    vi.mocked(createEngine).mockRejectedValue(new Error("startup failed"));
    await expect(openProfileSession("p1", version, true)).rejects.toThrow("startup failed");
    const controller = new AbortController();
    controller.abort();
    await expect(openProfileSession("p1", version, true, controller.signal)).rejects.toThrow();
  });
});
