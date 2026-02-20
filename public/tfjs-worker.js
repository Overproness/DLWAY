// TF.js Web Worker — loads TensorFlow.js from CDN, TypeScript transpiler,
// sets up WebGPU/WebGL/WASM backend, and runs user code.

let tfReady = false;
let tsReady = false;
let backendName = "cpu";

// ── Intercept console in the worker scope ──────────────────────────────────
const originalConsole = {
  log: self.console.log.bind(self.console),
  error: self.console.error.bind(self.console),
  warn: self.console.warn.bind(self.console),
  info: self.console.info.bind(self.console),
};

function postOutput(text, level = "log") {
  self.postMessage({ type: "output", text: String(text), level });
}

// ── Load dependencies ──────────────────────────────────────────────────────
async function init() {
  try {
    self.postMessage({ type: "status", text: "Loading TensorFlow.js…" });
    importScripts("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.17.0/dist/tf.min.js");
    self.postMessage({ type: "status", text: "TensorFlow.js loaded. Setting up backend…" });

    // Try WebGPU → WebGL → WASM → CPU
    let backendSet = false;
    if (typeof navigator !== "undefined" && navigator.gpu) {
      try {
        await tf.setBackend("webgpu");
        await tf.ready();
        backendName = "webgpu";
        backendSet = true;
        self.postMessage({ type: "output", text: "✓ WebGPU backend initialized — GPU acceleration active", level: "info" });
      } catch (e) {
        originalConsole.warn("WebGPU unavailable:", e);
      }
    }

    if (!backendSet) {
      try {
        await tf.setBackend("webgl");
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
        await tf.setBackend("wasm");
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
  // Intercept console for this run
  const outputs = [];
  const patchedConsole = {
    log: (...args) => {
      const text = args.map(a => (typeof a === "object" ? JSON.stringify(a, null, 2) : String(a))).join(" ");
      outputs.push(text);
      self.postMessage({ type: "output", text, id });
    },
    error: (...args) => {
      const text = "[error] " + args.map(String).join(" ");
      outputs.push(text);
      self.postMessage({ type: "output", text, id, level: "error" });
    },
    warn: (...args) => {
      const text = "[warn] " + args.map(String).join(" ");
      outputs.push(text);
      self.postMessage({ type: "output", text, id, level: "warn" });
    },
    info: (...args) => {
      const text = "[info] " + args.map(String).join(" ");
      outputs.push(text);
      self.postMessage({ type: "output", text, id, level: "info" });
    },
    group: (...args) => patchedConsole.log(...args),
    groupEnd: () => {},
    time: (label) => patchedConsole.log(`timer: ${label}`),
    timeEnd: (label) => patchedConsole.log(`timer end: ${label}`),
    table: (data) => patchedConsole.log(JSON.stringify(data, null, 2)),
  };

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
      return;
    }
  }

  // Rewrite ES module imports to work in eval context
  // import * as tf from '@tensorflow/tfjs' → tf is already available globally
  jsCode = jsCode
    // Fix: const tf = require('@tensorflow/tfjs') → const tf = tf (TDZ bug) → const tf = globalThis.tf
    .replace(/(?:const|let|var)\s+(\w+)\s*=\s*require\(['"](?:@tensorflow\/tfjs|@tensorflow\/tfjs-core)['"]\)\s*;?/gm, "const $1 = (typeof tf !== 'undefined' ? tf : globalThis.tf);")
    .replace(/import\s+\*\s+as\s+(\w+)\s+from\s+['"]@tensorflow\/tfjs['"]/g, "const $1 = tf;")
    .replace(/import\s+\*\s+as\s+(\w+)\s+from\s+['"]@tensorflow\/tfjs-core['"]/g, "const $1 = tf;")
    .replace(/import\s+\{([^}]+)\}\s+from\s+['"]@tensorflow\/tfjs['"]/g, (_, imports) => {
      const names = imports.split(",").map(s => s.trim());
      return names.map(n => {
        const parts = n.split(/\s+as\s+/);
        return `const ${parts[1] || parts[0]} = tf.${parts[0].trim()};`;
      }).join("\n");
    })
    .replace(/require\(['"]@tensorflow\/tfjs['"]\)/g, "tf")
    .replace(/import\s+.*?\s+from\s+['"][^'"]+['"]\s*;?/g, "// import removed (not available in worker sandbox)")
    .replace(/export\s+(default\s+)?/g, "");

  // Wrap in async IIFE so top-level await works
  const wrapped = `
(async function __userScript__() {
  ${jsCode}
})().catch(function(e) { console.error(String(e)); });
`;

  try {
    const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
    const fn = new AsyncFunction(
      "console", "tf", "process", "__filename", "__dirname",
      wrapped
    );
    await fn(
      patchedConsole,
      typeof tf !== "undefined" ? tf : undefined,
      { env: { NODE_ENV: "development" }, argv: ["node", filename || "script.js"], exit: () => {} },
      filename || "script.js",
      "/workspace"
    );
    self.postMessage({ type: "done", id });
  } catch (e) {
    self.postMessage({ type: "output", text: String(e), id, level: "error" });
    self.postMessage({ type: "done", id });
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
