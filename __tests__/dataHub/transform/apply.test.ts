import { describe, it, expect, vi } from "vitest";
import "../../../lib/ml/preprocessing/transforms"; // populates the transform registry
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DataFrame, PipelineStep, PreprocessingPipeline } from "../../../lib/ml/preprocessing/types";
import type { DatasetVersion } from "../../../lib/dataHub/model/types";

const putBlobMock = vi.fn();
vi.mock("../../../lib/dataHub/storage/opfs", () => ({
  putBlob: (...args: unknown[]) => putBlobMock(...args),
}));

const addVersionMock = vi.fn();
let datasetsFixture: Record<string, { currentVersionId: string }> = {};
let versionsFixture: Record<string, { columnFormats?: Record<string, unknown> }> = {};
vi.mock("../../../lib/dataHub/store/datasetStore", () => ({
  useDatasetStore: { getState: () => ({ addVersion: addVersionMock, datasets: datasetsFixture, versions: versionsFixture }) },
}));

const saveTransformRecipeMock = vi.fn();
vi.mock("../../../lib/dataHub/transform/recipeStore", () => ({
  saveTransformRecipe: (...args: unknown[]) => saveTransformRecipeMock(...args),
}));

const profileTableSqlMock = vi.fn();
vi.mock("../../../lib/dataHub/engine/profile", () => ({
  profileTableSql: (...args: unknown[]) => profileTableSqlMock(...args),
}));

const putCachedProfileMock = vi.fn();
vi.mock("../../../lib/dataHub/profile/profileStore", () => ({
  putCachedProfile: (...args: unknown[]) => putCachedProfileMock(...args),
}));

const getFormatMock = vi.fn();
vi.mock("../../../lib/dataHub/formats/registry", () => ({
  getFormat: (...args: unknown[]) => getFormatMock(...args),
}));

const loadDatasetSourceMock = vi.fn();
vi.mock("../../../lib/dataHub/transform/loadDatasetSource", () => ({
  loadDatasetSource: (...args: unknown[]) => loadDatasetSourceMock(...args),
}));

// vi.mock(...) calls above are hoisted by Vitest above this import, so executeRecipe/applyRecipe
// resolve against the mocked opfs/datasetStore/recipeStore/profile modules.
import { executeRecipe, applyRecipe, TRANSFORM_JS_MAX_ROWS } from "../../../lib/dataHub/transform/apply";

function pipeline(steps: PipelineStep[]): PreprocessingPipeline {
  return { id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 };
}

function makeEngine(overrides: Partial<EngineHandle> = {}): EngineHandle {
  return {
    query: vi.fn(async (): Promise<EngineQueryResult> => ({ columns: [], rowCount: 0, rows: [[0]] })),
    queryArrow: vi.fn(),
    registerFile: vi.fn(async () => {}),
    registerFileURL: vi.fn(async () => {}),
    // Not a real table, but shaped like a Parquet file (it starts and ends with "PAR1"), which is all the writer checks for.
    readFile: vi.fn(async () => new Uint8Array([0x50, 0x41, 0x52, 0x31, 0, 0, 0, 0, 0x50, 0x41, 0x52, 0x31])),
    dropFile: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    ...overrides,
  };
}

function makeDf(rowCount = 3): DataFrame {
  return {
    rowCount,
    columns: [
      { name: "id", type: "int64", values: Array.from({ length: rowCount }, (_, i) => i + 1) },
      { name: "name", type: "string", values: Array.from({ length: rowCount }, (_, i) => `row${i}`) },
    ],
  };
}

describe("executeRecipe", () => {
  it("uses the SQL-folded path when every step folds, and never loads the base DataFrame", async () => {
    const queries: string[] = [];
    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        queries.push(sql);
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[3]] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });
    const loadBaseDataFrame = vi.fn(async () => makeDf());

    const result = await executeRecipe({
      pipeline: pipeline([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id"] } }]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.format).toBe("parquet");
      expect(result.rowCount).toBe(3);
      expect(result.folding).toEqual({ totalSteps: 1, foldedCount: 1, blockedAtStepId: null });
    }
    expect(loadBaseDataFrame).not.toHaveBeenCalled();
    expect(queries.some((q) => q.startsWith("COPY"))).toBe(true);
  });

  it("falls back to JS and writes a typed Parquet file when a step doesn't fold", async () => {
    const engine = makeEngine();
    const df = makeDf(3);
    const loadBaseDataFrame = vi.fn(async () => df);

    const result = await executeRecipe({
      pipeline: pipeline([
        { id: "s1", transformId: "trim-whitespace", enabled: true, params: { columns: ["name"], mode: "both" } },
        { id: "s2", transformId: "cast-type", enabled: true, params: { columns: {} } }, // not in FOLDERS
      ]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame,
    });

    expect(loadBaseDataFrame).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(true);
    if (result.ok && result.format === "parquet") {
      expect(result.rowCount).toBe(3);
      expect(result.bytes).toBeInstanceOf(Uint8Array);
      expect(result.columns).toEqual(["id", "name"]);
      expect(result.folding).toEqual({ totalSteps: 2, foldedCount: 1, blockedAtStepId: "s2" });
      expect(result.log?.length).toBeGreaterThan(0);
    } else {
      throw new Error("expected a parquet result");
    }
  });

  it("keeps the declared column types when it writes the JS result (id stays an integer, name text)", async () => {
    const queries: string[] = [];
    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        queries.push(sql);
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });
    await executeRecipe({
      pipeline: pipeline([{ id: "s1", transformId: "cast-type", enabled: true, params: { columns: {} } }]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });
    const copy = queries.find((q) => q.startsWith("COPY"));
    expect(copy).toBeDefined();
    expect(copy).toContain('TRY_CAST("c0" AS BIGINT) AS "id"');
    expect(copy).toContain('"c1" AS "name"');
  });

  it("falls back to CSV, and says so in the log, when the engine can't write the Parquet file", async () => {
    const engine = makeEngine({
      registerFile: vi.fn(async () => {
        throw new Error("no memory");
      }),
    });
    const result = await executeRecipe({
      pipeline: pipeline([{ id: "s1", transformId: "cast-type", enabled: true, params: { columns: {} } }]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.format === "csv") {
      expect(new TextDecoder().decode(result.bytes)).toContain("id,name");
      expect(result.log.join(" ")).toContain("couldn't be written as Parquet");
    } else {
      throw new Error("expected a csv result");
    }
  });

  it("falls back to JS entirely when the very first step is unfoldable", async () => {
    const engine = makeEngine();
    const result = await executeRecipe({
      pipeline: pipeline([{ id: "s1", transformId: "cast-type", enabled: true, params: { columns: {} } }]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(2),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.format).toBe("parquet");
      expect(result.folding).toEqual({ totalSteps: 1, foldedCount: 0, blockedAtStepId: "s1" });
    }
  });

  it("refuses the JS fallback above TRANSFORM_JS_MAX_ROWS without ever running PipelineRunner", async () => {
    const engine = makeEngine();
    const bigDf = makeDf(1); // rowCount overridden below via a fake large frame
    const hugeDf: DataFrame = { ...bigDf, rowCount: TRANSFORM_JS_MAX_ROWS + 1 };
    const loadBaseDataFrame = vi.fn(async () => hugeDf);

    const result = await executeRecipe({
      pipeline: pipeline([{ id: "s1", transformId: "cast-type", enabled: true, params: { columns: {} } }]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame,
    });

    expect(result).toEqual({
      ok: false,
      reason: "too-many-rows-for-js-fallback",
      rowCount: TRANSFORM_JS_MAX_ROWS + 1,
      maxRows: TRANSFORM_JS_MAX_ROWS,
      folding: { totalSteps: 1, foldedCount: 0, blockedAtStepId: "s1" },
    });
  });

  it("an empty pipeline has nothing to fold (compileSteps returns sql:null) and falls back to a JS passthrough", async () => {
    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[5]] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });
    const loadBaseDataFrame = vi.fn(async () => makeDf());

    const result = await executeRecipe({
      pipeline: pipeline([]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame,
    });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.format).toBe("parquet");
    expect(loadBaseDataFrame).toHaveBeenCalledTimes(1);
  });

  it("disabled steps don't block folding and aren't counted in totalSteps", async () => {
    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[1]] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });
    const result = await executeRecipe({
      pipeline: pipeline([
        { id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id"] } },
        { id: "s2", transformId: "cast-type", enabled: false, params: { columns: {} } },
      ]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.format).toBe("parquet");
      expect(result.folding).toEqual({ totalSteps: 1, foldedCount: 1, blockedAtStepId: null });
    }
  });

  it("includes the resulting column names for both the SQL and JS paths", async () => {
    const sqlEngine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[2]] };
        if (sql.includes("LIMIT 0")) return { columns: [{ name: "id", type: "Int64" }], rowCount: 0, rows: [] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });
    const sqlResult = await executeRecipe({
      pipeline: pipeline([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id"] } }]),
      engine: sqlEngine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });
    expect(sqlResult.ok && sqlResult.columns).toEqual(["id"]);

    const jsResult = await executeRecipe({
      pipeline: pipeline([{ id: "s1", transformId: "cast-type", enabled: true, params: { columns: {} } }]),
      engine: makeEngine(),
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });
    expect(jsResult.ok && jsResult.columns).toEqual(["id", "name"]);
  });
});

describe("executeRecipe, join/union SQL folding (compileStepsWithMultiInput)", () => {
  it("folds a join step to SQL when projectId is supplied and a secondary dataset is picked", async () => {
    loadDatasetSourceMock.mockReset().mockResolvedValue({
      sampleDf: makeDf(0),
      tableSql: "read_parquet('secondary.parquet')",
      loadFull: vi.fn(),
    });
    const queries: string[] = [];
    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        queries.push(sql);
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[2]] };
        // DESCRIBE answers with a row per column: its name and its DuckDB type
        if (sql.startsWith("DESCRIBE") && sql.includes("secondary.parquet")) return { columns: [], rowCount: 2, rows: [["id", "BIGINT"], ["amount", "DOUBLE"]] };
        if (sql.startsWith("DESCRIBE")) return { columns: [], rowCount: 2, rows: [["id", "BIGINT"], ["name", "VARCHAR"]] };
        if (sql.includes("secondary.parquet")) return { columns: [{ name: "id", type: "Int64" }, { name: "amount", type: "Float64" }], rowCount: 0, rows: [] };
        if (sql.includes("LIMIT 0")) return { columns: [{ name: "id", type: "Int64" }, { name: "name", type: "Utf8" }], rowCount: 0, rows: [] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });
    const loadBaseDataFrame = vi.fn(async () => makeDf());

    const result = await executeRecipe({
      pipeline: pipeline([{
        id: "s1", transformId: "join", enabled: true,
        params: { secondaryDatasetId: "ds2", keyPairs: [{ left: "id", right: "id" }], joinType: "inner", columnConflictResolution: "suffix_both" },
      }]),
      engine,
      projectId: "proj1",
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame,
    });

    expect(loadDatasetSourceMock).toHaveBeenCalledWith("proj1", "ds2", engine, 0);
    expect(loadBaseDataFrame).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.format).toBe("parquet");
      expect(result.folding).toEqual({ totalSteps: 1, foldedCount: 1, blockedAtStepId: null });
    }
    expect(queries.some((q) => q.includes('_l."id" AS "id_left"') && q.includes('_r."id" AS "id_right"'))).toBe(true);
  });

  it("refuses to fold a join with fuzzy matching on, falling back to JS with the secondary DataFrame loaded", async () => {
    loadDatasetSourceMock.mockReset();
    const secondaryDf = makeDf(2);
    const loadSecondaryDataFrames = { s1: vi.fn(async () => secondaryDf) };

    const result = await executeRecipe({
      pipeline: pipeline([{
        id: "s1", transformId: "join", enabled: true,
        params: { secondaryDatasetId: "ds2", keyPairs: [{ left: "id", right: "id" }], joinType: "inner", fuzzyMatch: true },
      }]),
      engine: makeEngine(),
      projectId: "proj1",
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
      loadSecondaryDataFrames,
    });

    expect(loadDatasetSourceMock).not.toHaveBeenCalled(); // fuzzyMatch is checked before ever resolving the secondary
    expect(loadSecondaryDataFrames.s1).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.format).toBe("parquet");
  });

  it("folds a union step to SQL by name", async () => {
    loadDatasetSourceMock.mockReset().mockResolvedValue({
      sampleDf: makeDf(0),
      tableSql: "read_parquet('secondary.parquet')",
      loadFull: vi.fn(),
    });
    const queries: string[] = [];
    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        queries.push(sql);
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[4]] };
        if (sql.includes("secondary.parquet")) return { columns: [{ name: "id", type: "Int64" }, { name: "name", type: "Utf8" }], rowCount: 0, rows: [] };
        if (sql.includes("LIMIT 0")) return { columns: [{ name: "id", type: "Int64" }, { name: "name", type: "Utf8" }], rowCount: 0, rows: [] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });

    const result = await executeRecipe({
      pipeline: pipeline([{
        id: "s1", transformId: "union", enabled: true,
        params: { secondaryDatasetId: "ds2", columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: "{}" },
      }]),
      engine,
      projectId: "proj1",
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.format).toBe("parquet");
      expect(result.folding).toEqual({ totalSteps: 1, foldedCount: 1, blockedAtStepId: null });
    }
    expect(queries.some((q) => q.includes("UNION ALL BY NAME"))).toBe(true);
  });

  it("never attempts to fold a join/union step when no projectId is supplied", async () => {
    loadDatasetSourceMock.mockReset();
    const loadSecondaryDataFrames = { s1: vi.fn(async () => makeDf(1)) };

    const result = await executeRecipe({
      pipeline: pipeline([{
        id: "s1", transformId: "join", enabled: true,
        params: { secondaryDatasetId: "ds2", keyPairs: [{ left: "id", right: "id" }], joinType: "inner" },
      }]),
      engine: makeEngine(),
      // projectId omitted
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
      loadSecondaryDataFrames,
    });

    expect(loadDatasetSourceMock).not.toHaveBeenCalled();
    expect(loadSecondaryDataFrames.s1).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.format).toBe("parquet");
  });
});

describe("applyRecipe", () => {
  it("stores the executed bytes and creates a dataset version for a fully-folded pipeline", async () => {
    putBlobMock.mockReset().mockResolvedValue({ hash: "sha256-abc", opfsKey: "k1", size: 42, deduped: false });
    const fakeVersion = { id: "dsv_1" } as DatasetVersion;
    addVersionMock.mockReset().mockResolvedValue(fakeVersion);

    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[2]] };
        if (sql.includes("LIMIT 0")) return { columns: [{ name: "id", type: "Int64" }, { name: "name", type: "Utf8" }], rowCount: 0, rows: [] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });

    const result = await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: pipeline([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id", "name"] } }]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
      label: "v2",
    });

    expect(result).toEqual({ ok: true, version: fakeVersion });
    expect(putBlobMock).toHaveBeenCalledTimes(1);
    const [projectId, file] = putBlobMock.mock.calls[0];
    expect(projectId).toBe("proj1");
    expect(file.name).toBe("data.parquet");
    expect(file.type).toBe("application/vnd.apache.parquet");

    expect(addVersionMock).toHaveBeenCalledTimes(1);
    const [datasetId, input] = addVersionMock.mock.calls[0];
    expect(datasetId).toBe("ds1");
    expect(input.createdBy).toBe("transform");
    expect(input.label).toBe("v2");
    expect(input.primaryAssetPath).toBe("data.parquet");
    expect(input.stats).toEqual({ fileCount: 1, totalBytes: 42, rowCount: 2, columnCount: 2 });
    expect(input.assets).toHaveLength(1);
    expect(input.assets[0]).toMatchObject({
      path: "data.parquet",
      role: "primary",
      formatId: "parquet",
      blob: { hash: "sha256-abc", size: 42, contentType: "application/vnd.apache.parquet" },
      headers: ["id", "name"],
      rowCount: 2,
    });
  });

  it("produces a Parquet asset for the JS-fallback path too", async () => {
    putBlobMock.mockReset().mockResolvedValue({ hash: "sha256-def", opfsKey: "k2", size: 10, deduped: true });
    addVersionMock.mockReset().mockResolvedValue({ id: "dsv_2" } as DatasetVersion);

    await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: pipeline([{ id: "s1", transformId: "cast-type", enabled: true, params: { columns: {} } }]),
      engine: makeEngine(),
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });

    const [, file] = putBlobMock.mock.calls[0];
    expect(file.name).toBe("data.parquet");
    expect(file.type).toBe("application/vnd.apache.parquet");
    const [, input] = addVersionMock.mock.calls[0];
    expect(input.assets[0].formatId).toBe("parquet");
  });

  it("produces a CSV asset only when the Parquet write fails", async () => {
    putBlobMock.mockReset().mockResolvedValue({ hash: "sha256-def", opfsKey: "k2", size: 10, deduped: true });
    addVersionMock.mockReset().mockResolvedValue({ id: "dsv_2" } as DatasetVersion);

    await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: pipeline([{ id: "s1", transformId: "cast-type", enabled: true, params: { columns: {} } }]),
      engine: makeEngine({
        registerFile: vi.fn(async () => {
          throw new Error("no memory");
        }),
      }),
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });

    const [, file] = putBlobMock.mock.calls[0];
    expect(file.name).toBe("data.csv");
    const [, input] = addVersionMock.mock.calls[0];
    expect(input.assets[0].formatId).toBe("csv");
  });

  it("propagates the too-many-rows-for-js-fallback failure without touching storage", async () => {
    putBlobMock.mockReset();
    addVersionMock.mockReset();
    const hugeDf: DataFrame = { ...makeDf(), rowCount: TRANSFORM_JS_MAX_ROWS + 1 };

    const result = await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: pipeline([{ id: "s1", transformId: "cast-type", enabled: true, params: { columns: {} } }]),
      engine: makeEngine(),
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => hugeDf,
    });

    expect(result).toEqual({
      ok: false,
      reason: "too-many-rows-for-js-fallback",
      rowCount: TRANSFORM_JS_MAX_ROWS + 1,
      maxRows: TRANSFORM_JS_MAX_ROWS,
      folding: { totalSteps: 1, foldedCount: 0, blockedAtStepId: "s1" },
    });
    expect(putBlobMock).not.toHaveBeenCalled();
    expect(addVersionMock).not.toHaveBeenCalled();
  });

  it("reports a storage-error result if putBlob throws, without calling addVersion", async () => {
    putBlobMock.mockReset().mockRejectedValue(new Error("disk full"));
    addVersionMock.mockReset();

    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[1]] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });

    const result = await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: pipeline([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id"] } }]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });

    expect(result).toEqual({ ok: false, reason: "storage-error", message: "disk full" });
    expect(addVersionMock).not.toHaveBeenCalled();
  });

  it("saves the recipe against the dataset's current version and passes recipeRef into addVersion", async () => {
    putBlobMock.mockReset().mockResolvedValue({ hash: "sha256-abc", opfsKey: "k1", size: 42, deduped: false });
    addVersionMock.mockReset().mockResolvedValue({ id: "dsv_2" } as DatasetVersion);
    saveTransformRecipeMock.mockReset().mockResolvedValue({ assetId: "asset_recipe1", recipeHash: "sha256-recipe" });
    datasetsFixture = { ds1: { currentVersionId: "dsv_1" } };

    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[2]] };
        if (sql.includes("LIMIT 0")) return { columns: [{ name: "id", type: "Int64" }], rowCount: 0, rows: [] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });
    const testPipeline = pipeline([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id"] } }]);

    await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: testPipeline,
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });

    expect(saveTransformRecipeMock).toHaveBeenCalledWith({
      projectId: "proj1",
      datasetId: "ds1",
      baseVersionId: "dsv_1",
      pipeline: testPipeline,
    });
    const [, addVersionInput] = addVersionMock.mock.calls[0];
    expect(addVersionInput.recipeRef).toEqual({ assetId: "asset_recipe1", recipeHash: "sha256-recipe" });

    datasetsFixture = {};
  });

  it("re-applying an existing recipe (existingRecipeRef) reuses its ref and never saves a duplicate recipe", async () => {
    putBlobMock.mockReset().mockResolvedValue({ hash: "sha256-abc", opfsKey: "k1", size: 42, deduped: false });
    addVersionMock.mockReset().mockResolvedValue({ id: "dsv_2" } as DatasetVersion);
    saveTransformRecipeMock.mockReset();
    datasetsFixture = { ds1: { currentVersionId: "dsv_1" } };

    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[2]] };
        if (sql.includes("LIMIT 0")) return { columns: [{ name: "id", type: "Int64" }], rowCount: 0, rows: [] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });

    await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: pipeline([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id"] } }]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
      existingRecipeRef: { assetId: "asset_existing", recipeHash: "sha256-existing" },
    });

    expect(saveTransformRecipeMock).not.toHaveBeenCalled();
    const [, addVersionInput] = addVersionMock.mock.calls[0];
    expect(addVersionInput.recipeRef).toEqual({ assetId: "asset_existing", recipeHash: "sha256-existing" });

    datasetsFixture = {};
  });

  it("runs a parameterised recipe with resolved values, saves the template, and records the values", async () => {
    putBlobMock.mockReset().mockResolvedValue({ hash: "sha256-abc", opfsKey: "k1", size: 42, deduped: false });
    addVersionMock.mockReset().mockResolvedValue({ id: "dsv_2" } as DatasetVersion);
    saveTransformRecipeMock.mockReset().mockResolvedValue({ assetId: "asset_recipe1", recipeHash: "sha256-recipe" });
    datasetsFixture = { ds1: { currentVersionId: "dsv_1" } };
    const queries: string[] = [];
    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        queries.push(sql);
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[2]] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });
    const template: PreprocessingPipeline = {
      ...pipeline([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["{{keep_col}}"] } }]),
      parameters: [{ name: "keep_col", type: "column", default: "id" }],
    };

    await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: template,
      parameterValues: { keep_col: "name" },
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });

    expect(queries.some((q) => q.includes('SELECT "name"'))).toBe(true);
    expect(queries.some((q) => q.includes("{{"))).toBe(false);
    expect(saveTransformRecipeMock.mock.calls[0][0].pipeline).toBe(template);
    const [, addVersionInput] = addVersionMock.mock.calls[0];
    expect(addVersionInput.recipeRef).toEqual({ assetId: "asset_recipe1", recipeHash: "sha256-recipe", parameterValues: { keep_col: "name" } });
    datasetsFixture = {};
  });

  it("refuses to run a recipe whose parameter has no value", async () => {
    putBlobMock.mockReset();
    const result = await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: {
        ...pipeline([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["{{keep_col}}"] } }]),
        parameters: [{ name: "keep_col", type: "column" }],
      },
      engine: makeEngine(),
      baseTableSql: "t",
      loadBaseDataFrame: async () => makeDf(),
    });
    expect(result).toEqual({ ok: false, reason: "parameter-error", message: "Parameter keep_col has no value." });
    expect(putBlobMock).not.toHaveBeenCalled();
  });

  it("leaves recipeRef undefined (but still creates the version) when saveTransformRecipe fails", async () => {
    putBlobMock.mockReset().mockResolvedValue({ hash: "sha256-abc", opfsKey: "k1", size: 42, deduped: false });
    addVersionMock.mockReset().mockResolvedValue({ id: "dsv_3" } as DatasetVersion);
    saveTransformRecipeMock.mockReset().mockRejectedValue(new Error("idb unavailable"));
    datasetsFixture = { ds1: { currentVersionId: "dsv_1" } };

    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[1]] };
        if (sql.includes("LIMIT 0")) return { columns: [{ name: "id", type: "Int64" }], rowCount: 0, rows: [] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });

    const result = await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: pipeline([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id"] } }]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });

    expect(result.ok).toBe(true);
    const [, addVersionInput] = addVersionMock.mock.calls[0];
    expect(addVersionInput.recipeRef).toBeUndefined();

    datasetsFixture = {};
  });

  it("does not attempt to save a recipe when no base version can be resolved", async () => {
    putBlobMock.mockReset().mockResolvedValue({ hash: "sha256-abc", opfsKey: "k1", size: 42, deduped: false });
    addVersionMock.mockReset().mockResolvedValue({ id: "dsv_4" } as DatasetVersion);
    saveTransformRecipeMock.mockReset();
    datasetsFixture = {}; // no dataset registered — currentVersionId can't be resolved

    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[1]] };
        if (sql.includes("LIMIT 0")) return { columns: [{ name: "id", type: "Int64" }], rowCount: 0, rows: [] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });

    await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: pipeline([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id"] } }]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });

    expect(saveTransformRecipeMock).not.toHaveBeenCalled();
  });

  it("profiles and caches the new version when the output format is duckdb-readable", async () => {
    putBlobMock.mockReset().mockResolvedValue({ hash: "sha256-abc", opfsKey: "k1", size: 42, deduped: false });
    const fakeVersion = { id: "dsv_5" } as DatasetVersion;
    addVersionMock.mockReset().mockResolvedValue(fakeVersion);
    saveTransformRecipeMock.mockReset().mockResolvedValue(undefined);
    getFormatMock.mockReset().mockReturnValue({ duckdbReader: (name: string) => `read_parquet('${name}')` });
    profileTableSqlMock.mockReset().mockResolvedValue([{ header: "id", kind: "numeric", count: 2, missing: 0, distinct: 2 }]);
    putCachedProfileMock.mockReset().mockResolvedValue(undefined);

    const registerFile = vi.fn(async () => {});
    const dropFile = vi.fn(async () => {});
    const engine = makeEngine({
      registerFile,
      dropFile,
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[2]] };
        if (sql.includes("LIMIT 0")) return { columns: [{ name: "id", type: "Int64" }], rowCount: 0, rows: [] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });

    const result = await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: pipeline([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id"] } }]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });

    expect(result.ok).toBe(true);
    expect(getFormatMock).toHaveBeenCalledWith("parquet");
    expect(registerFile).toHaveBeenCalledWith("profile-dsv_5-data.parquet", expect.any(File));
    expect(profileTableSqlMock).toHaveBeenCalledWith(engine, "read_parquet('profile-dsv_5-data.parquet')", [{ name: "id", type: "Int64" }]);
    expect(putCachedProfileMock).toHaveBeenCalledWith("dsv_5", "data.parquet", [{ header: "id", kind: "numeric", count: 2, missing: 0, distinct: 2 }]);
    expect(dropFile).toHaveBeenCalledWith("profile-dsv_5-data.parquet");
  });

  it("still succeeds when profiling throws, profiling is best-effort, not a precondition", async () => {
    putBlobMock.mockReset().mockResolvedValue({ hash: "sha256-abc", opfsKey: "k1", size: 42, deduped: false });
    addVersionMock.mockReset().mockResolvedValue({ id: "dsv_6" } as DatasetVersion);
    saveTransformRecipeMock.mockReset().mockResolvedValue(undefined);
    getFormatMock.mockReset().mockReturnValue({ duckdbReader: () => "read_parquet('x')" });
    profileTableSqlMock.mockReset().mockRejectedValue(new Error("profiling blew up"));
    putCachedProfileMock.mockReset();

    const engine = makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[1]] };
        if (sql.includes("LIMIT 0")) return { columns: [], rowCount: 0, rows: [] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });

    const result = await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: pipeline([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id"] } }]),
      engine,
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });

    expect(result.ok).toBe(true);
    expect(putCachedProfileMock).not.toHaveBeenCalled();
  });

  it("skips profiling entirely when the output format has no duckdbReader", async () => {
    putBlobMock.mockReset().mockResolvedValue({ hash: "sha256-def", opfsKey: "k2", size: 10, deduped: true });
    addVersionMock.mockReset().mockResolvedValue({ id: "dsv_7" } as DatasetVersion);
    saveTransformRecipeMock.mockReset().mockResolvedValue(undefined);
    getFormatMock.mockReset().mockReturnValue(undefined);
    profileTableSqlMock.mockReset();
    putCachedProfileMock.mockReset();

    await applyRecipe({
      projectId: "proj1",
      datasetId: "ds1",
      pipeline: pipeline([{ id: "s1", transformId: "cast-type", enabled: true, params: { columns: {} } }]),
      engine: makeEngine(),
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => makeDf(),
    });

    expect(profileTableSqlMock).not.toHaveBeenCalled();
    expect(putCachedProfileMock).not.toHaveBeenCalled();
  });
});

describe("applyRecipe: display formats", () => {
  const countingEngine = (largest: number) =>
    makeEngine({
      query: vi.fn(async (sql: string): Promise<EngineQueryResult> => {
        if (sql.includes("max(abs(")) return { columns: [], rowCount: 1, rows: [[largest]] };
        if (sql.includes("count(*)")) return { columns: [], rowCount: 1, rows: [[2]] };
        if (sql.includes("LIMIT 0")) return { columns: [{ name: "id", type: "Int64" }, { name: "rate", type: "Float64" }], rowCount: 0, rows: [] };
        return { columns: [], rowCount: 0, rows: [] };
      }),
    });
  const keepIdRate: PipelineStep = { id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id", "rate"] } };
  const setup = () => {
    putBlobMock.mockReset().mockResolvedValue({ hash: "sha256-abc", opfsKey: "k1", size: 42, deduped: false });
    addVersionMock.mockReset().mockResolvedValue({ id: "dsv_1" } as DatasetVersion);
    saveTransformRecipeMock.mockReset().mockResolvedValue({ assetId: "recipe-1", recipeHash: "sha256-r" });
    getFormatMock.mockReset().mockReturnValue({ duckdbReader: (name: string) => `read_parquet('${name}')` });
    datasetsFixture = { ds1: { currentVersionId: "dsv_0" } };
    versionsFixture = {};
  };
  const apply = (steps: PipelineStep[], engine: EngineHandle, extra: Record<string, unknown> = {}) =>
    applyRecipe({ projectId: "proj1", datasetId: "ds1", pipeline: pipeline(steps), engine, baseTableSql: "read_csv_auto('f.csv')", loadBaseDataFrame: async () => makeDf(), ...extra });

  it("saves a Format step with the new version even though the recipe ran as SQL, with no table in memory", async () => {
    setup();
    await apply([keepIdRate, { id: "s2", transformId: "format-column", enabled: true, params: { column: "rate", formatKind: "currency", currencySymbol: "€" } }], countingEngine(1));
    const [, input] = addVersionMock.mock.calls[0];
    expect(input.columnFormats).toEqual({ rate: { kind: "currency", currencySymbol: "€", decimalPlaces: 2, thousandsSeparator: true } });
  });

  it("decides a percentage from the finished file: a column holding 26.5 is saved as already-percent", async () => {
    setup();
    await apply([keepIdRate, { id: "s2", transformId: "format-column", enabled: true, params: { column: "rate", formatKind: "percentage" } }], countingEngine(74));
    const [, input] = addVersionMock.mock.calls[0];
    expect(input.columnFormats.rate).toMatchObject({ kind: "percentage", percentageAlreadyScaled: true });
  });

  it("keeps the formats the base version already had for columns that are still there", async () => {
    setup();
    versionsFixture = { dsv_0: { columnFormats: { rate: { kind: "percentage", percentageAlreadyScaled: true }, gone: { kind: "currency" } } } };
    await apply([keepIdRate], countingEngine(1), { baseVersionId: "dsv_0" });
    const [, input] = addVersionMock.mock.calls[0];
    expect(Object.keys(input.columnFormats)).toEqual(["rate"]);
  });

  it("saves no formats when nothing is formatted", async () => {
    setup();
    await apply([{ id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id"] } }], countingEngine(1));
    const [, input] = addVersionMock.mock.calls[0];
    expect(input.columnFormats).toEqual({});
  });

  it("a Format step no longer stops the recipe from running as SQL", async () => {
    setup();
    const result = await executeRecipe({
      pipeline: pipeline([keepIdRate, { id: "s2", transformId: "format-column", enabled: true, params: { column: "rate", formatKind: "percentage" } }]),
      engine: countingEngine(1),
      baseTableSql: "read_csv_auto('f.csv')",
      loadBaseDataFrame: async () => {
        throw new Error("the JavaScript path must not run");
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.folding).toEqual({ totalSteps: 2, foldedCount: 2, blockedAtStepId: null });
  });
});
