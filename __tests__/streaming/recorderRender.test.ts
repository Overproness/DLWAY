// The recorder and lab screens drawn once on the server: a screen that throws while it first renders (a missing store, a browser-only
// call in the wrong place) is caught here without a browser. Nothing that needs a canvas or a port runs.
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SetupForm } from "../../components/studio/recorder/SetupForm";
import { RecorderScreen } from "../../components/studio/recorder/RecorderScreen";
import { RecoverList } from "../../components/studio/recorder/RecoverList";
import { LiveDevicePanel } from "../../components/studio/datahub/wizard/LiveDevicePanel";
import { LinePlot } from "../../components/studio/signal/LinePlot";
import { Heatmap, ramp } from "../../components/studio/signal/Heatmap";
import { plottedChannels } from "../../components/studio/recorder/Scope";
import { CaptureDeviceForm } from "../../components/studio/pipelines/editor/config/CaptureDeviceForm";
import { DEFAULT_CAPTURE_DEVICE_CONFIG } from "../../lib/pipelines/adapters/captureDeviceAdapter";

describe("the setup form", () => {
  const html = renderToStaticMarkup(createElement(SetupForm));
  it("offers the three sources and says the readings stay in the browser", () => {
    for (const text of ["USB board", "Simulated board", "WebSocket", "Readings stay in this browser"]) expect(html).toContain(text);
  });
  it("has the baud rate, the dataset name, the labels and a start button", () => {
    for (const text of ["Baud rate", "115,200", "Dataset name", "Labels to press while recording", "Choose the board and start", "How the readings are read"]) expect(html).toContain(text);
  });
  it("says why USB cannot be used where there is no browser support", () => {
    expect(html).toContain("USB serial needs a browser");
  });
});

describe("the other screens", () => {
  it("the live screen draws nothing until a recording exists", () => {
    expect(renderToStaticMarkup(createElement(RecorderScreen))).toBe("");
  });
  it("the recover list is empty when nothing was left behind", () => {
    expect(renderToStaticMarkup(createElement(RecoverList))).toBe("");
  });
  it("the Add data panel offers the recorder, the camera and the raw capture", () => {
    const html = renderToStaticMarkup(createElement(LiveDevicePanel, { registerBeforeLeave: () => {}, onSaved: () => {} }));
    for (const text of ["Record from a sensor", "Set up a recording", "Camera and image steps", "Open the camera", "Open Image Lab", "Raw capture"]) expect(html).toContain(text);
  });
  it("the plots draw a canvas", () => {
    expect(renderToStaticMarkup(createElement(LinePlot, { series: [] }))).toContain("<canvas");
    expect(renderToStaticMarkup(createElement(Heatmap, { frames: [], frequencies: new Float64Array(0), times: new Float64Array(0) }))).toContain("<canvas");
  });
  it("the pipeline step's form offers the sources and the settings", () => {
    const html = renderToStaticMarkup(createElement(CaptureDeviceForm, { config: { ...DEFAULT_CAPTURE_DEVICE_CONFIG, projectId: "p" }, update: () => {} }));
    for (const text of ["A USB board", "The simulated board", "Choose board", "Baud rate", "Record for (seconds)", "Session name", "Add each run as a new session"]) expect(html).toContain(text);
  });
});

describe("small helpers of the screens", () => {
  it("the plot leaves out the board's clock and the channels switched off", () => {
    expect(plottedChannels(["ms", "ax", "ay", "az"], "ms", new Set(["ay"]))).toEqual(["ax", "az"]);
    expect(plottedChannels(["ax"], undefined, new Set())).toEqual(["ax"]);
  });
  it("the colour ramp runs from dark to bright and stays in range", () => {
    expect(ramp(0)).toEqual([4, 3, 23]);
    expect(ramp(1)).toEqual([252, 255, 164]);
    const mid = ramp(0.5);
    expect(mid.every((v) => v >= 0 && v <= 255)).toBe(true);
    expect(ramp(-3)).toEqual(ramp(0));
    expect(ramp(9)).toEqual(ramp(1));
  });
});
