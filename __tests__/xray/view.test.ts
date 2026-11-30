// What the canvas and the Inspector draw from the X-ray: the node of each layer (the weighted one's numbers when a node has several), the gradient on a log scale, the series and the findings.

import { describe, expect, it } from "vitest";
import { worstFor, xrayByNode, xrayFindings } from "../../lib/xray/view";
import type { XrayFrame, XrayLayer } from "../../lib/xray/rules";

const layer = (grad: number | undefined, dead = 0): XrayLayer => ({ class: grad === undefined ? "ReLU" : "Dense", act: { mean: 0, std: 1, min: -1, max: 1, zero: 0, saturated: null, dead, histogram: [1, 2, 3] }, ...(grad === undefined ? {} : { grad, weight: 1, update: 1e-3 }) });

const frame = (epoch: number, scale: number): XrayFrame => ({ kind: "xray", epoch, loss: 0.5, layers: { S_d1: layer(undefined), L_d1: layer(1e-4 * scale), L_d2: layer(1e-2 * scale), L_d3: layer(1 * scale, 0.9) } });

const nodes = [{ id: "in", type: "input", config: {} }, { id: "d1", type: "dense", config: { units: 4 } }, { id: "d2", type: "dense", config: { units: 4 } }, { id: "d3", type: "dense", config: { units: 2, activation: "relu" } }];

describe("the canvas's numbers", () => {
  const byNode = xrayByNode([frame(1, 2), frame(2, 1)], nodes);

  it("places each layer's gradient on a log scale between the smallest and the largest", () => {
    expect([byNode.get("d1")!.level, byNode.get("d2")!.level, byNode.get("d3")!.level]).toEqual([0, 0.5, 1]);
  });

  it("takes the weighted layer's numbers for a node with several, and keeps one value per probe", () => {
    expect(byNode.get("d1")!.grad).toBeCloseTo(1e-4);
    expect(byNode.get("d1")!.series.grad).toHaveLength(2);
    expect(byNode.get("d1")!.histograms.map((h) => h.epoch)).toEqual([1, 2]);
  });

  it("is empty when no probe measured anything", () => {
    expect(xrayByNode([{ kind: "xray", epoch: 1, loss: null, layers: {}, disabled: "x" }], nodes).size).toBe(0);
  });

  it("finds the same things the Run tab does, and says the worst at a node", () => {
    const findings = xrayFindings({ frames: [frame(2, 1), frame(3, 1)] as unknown as Record<string, unknown>[], epochs: [{ epoch: 1, loss: 1 }, { epoch: 2, loss: 0.9 }, { epoch: 3, loss: 0.8 }], nodes, connections: [], batchSize: 16, rows: 160, running: false });
    expect(findings.map((f) => f.id)).toContain("X1:d3");
    expect(worstFor(findings, "d3")).toBe("error");
    expect(worstFor(findings, "d2")).toBeNull();
  });
});
