// "Speed on this device": a published page can time its own model on whatever device has opened it. The author turns it on (under App); it is off otherwise. A small
// link in the model's "About" section runs the model ten times on inputs made from its own shape, shows the engine that ran and the first and typical prediction, and
// gives a short code (lib/deploy/share/code.ts) the visitor can send back. It uses nothing but the model already loaded in the page, and sends nothing anywhere: the
// code is what the visitor chooses to copy.

import { fillString, type AppSpec } from "../app/spec";
import { classifyAgent, encodeResultCode, type DeviceResult } from "../share/code";
import { el } from "./dom";
import type { LoadedModel } from "./model";
import { timePredictions } from "./measure";

/** Times a loaded model on this device and describes the device in the two coarse classes the code carries. */
export async function timeOnThisDevice(model: LoadedModel, runs = 10): Promise<DeviceResult> {
  const { firstMs, medianMs } = await timePredictions(model, runs);
  const nav = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { deviceMemory?: number });
  const { device, browser } = classifyAgent(nav?.userAgent ?? "", nav?.maxTouchPoints ?? 0);
  return { device, browser, backend: model.backend, firstMs, medianMs, runs, cores: nav?.hardwareConcurrency ?? 0, memoryGb: nav?.deviceMemory ?? 0 };
}

/** The part of the page that does it: a button, and under it the result and its code once it has run. */
export function speedCheckPanel(model: LoadedModel, spec: AppSpec): HTMLElement {
  const button = el("button", { type: "button", class: "secondary", "data-action": "speed-check" }, spec.strings.speedCheck);
  const out = el("div", { role: "status", "aria-live": "polite", class: "speed-result" });
  button.addEventListener("click", () => {
    void (async () => {
      button.disabled = true;
      out.replaceChildren(el("p", {}, spec.strings.speedRunning));
      try {
        // A model that takes a picture or text is timed on a blank one: the figure is for the model, not for any one input.
        const result = await timeOnThisDevice(model);
        const code = encodeResultCode(result);
        const copy = el("button", { type: "button", class: "secondary", "data-action": "speed-copy" }, spec.strings.speedCopy);
        copy.addEventListener("click", () => {
          void navigator.clipboard?.writeText(code).then(
            () => (copy.textContent = spec.strings.speedCopied),
            () => undefined,
          );
        });
        out.replaceChildren(
          el("p", {}, fillString(spec.strings.speedResult, { backend: result.backend, first: result.firstMs.toFixed(result.firstMs < 10 ? 1 : 0), median: result.medianMs.toFixed(result.medianMs < 10 ? 1 : 0), runs: result.runs })),
          el("p", {}, el("code", { "data-role": "speed-code" }, code)),
          copy,
        );
      } catch (error) {
        out.replaceChildren(el("p", { class: "error" }, fillString(spec.strings.speedFailed, { reason: error instanceof Error ? error.message : String(error) })));
      } finally {
        button.disabled = false;
        button.textContent = spec.strings.speedAgain;
      }
    })();
  });
  return el("div", { class: "speed-check" }, button, out);
}
