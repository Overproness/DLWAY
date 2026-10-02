import { describe, it, expect, vi } from "vitest";
import { convertToParquet, PARQUET_CONVERT_MAX_SOURCE_BYTES } from "../../../lib/dataHub/engine/convert";
import type { ArrowPage, EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";

function makeEngine(overrides: Partial<EngineHandle> = {}): EngineHandle {
  return {
    query: vi.fn(async (): Promise<EngineQueryResult> => ({ columns: [], rowCount: 0, rows: [] })),
    queryArrow: vi.fn(async (): Promise<ArrowPage> => ({ columns: [], rowCount: 0 })),
    registerFile: vi.fn(async () => {}),
    registerFileURL: vi.fn(async () => {}),
    readFile: vi.fn(async () => new Uint8Array([1, 2, 3])),
    dropFile: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    ...overrides,
  };
}

describe("convertToParquet", () => {
  it("refuses without touching the engine when the source exceeds the size guardrail", async () => {
    const engine = makeEngine();
    const result = await convertToParquet(engine, {
      registeredFileName: "big.csv",
      duckdbReader: (name) => `read_csv_auto('${name}')`,
      sourceBytes: PARQUET_CONVERT_MAX_SOURCE_BYTES + 1,
    });
    expect(result).toEqual({ ok: false, reason: "too-large", maxBytes: PARQUET_CONVERT_MAX_SOURCE_BYTES });
    expect(engine.query).not.toHaveBeenCalled();
  });

  it("accepts a source exactly at the guardrail boundary", async () => {
    const engine = makeEngine();
    const result = await convertToParquet(engine, {
      registeredFileName: "ok.csv",
      duckdbReader: (name) => `read_csv_auto('${name}')`,
      sourceBytes: PARQUET_CONVERT_MAX_SOURCE_BYTES,
    });
    expect(result.ok).toBe(true);
  });

  it("runs count, COPY, readFile, then drops the temp output file", async () => {
    const queries: string[] = [];
    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        queries.push(sql);
        if (sql.startsWith("SELECT count(*)")) {
          return { columns: [{ name: "n", type: "BIGINT" }], rowCount: 1, rows: [[3]] };
        }
        return { columns: [], rowCount: 0, rows: [] };
      }),
      readFile: vi.fn(async () => new Uint8Array([9, 9, 9])),
    });

    const result = await convertToParquet(engine, {
      registeredFileName: "data.csv",
      duckdbReader: (name) => `read_csv_auto('${name}')`,
      sourceBytes: 100,
    });

    expect(result).toEqual({ ok: true, bytes: new Uint8Array([9, 9, 9]), rowCount: 3 });
    expect(queries[0]).toMatch(/^SELECT count\(\*\) AS n FROM read_csv_auto\('data\.csv'\)$/);
    expect(queries[1]).toMatch(/^COPY \(SELECT \* FROM read_csv_auto\('data\.csv'\)\) TO '.+\.parquet' \(FORMAT PARQUET, COMPRESSION ZSTD\)$/);
    expect(engine.dropFile).toHaveBeenCalledTimes(1);
    const droppedName = (engine.dropFile as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(droppedName).toMatch(/^convert-.+\.parquet$/);
  });

  it("still drops the temp output file if the COPY query throws", async () => {
    const engine = makeEngine({
      query: vi.fn(async (sql: string) => {
        if (sql.startsWith("COPY")) throw new Error("disk full");
        return { columns: [], rowCount: 1, rows: [[0]] };
      }),
    });

    await expect(
      convertToParquet(engine, {
        registeredFileName: "data.csv",
        duckdbReader: (name) => `read_csv_auto('${name}')`,
        sourceBytes: 100,
      }),
    ).rejects.toThrow("disk full");
    expect(engine.dropFile).toHaveBeenCalledTimes(1);
  });
});
