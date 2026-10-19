import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  PYTHON_RUNTIME,
  generatePrepFlowPython,
  PREPFLOW_REMOTE_RESULT_MARKER,
} from "../../lib/ml/preprocessing/pythonCodeGenerator";
import { dfToRecords, type DataFrame } from "../../lib/ml/preprocessing/types";
import { runStepOnMainThread } from "../../lib/ml/preprocessing/graph/graphRunner";
import { imputeStatistic } from "../../lib/ml/preprocessing/transforms/cleaning/imputeStatistic";
import { trimWhitespace } from "../../lib/ml/preprocessing/transforms/text/trimWhitespace";
import type { PrepFlowNode } from "../../lib/ml/preprocessing/graph/types";

const executable = process.env.DLWAY_PREPFLOW_PYTHON;
describe.skipIf(!executable)("real exported Python imputation", () => {
  it.each([
    { strategy: "median", columns: ["x"] },
    { columnStrategies: { x: "mean", city: "mode" } },
  ])(
    "matches JavaScript in a generated multi-step workflow: %j",
    async (params) => {
      const input: DataFrame = {
        rowCount: 5,
        columns: [
          { name: "x", type: "float64", values: [10, 30, 999, null, null] },
          {
            name: "city",
            type: "string",
            values: [" B ", " A ", " X ", null, " "],
          },
          {
            name: "split",
            type: "string",
            values: ["train", "train", "test", "test", "test"],
          },
        ],
      };
      const trimParams = { columns: ["city"], mode: "both" };
      const first = await runStepOnMainThread(trimWhitespace, trimParams, [
        input,
      ]);
      const expected = await runStepOnMainThread(imputeStatistic, params, [
        first!.df,
      ]);
      const nodes: PrepFlowNode[] = [
        {
          id: "source",
          position: { x: 0, y: 0 },
          data: {
            kind: "source",
            datasetId: "fixture",
            datasetName: "Example",
          },
        },
        {
          id: "trim",
          position: { x: 250, y: 0 },
          data: {
            kind: "step",
            transformId: "trim-whitespace",
            params: trimParams,
            enabled: true,
            status: "configured",
          },
        },
        {
          id: "fill",
          position: { x: 500, y: 0 },
          data: {
            kind: "step",
            transformId: "impute-statistic",
            params,
            enabled: true,
            status: "configured",
          },
        },
      ];
      const generated = generatePrepFlowPython(
        nodes,
        [
          { id: "a", source: "source", target: "trim" },
          { id: "b", source: "trim", target: "fill" },
        ],
        { source: { status: "ok", df: input, log: [] } },
      );
      // Run the actual emitted graph executor without the network package bootstrap.
      const graphExecutor = generated.code.slice(
        generated.code.indexOf("if 'DLWAY_SOURCE_ROWS' not in globals():"),
      );
      const result = spawnSync(
        executable!,
        [
          "-c",
          PYTHON_RUNTIME +
            "\n" +
            generated.executionPreamble +
            "\n" +
            graphExecutor,
        ],
        { encoding: "utf8", timeout: 30000 },
      );
      expect(result.status, result.stderr).toBe(0);
      const encoded = result.stdout
        .split(PREPFLOW_REMOTE_RESULT_MARKER)
        .at(-1)!
        .trim();
      const payload = JSON.parse(
        Buffer.from(encoded, "base64").toString("utf8"),
      );
      expect(payload.fill.records).toEqual(dfToRecords(expected!.df));
    },
  );
  it("matches JavaScript for mixed per-column methods, training rows, mode ties and unchanged whitespace", async () => {
    const df: DataFrame = {
      rowCount: 5,
      columns: [
        { name: "x", type: "float64", values: [10, 30, 999, null, null] },
        { name: "city", type: "string", values: ["B", "A", "X", null, " "] },
        {
          name: "flag",
          type: "boolean",
          values: [false, true, true, null, false],
        },
        {
          name: "split",
          type: "string",
          values: ["train", "train", "test", "test", "test"],
        },
      ],
    };
    const params = {
      columnStrategies: {
        x: "median" as const,
        city: "mode" as const,
        flag: "mode" as const,
      },
    };
    const expected = await runStepOnMainThread(imputeStatistic, params, [df]);
    const python =
      PYTHON_RUNTIME +
      `\nframe = pd.DataFrame(json.loads(${JSON.stringify(JSON.stringify(dfToRecords(df)))}))\nresult, _ = _apply_step('impute-statistic', [frame], json.loads(${JSON.stringify(JSON.stringify(params))}), [])\nprint(json.dumps(result.astype(object).where(pd.notna(result), None).to_dict(orient='records'), default=str))\n`;
    const result = spawnSync(executable!, ["-c", python], {
      encoding: "utf8",
      timeout: 30000,
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout.trim().split("\n").at(-1)!)).toEqual(
      dfToRecords(expected!.df),
    );
  });
});
