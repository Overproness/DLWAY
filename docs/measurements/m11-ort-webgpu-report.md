# ONNX Runtime on WebGPU, against its WebAssembly engine and TensorFlow.js (M11 Phase 2, decision D3)

29 November 2026. `scripts/ort-webgpu-spike.mjs` on the models `__tests__/live/ortSpikeFixtures.live.test.ts` writes (each as TensorFlow.js files and as the ONNX the Studio's own exporter writes), ONNX Runtime `1.26.0-dev.20260416-b7804b056c` and TensorFlow.js `4.22.0` (the Studio's pins), from jsDelivr, in one page served from localhost. Median of 30 calls after the first; "first" is the first call, with the engine's start. Raw numbers: `m11-ort-webgpu-spike-rtx3050.json` (Edge, which Windows gives the RTX 3050 6 GB) and `m11-ort-webgpu-spike-intel-uhd.json` (Playwright's Chromium, which got the integrated Intel UHD).

## Medians (ms)

| Model | Rows a call | ORT WebAssembly (pages today) | ORT WebGPU | TF.js WebGL | TF.js WebGPU |
|---|---|---|---|---|---|
| table MLP (5,699 weights, 20 inputs), RTX | 1 | **0.0** | 15.8 | 10.4 | 4.0 |
| same, RTX | 32 | **0.1** | 5.3 | 10.5 | 2.4 |
| Simple CNN 28×28 (421,642 weights), RTX | 1 | **1.1** | 6.2 | 15.7 | 6.5 |
| same, RTX | 32 | 22.1 | **12.3** | 16.9 | 16.7 |
| CNN 96×96 RGB (249,413 weights), RTX | 1 | 6.6 | 6.2 | 11.5 | **5.3** |
| same, RTX | 32 | 205.4 | **32.7** | 71.6 | 33.2 |
| table MLP, Intel UHD | 1 | **0.1** | 4.8 | 15.6 | 4.1 |
| Simple CNN 28×28, Intel UHD | 1 | **1.1** | 5.1 | 15.6 | 4.9 |
| same, Intel UHD | 32 | 16.8 | 9.1 | 15.6 | **6.6** |
| CNN 96×96 RGB, Intel UHD | 1 | 8.9 | 9.9 | 11.6 | **8.0** |
| same, Intel UHD | 32 | 381.7 | 37.3 | 93.2 | **36.3** |

First calls: ORT WebGPU 30 to 1,200 ms, ORT WebAssembly 3 to 690 ms, TF.js WebGL 320 to 2,240 ms.

## What it shows

- **The answers agree**: every engine's output is within 6 × 10⁻⁸ of ONNX Runtime WebAssembly's, on both graphics cards.
- **One answer at a time (what a published page does), WebAssembly is fastest or level.** A call to a GPU costs a few milliseconds whatever the model, so for a table model or a small picture model WebAssembly answers in well under 2 ms where WebGPU takes 5 to 16. Only the 96 × 96 picture model is level.
- **Many rows at once, WebGPU is several times faster on picture models**: the 96 × 96 model scores 32 pictures in 33 to 37 ms on WebGPU against 205 to 382 ms on WebAssembly, on either card. On a table model WebAssembly stays faster.
- **TF.js WebGPU is about as fast as ORT WebGPU**; TF.js WebGL is the slowest at one row.
- Not measured: phones (the plan wanted one), Firefox and Safari, larger models (a ResNet-50-sized picture model), and memory.

## Reading for D3

Keeping WebAssembly as what a page uses is right for pages that answer one input at a time, which every target does today: WebGPU would make them slower. WebGPU earns its place only for a picture model scoring many inputs at once (a page that scores a folder or a video, which DLWAY does not build yet). The suggestion, then: offer nothing yet, and offer ONNX Runtime WebGPU as an option for picture models when a batch-scoring page exists. D3 is the person's to decide.

## What was decided (30 November 2026)

The person chose to leave it to each deployment: a **WebGPU** choice, off by default, for TF.js and ONNX Runtime alike, with these numbers shown beside it. A page with it on uses WebGPU only where the browser has it and the model gives its sample answers there (module plan M11 §19). One correction to the plan's sizes: ONNX Runtime's WebGPU build fetches the asyncify engine (23.7 MB with its script), not the jsep files (26 MB).

