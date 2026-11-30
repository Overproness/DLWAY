// The Builder side of the portability badge: what the header pill and the layer rail show, and that a real edit sequence through the editor's
// reducer (the one the canvas runs on) flips the verdict at once, with the reason, and undo flips it back.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { editorReducer, initialEditorState } from "@/components/studio/builder/editorState";
import { LayerRail } from "@/components/studio/builder/LayerRail";
import { LAYER_REGISTRY } from "@/components/studio/builder/layerRegistry";
import { PortabilityBadge, portabilityLabel, portabilitySentence } from "@/components/studio/builder/PortabilityBadge";
import { TEMPLATES } from "@/components/studio/builder/templates";
import { portabilityOf } from "@/lib/portable/ir/fromBuilderGraph";
import { isPortableLayerType } from "@/lib/portable/ir/layerSupport";
import { chain, template } from "./graphs";

const badge = (graph: Parameters<typeof portabilityOf>[0]) => renderToStaticMarkup(createElement(PortabilityBadge, { portability: portabilityOf(graph), onSelectNode: () => {} }));

describe("the header pill", () => {
  it("says Portable for a design every layer of which the format carries", () => {
    const p = portabilityOf(template("Simple CNN (MNIST)"));
    expect(portabilityLabel(p)).toBe("Portable");
    const html = badge(template("Simple CNN (MNIST)"));
    expect(html).toContain("Portable");
    expect(html).toContain("aria-label=\"Portable: every layer and setting is in the portable model format");
    expect(html).not.toContain("Browser only");
  });

  it("counts what keeps a design browser-only, and says so in the label a screen reader gets", () => {
    const g = chain(["input", { shape: "4,4,1" }], ["conv3d"], ["conv1d"]);
    const p = portabilityOf(g);
    expect(p.blockers).toHaveLength(2);
    expect(portabilityLabel(p)).toBe("Browser only · 2");
    expect(portabilitySentence(p)).toBe("Browser only: 2 things keep this design from being carried to another runtime.");
    expect(badge(g)).toContain("Browser only · 2");
    expect(portabilitySentence(portabilityOf(chain(["input", { shape: "4" }], ["conv1d"])))).toMatch(/^Browser only: 1 thing keeps this design/);
  });

  it("is browser-only, not portable, for every template but the three the format carries", () => {
    const verdicts = Object.fromEntries(TEMPLATES.map((t) => [t.name, portabilityOf(template(t.name)).portable]));
    expect(verdicts).toEqual({
      "Simple CNN (MNIST)": true,
      "ResNet Block": true,
      "LSTM Text Classifier": false,
      "Transformer Encoder": false,
      "Hugging Face text classifier": false,
      "Head on a text encoder": false,
      "Head on a picture encoder": false,
      "Autoencoder": true,
      "GPT-style Decoder": false,
      "GAN": false,
    });
  });
});

describe("an edit sequence through the editor", () => {
  it("flips the verdict on the edit that adds a Conv1D, names the new layer, and flips back on undo", () => {
    let state = initialEditorState({ nodes: [], connections: [] });
    state = editorReducer(state, { type: "replace", graph: template("Simple CNN (MNIST)") });
    expect(portabilityOf(state.graph).portable).toBe(true);

    state = editorReducer(state, { type: "select", ids: ["t5"] });
    state = editorReducer(state, { type: "add", items: [{ layer: "conv1d", id: "new_lstm", connectionId: "c_new" }], center: { x: 0, y: 0 } });
    const after = portabilityOf(state.graph);
    expect(state.graph.nodes.some((n) => n.id === "new_lstm")).toBe(true);
    expect(after.portable).toBe(false);
    expect(after.blockers.map((b) => b.nodeId)).toEqual(["new_lstm"]);
    expect(after.blockers[0].message).toMatch(/convolution is not in the portable subset/);

    state = editorReducer(state, { type: "undo" });
    expect(portabilityOf(state.graph).portable).toBe(true);
  });

  it("also flips on a settings edit: freezing a layer, or choosing an activation the format does not carry", () => {
    let state = initialEditorState({ nodes: [], connections: [] });
    state = editorReducer(state, { type: "replace", graph: template("Autoencoder") });
    expect(portabilityOf(state.graph).portable).toBe(true);
    const dense = state.graph.nodes.find((n) => n.type === "dense")!;
    const frozen = editorReducer(state, { type: "config", id: dense.id, patch: { trainable: "false" }, at: 1 });
    expect(portabilityOf(frozen.graph).blockers).toMatchObject([{ nodeId: dense.id, code: "frozen-layer" }]);
    const mish = editorReducer(state, { type: "config", id: dense.id, patch: { activation: "mish" }, at: 2 });
    expect(portabilityOf(mish.graph).blockers).toMatchObject([{ nodeId: dense.id, code: "unsupported-setting" }]);
  });
});

describe("the layer rail", () => {
  const rail = () => renderToStaticMarkup(createElement(LayerRail, { disabled: false, onAdd: nothing, onLoadTemplate: nothing, onCollapse: nothing, onQuickAdd: nothing }));
  function nothing() {}

  it("offers a switch for portable layers only, off by default, with the number of layers it leaves", () => {
    const html = rail();
    const portable = LAYER_REGISTRY.filter((l) => isPortableLayerType(l.type)).length;
    expect(html).toContain("Portable layers only");
    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"/);
    expect(html).toContain(`>${portable}<`);
    // Off: a layer the format does not carry is listed (Conv3D is in a category that starts open) next to one it does.
    expect(html).toContain("Conv3D");
    expect(html).toContain("Dense");
  });
});
