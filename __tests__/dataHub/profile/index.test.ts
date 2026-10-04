import { describe, it, expect, vi } from "vitest";
import { profileDataset } from "../../../lib/dataHub/profile/index";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";

describe("profileDataset", () => {
  it("routes a js source through eda.ts's profileTable", async () => {
    const profiles = await profileDataset({
      kind: "js",
      headers: ["a"],
      rows: [[1], [2], [3]],
    });
    expect(profiles).toHaveLength(1);
    expect(profiles[0].kind).toBe("numeric");
  });

  it("routes a duckdb source through the engine profiler", async () => {
    const engine: EngineHandle = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS "total"')) return { columns: [], rowCount: 1, rows: [[2, 2, 2, 1, 2, 1.5, 0.5, 1.5]] };
        return { columns: [], rowCount: 1, rows: [[1, 2, 1.5, 0.5, 1.5]] };
      }),
      queryArrow: vi.fn(),
      registerFile: vi.fn(async () => {}),
      registerFileURL: vi.fn(async () => {}),
      readFile: vi.fn(async () => new Uint8Array()),
      dropFile: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
    };
    const profiles = await profileDataset({
      kind: "duckdb",
      engine,
      tableSql: "t",
      columns: [{ name: "a", type: "Int64" }],
    });
    expect(profiles).toHaveLength(1);
    expect(engine.query).toHaveBeenCalled();
  });
});
