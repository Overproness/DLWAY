// Which back end a model runs on, and at which precision: the publisher's choice, over what this visitor's device can do. Pure; the worker asks the browser what it has
// and gives the answer here.

export interface DeviceEnvironment {
  /** The browser has WebGPU and an adapter. */
  gpu: boolean;
  /** The adapter can do 16-bit maths, which the half-precision and 4-bit-with-16-bit files need. */
  fp16: boolean;
}

export interface DeviceChoice {
  device: "webgpu" | "wasm";
  dtype: string;
  /** Said to the visitor when the choice is not what the publisher asked for. */
  note?: string;
}

export interface DeviceRequest {
  task: string;
  device: "auto" | "webgpu" | "wasm";
  dtype: { cpu: string; gpu: string };
}

const needsHalfPrecision = (dtype: string) => dtype === "fp16" || dtype === "q4f16";

/**
 * Automatic means the GPU for a model that writes text, where it is several times quicker and the CPU is slow, when the device has one that can run the file chosen
 * for it; and the CPU for everything else, where a small model is as quick on either and the CPU always works.
 */
export function chooseDevice(request: DeviceRequest, env: DeviceEnvironment): DeviceChoice {
  const cpu: DeviceChoice = { device: "wasm", dtype: request.dtype.cpu };
  if (request.device === "wasm") return cpu;
  const gpuUsable = env.gpu && (env.fp16 || !needsHalfPrecision(request.dtype.gpu));
  if (request.device === "webgpu") {
    if (gpuUsable) return { device: "webgpu", dtype: request.dtype.gpu };
    return { ...cpu, note: !env.gpu ? "This browser has no WebGPU, so the model runs on the processor instead." : "This device's graphics chip cannot do the 16-bit maths the model's file needs, so it runs on the processor instead." };
  }
  return request.task === "text-generation" && gpuUsable ? { device: "webgpu", dtype: request.dtype.gpu } : cpu;
}
