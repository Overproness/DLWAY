// The probe inside the generated script: with X-ray on, a table model reports one frame per epoch, for every layer, under the names the nodes give; and the run trains to exactly the weights it
// trains to with X-ray off. Real TensorFlow.js training (CPU). Left off for a model it does not apply to.

import { describe, expect, it } from "vitest";
import { generateTFJSCode } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection } from "../../components/studio/builder/BuilderCanvas";
import { TfjsClient } from "../../lib/runtime/tfjsClient";
import { findXray, type XrayFrame } from "../../lib/xray/rules";
import { tfScriptWorkerFactory } from "../helpers/tfNodeWorker";
import { connections, dataset, nodes, preamble } from "../repro/fixture";

async function run(options: { xray: boolean; seed: number }, graphNodes: BuilderNodeData[] = nodes, graphConnections: Connection[] = connections) {
  const code = generateTFJSCode(graphNodes, graphConnections, dataset, { epochs: 4, batchSize: 8, shuffle: true, seed: options.seed, xray: options.xray });
  const client = new TfjsClient({ workerFactory: tfScriptWorkerFactory() });
  client.spawn();
  await client.waitUntilReady();
  const frames: XrayFrame[] = [];
  const epochs: { epoch: number; loss: number }[] = [];
  let weights = "";
  await client.run({ code: preamble + code, captureModelArtifacts: true }, {
    onMetrics: (m) => {
      const payload = m as { kind?: string; epoch: number; loss: number };
      if (payload.kind === "xray") frames.push(m as XrayFrame);
      else if (payload.kind === "epoch") epochs.push({ epoch: payload.epoch, loss: payload.loss });
    },
    onModelArtifact: ({ artifact }) => (weights = (artifact as { weightDataBase64: string }).weightDataBase64),
  });
  client.terminate();
  return { code, frames, epochs, weights };
}

describe("X-ray in the generated script", () => {
  it("reports a frame for every epoch and every layer, under the nodes' names, and finds nothing wrong in a healthy run", async () => {
    const { frames, epochs, code } = await run({ xray: true, seed: 17 });
    expect(code).toContain("const __xray = (() =>");
    expect(code).toContain('__xray.probe(model, xs, ys, "categoricalCrossentropy", epoch, __xraySince)');
    expect(code).toContain("await __xrayNow(epoch + 1);");
    // a run of fewer than five epochs also probes at about a quarter, a half and three quarters of its first epoch
    expect(frames.map((f) => Number(f.epoch.toFixed(2)))).toEqual([0.29, 0.57, 0.86, 1, 2, 3, 4]);
    expect(frames.at(-1)!.steps).toBeGreaterThan(0);
    expect(Object.keys(frames[0].layers)).toEqual(["L_n1", "S_n2", "L_n3"]);
    expect(frames[0].layers.L_n1.act.histogram.length).toBe(30);
    expect(frames[0].inputs).toHaveLength(2);
    expect(frames[1].layers.L_n1.update).toBeGreaterThan(0);
    expect(frames.filter((f) => f.inputs?.length)).toHaveLength(1);
    const graph = { nodes: nodes.map((n) => ({ id: n.id, type: n.type, config: n.config })), connections: connections.map((c) => ({ id: c.id, fromNode: c.fromNode, toNode: c.toNode })) };
    const findings = findXray({ frames, history: epochs.map((e) => ({ epoch: e.epoch, loss: e.loss })), graph, stepsPerEpoch: 6, majorityRate: 0.5, final: true });
    expect(findings.filter((f) => f.severity !== "info").map((f) => f.title)).toEqual([]);
  }, 60000);

  it("trains to the same weights with X-ray on as with it off", async () => {
    const on = await run({ xray: true, seed: 5 });
    const off = await run({ xray: false, seed: 5 });
    expect(on.frames.length).toBeGreaterThan(0);
    expect(off.frames).toEqual([]);
    expect(on.weights).toBe(off.weights);
    expect(on.epochs).toEqual(off.epochs);
  }, 120000);

  it("writes nothing about X-ray when it is off, and a loss for each of two outputs", () => {
    expect(generateTFJSCode(nodes, connections, dataset, { epochs: 2 })).not.toContain("__xray");
    const two: BuilderNodeData[] = [...nodes.filter((n) => n.id !== "out1"), { id: "outA", type: "output", x: 0, y: 0, config: { name: "a", targetColumn: "label", taskType: "classification" } }, { id: "outB", type: "output", x: 0, y: 0, config: { name: "b", targetColumn: "a", taskType: "regression" } }];
    // several outputs are probed with a loss for each
    expect(generateTFJSCode(two, connections, dataset, { epochs: 2, xray: true })).toContain('[{"output":"a","loss":"categoricalCrossentropy"},{"output":"b","loss":"meanSquaredError"}]');
  });
});
