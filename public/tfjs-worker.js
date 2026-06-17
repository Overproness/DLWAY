// TF.js Web Worker — loads TensorFlow.js from CDN, TypeScript transpiler,
// sets up WebGPU/WebGL/WASM backend, and runs user code.

let tfReady = false;
let tsReady = false;
let backendName = "cpu";
let activeRunId = null;
let resourceInterval = null;

// ── Resource stats reporting ───────────────────────────────────────────────
function startResourceReporting(id) {
  stopResourceReporting();
  resourceInterval = setInterval(() => {
    if (typeof tf !== "undefined") {
      try {
        const mem = tf.memory();
        self.postMessage({
          type: "resource-stats",
          id,
          data: {
            numTensors: mem.numTensors,
            numBytes: mem.numBytes,
            numDataBuffers: mem.numDataBuffers,
            numBytesInGPU: mem.numBytesInGPU || 0,
            numBytesInGPUAllocated: mem.numBytesInGPUAllocated || 0,
            numBytesInGPUFree: mem.numBytesInGPUFree || 0,
            backend: tf.getBackend(),
            unreliable: mem.unreliable || false,
          },
        });
      } catch (e) {
        // ignore
      }
    }
  }, 1000);
}

function stopResourceReporting() {
  if (resourceInterval) {
    clearInterval(resourceInterval);
    resourceInterval = null;
  }
}

// ── Intercept console in the worker scope ──────────────────────────────────
const originalConsole = {
  log: self.console.log.bind(self.console),
  error: self.console.error.bind(self.console),
  warn: self.console.warn.bind(self.console),
  info: self.console.info.bind(self.console),
};

function postOutput(text, level = "log") {
  self.postMessage({ type: "output", text: String(text), level, id: activeRunId });
}

// Override global console so TF.js internal calls (model.summary, fit progress) are captured
self.console = {
  log: (...args) => {
    const text = args.map(a => (typeof a === "object" ? JSON.stringify(a, null, 2) : String(a))).join(" ");
    self.postMessage({ type: "output", text, id: activeRunId });
    originalConsole.log(...args);
  },
  error: (...args) => {
    const text = "[error] " + args.map(String).join(" ");
    self.postMessage({ type: "output", text, id: activeRunId, level: "error" });
    originalConsole.error(...args);
  },
  warn: (...args) => {
    const text = "[warn] " + args.map(String).join(" ");
    self.postMessage({ type: "output", text, id: activeRunId, level: "warn" });
    originalConsole.warn(...args);
  },
  info: (...args) => {
    const text = "[info] " + args.map(String).join(" ");
    self.postMessage({ type: "output", text, id: activeRunId, level: "info" });
    originalConsole.info(...args);
  },
  group: (...args) => self.console.log(...args),
  groupEnd: () => {},
  time: (label) => self.console.log(`timer: ${label}`),
  timeEnd: (label) => self.console.log(`timer end: ${label}`),
  table: (data) => self.console.log(JSON.stringify(data, null, 2)),
};

// ── Load dependencies ──────────────────────────────────────────────────────
const TFJS_VERSION = "4.22.0";

async function init() {
  try {
    self.postMessage({ type: "status", text: "Loading TensorFlow.js…" });
    importScripts(`https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@${TFJS_VERSION}/dist/tf.min.js`);
    self.postMessage({ type: "status", text: "TensorFlow.js loaded. Setting up backend…" });

    // Try WebGPU → WebGL → WASM → CPU
    let backendSet = false;

    // The core tf.min.js bundle only ships the webgl/cpu backends. WebGPU lives
    // in a separate package that must be loaded to register the backend —
    // otherwise tf.setBackend("webgpu") throws "not found in registry" even on
    // browsers with full WebGPU support.
    if (typeof navigator !== "undefined" && navigator.gpu) {
      try {
        // Verify a real adapter is available before pulling in the backend.
        const adapter = await navigator.gpu.requestAdapter({
          powerPreference: "high-performance",
        });
        if (!adapter) throw new Error("navigator.gpu present but no GPU adapter available");

        importScripts(`https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-webgpu@${TFJS_VERSION}/dist/tf-backend-webgpu.min.js`);
        const ok = await tf.setBackend("webgpu");
        if (!ok) throw new Error("WebGPU backend failed to initialize");
        await tf.ready();
        backendName = "webgpu";
        backendSet = true;
        let info = adapter.info || {};
        try {
          if ((!info || Object.keys(info).length === 0) && adapter.requestAdapterInfo) {
            info = await adapter.requestAdapterInfo();
          }
        } catch (infoError) {
          originalConsole.warn("Unable to read WebGPU adapter info:", infoError);
        }
        const gpuDesc = [info.vendor, info.architecture].filter(Boolean).join(" / ");
        self.postMessage({
          type: "output",
          text: `✓ WebGPU backend initialized — GPU acceleration active${gpuDesc ? ` (${gpuDesc})` : ""}`,
          level: "info",
        });
      } catch (e) {
        originalConsole.warn("WebGPU unavailable:", e);
        self.postMessage({
          type: "output",
          text: `[warn] WebGPU initialization failed (${e && e.message ? e.message : e}) — falling back to WebGL.`,
          level: "warn",
        });
      }
    } else {
      self.postMessage({
        type: "output",
        text: [
          "┌─ WebGPU Not Available ──────────────────────────────────────┐",
          "│ Your browser does not expose WebGPU to Web Workers.         │",
          "│ DLWAY runs training in a Worker, so main-window WebGPU alone│",
          "│ is not enough for GPU acceleration in the Studio terminal.  │",
          "│  Chrome/Edge 113+: enabled by default; older versions:      │",
          "│    chrome://flags/#enable-unsafe-webgpu                      │",
          "│  Firefox:      about:config → dom.webgpu.enabled = true     │",
          "│  Safari 18+:   Develop → Feature Flags → WebGPU             │",
          "│ Falling back to next available backend.                     │",
          "└──────────────────────────────────────────────────────────────┘"
        ].join("\n"),
        level: "warn"
      });
    }

    if (!backendSet) {
      try {
        const ok = await tf.setBackend("webgl");
        if (!ok) throw new Error("WebGL backend failed to initialize");
        await tf.ready();
        backendName = "webgl";
        backendSet = true;
        self.postMessage({ type: "output", text: "⚠ WebGPU not available — using WebGL backend", level: "warn" });
      } catch (e) {
        originalConsole.warn("WebGL unavailable:", e);
      }
    }

    if (!backendSet) {
      try {
        // The WASM backend is also a separate package; load + point it at its .wasm binaries.
        importScripts(`https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@${TFJS_VERSION}/dist/tf-backend-wasm.min.js`);
        tf.wasm.setWasmPaths(`https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@${TFJS_VERSION}/dist/`);
        const ok = await tf.setBackend("wasm");
        if (!ok) throw new Error("WASM backend failed to initialize");
        await tf.ready();
        backendName = "wasm";
        backendSet = true;
        self.postMessage({ type: "output", text: "⚠ WebGL not available — using WASM backend", level: "warn" });
      } catch (e) {
        originalConsole.warn("WASM unavailable:", e);
      }
    }

    if (!backendSet) {
      await tf.setBackend("cpu");
      await tf.ready();
      backendName = "cpu";
      self.postMessage({ type: "output", text: "⚠ Using CPU backend (no GPU acceleration)", level: "warn" });
    }

    tfReady = true;
    self.postMessage({ type: "output", text: `TensorFlow.js ${tf.version.tfjs} ready. Backend: ${tf.getBackend()}`, level: "info" });

    // Load TypeScript transpiler
    self.postMessage({ type: "status", text: "Loading TypeScript compiler…" });
    try {
      importScripts("https://cdn.jsdelivr.net/npm/typescript@5.4.5/lib/typescript.js");
      tsReady = true;
      self.postMessage({ type: "status", text: "TypeScript compiler ready." });
    } catch (e) {
      self.postMessage({ type: "status", text: "TypeScript compiler unavailable (JS only)." });
    }

    self.postMessage({ type: "ready" });
  } catch (err) {
    self.postMessage({ type: "error", text: "Failed to initialize worker: " + String(err) });
    self.postMessage({ type: "init-error" });
  }
}

// ── Run user code ──────────────────────────────────────────────────────────
async function runUserCode(code, id, isTypeScript, filename) {
  activeRunId = id;
  startResourceReporting(id);

  let jsCode = code;

  // Transpile TypeScript if needed
  if (isTypeScript && tsReady && typeof ts !== "undefined") {
    try {
      const result = ts.transpileModule(code, {
        compilerOptions: {
          target: ts.ScriptTarget.ES2020,
          module: ts.ModuleKind.None,
          experimentalDecorators: true,
          emitDecoratorMetadata: false,
          strict: false,
        },
        fileName: filename || "script.ts",
      });
      jsCode = result.outputText;
    } catch (e) {
      self.postMessage({ type: "output", text: `TypeScript error: ${e.message}`, id, level: "error" });
      self.postMessage({ type: "done", id });
      activeRunId = null;
      return;
    }
  }

  // Rewrite ES module imports to work in eval context
  // NOTE: We do NOT strip generic require() calls — the bundled code provides its own require function
  jsCode = jsCode
    .replace(/(?:const|let|var)\s+(\w+)\s*=\s*require\(['"](?:@tensorflow\/tfjs|@tensorflow\/tfjs-core)['"]\)\s*;?/gm, "$1 = globalThis.tf;")
    .replace(/import\s+\*\s+as\s+(\w+)\s+from\s+['"]@tensorflow\/tfjs['"]/g, "const $1 = tf;")
    .replace(/import\s+\*\s+as\s+(\w+)\s+from\s+['"]@tensorflow\/tfjs-core['"]/g, "const $1 = tf;")
    .replace(/import\s+\{([^}]+)\}\s+from\s+['"]@tensorflow\/tfjs['"]/g, (_, imports) => {
      const names = imports.split(",").map(s => s.trim());
      return names.map(n => {
        const parts = n.split(/\s+as\s+/);
        return `const ${parts[1] || parts[0]} = tf.${parts[0].trim()};`;
      }).join("\n");
    })
    .replace(/import\s+.*?\s+from\s+['"][^'"]+['"]\s*;?/g, "// import removed (not available in worker sandbox)")
    .replace(/export\s+(default\s+)?/g, "");

  const wrapped = jsCode;

  try {
    const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
    const fn = new AsyncFunction(
      "console", "tf", "process", "__filename", "__dirname", "module", "exports",
      wrapped
    );
    const moduleStub = { exports: {} };
    await fn(
      self.console,
      typeof tf !== "undefined" ? tf : undefined,
      { env: { NODE_ENV: "development" }, argv: ["node", filename || "script.js"], exit: () => {} },
      filename || "script.js",
      "/workspace",
      moduleStub,
      moduleStub.exports
    );
    self.postMessage({ type: "done", id });
  } catch (e) {
    self.postMessage({ type: "output", text: String(e), id, level: "error" });
    self.postMessage({ type: "done", id });
  } finally {
    stopResourceReporting();
    activeRunId = null;
  }
}

// ── Message handler ────────────────────────────────────────────────────────
self.onmessage = async (e) => {
  const { type, code, id, isTypeScript, filename } = e.data;

  if (type === "run") {
    if (!tfReady) {
      self.postMessage({ type: "output", text: "Worker not ready yet — please wait…", id, level: "warn" });
      self.postMessage({ type: "done", id });
      return;
    }
    await runUserCode(code, id, isTypeScript, filename);
  }
};

// Start init immediately
init();
