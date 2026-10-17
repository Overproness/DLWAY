// `<dlway-model src="https://example.com/my-model/"></dlway-model>`: a published model as an element in someone else's page. The page
// it is placed in needs this one script, nothing else. The element loads TensorFlow.js (under its integrity hash) and the runtime that
// sits beside this script, then draws the model's app from the address in `src` inside a shadow root, so neither page's styles reach the
// other's. The model's files are fetched from `src`, so that host must allow cross-origin reads (GitHub Pages does).

import { ORT_INTEGRITY, ORT_URL, TFJS_INTEGRITY, TFJS_URL } from "../pins";

interface DlwayGlobals {
  tf?: unknown;
  ort?: unknown;
  DLWAY?: { mountApp(root: HTMLElement, options: { base: string; fullPage: boolean }): Promise<unknown> };
}

/** The address this script was loaded from: the runtime is loaded from the same folder. */
const here = typeof document !== "undefined" ? (document.currentScript as HTMLScriptElement | null)?.src ?? "" : "";

function loadScript(src: string, integrity?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    if (integrity) {
      script.integrity = integrity;
      script.crossOrigin = "anonymous";
    }
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(script);
  });
}

const pending = new Map<string, Promise<void>>();
function once(key: string, load: () => Promise<void>): Promise<void> {
  let promise = pending.get(key);
  if (!promise) {
    promise = load();
    pending.set(key, promise);
    promise.catch(() => pending.delete(key));
  }
  return promise;
}

class DlwayModelElement extends HTMLElement {
  private started = false;

  connectedCallback(): void {
    if (this.started) return;
    this.started = true;
    const shadow = this.shadowRoot ?? this.attachShadow({ mode: "open" });
    const host = document.createElement("div");
    shadow.appendChild(host);
    const show = (text: string) => {
      host.textContent = text;
    };
    const src = this.getAttribute("src");
    if (!src) return show("dlway-model needs a src: the address of a published model.");
    show("Loading the model…");
    const globals = globalThis as unknown as DlwayGlobals;
    const base = src.endsWith("/") ? src : `${src}/`;
    void (async () => {
      // The model's library is the one its manifest names: ONNX Runtime for a model that was exported to ONNX, TF.js otherwise.
      const manifest = (await fetch(new URL("dlway.json", new URL(base, document.baseURI)).href)
        .then((response) => response.json())
        .catch(() => null)) as { runtime?: { backend?: string } } | null;
      if (manifest?.runtime?.backend === "onnx") {
        if (!globals.ort) await once("ort", () => loadScript(ORT_URL, ORT_INTEGRITY));
      } else if (!globals.tf) await once("tf", () => loadScript(TFJS_URL, TFJS_INTEGRITY));
      if (!globals.DLWAY) await once("runtime", () => loadScript(new URL("dlway-runtime.js", here).href));
      await globals.DLWAY!.mountApp(host, { base, fullPage: false });
    })().catch((error) => show(`Could not load the model: ${error instanceof Error ? error.message : String(error)}`));
  }
}

if (typeof customElements !== "undefined" && !customElements.get("dlway-model")) customElements.define("dlway-model", DlwayModelElement);
