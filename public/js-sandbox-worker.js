/* JS Sandbox Web Worker — executes arbitrary JS/TS code off the main thread */

let timeoutId = null;
const MAX_EXECUTION_TIME = 60000; // 60 seconds

self.onmessage = async (e) => {
  const { type, code, id, filename, hubData, dataHeaders, dataName, fileContents } = e.data;

  if (type !== "run") return;

  // Build a custom console that posts messages back
  const makeConsole = () => ({
    log: (...args) => {
      const text = args.map(v => typeof v === "object" ? JSON.stringify(v, null, 2) : String(v)).join(" ");
      self.postMessage({ type: "output", text, id });
    },
    error: (...args) => {
      self.postMessage({ type: "output", text: "[error] " + args.map(String).join(" "), id });
    },
    warn: (...args) => {
      self.postMessage({ type: "output", text: "[warn] " + args.map(String).join(" "), id });
    },
    info: (...args) => {
      self.postMessage({ type: "output", text: "[info] " + args.map(String).join(" "), id });
    },
    dir: (obj) => {
      self.postMessage({ type: "output", text: JSON.stringify(obj, null, 2), id });
    },
    table: (data) => {
      self.postMessage({ type: "output", text: JSON.stringify(data, null, 2), id });
    },
  });

  const customConsole = makeConsole();

  // Build require() that resolves from fileContents
  function buildRequire(currentFile) {
    return function customRequire(mod) {
      if (mod.startsWith("./") || mod.startsWith("../")) {
        const dir = currentFile.includes("/") ? currentFile.substring(0, currentFile.lastIndexOf("/")) : "";
        const rawPath = mod.replace(/^\.\//, "");
        const base = dir ? dir + "/" + rawPath : rawPath;
        const candidates = [base, base + ".js", base + ".ts", base + "/index.js", rawPath, rawPath + ".js", rawPath + ".ts"];

        for (const path of candidates) {
          if (fileContents && fileContents[path]) {
            try {
              const modExports = {};
              const modModule = { exports: modExports };
              const modFn = new Function("module", "exports", "require", "console", "process",
                fileContents[path]);
              modFn(modModule, modExports, buildRequire(path), customConsole, sandboxProcess);
              return modModule.exports;
            } catch (err) {
              throw new Error("Error in module '" + mod + "' (resolved: " + path + "): " + err);
            }
          }
        }
      }

      if (mod === "@tensorflow/tfjs" || mod === "@tensorflow/tfjs-core") {
        return self.tf || {};
      }

      throw new Error("Cannot require '" + mod + "' in browser sandbox. Use CDN imports for external packages.");
    };
  }

  const sandboxProcess = {
    env: { NODE_ENV: "development" },
    argv: ["node", filename || "script.js"],
    exit: (code) => { throw new Error("process.exit(" + code + ")"); },
    cwd: () => "/workspace",
  };

  // Set a timeout to kill runaway code
  let timedOut = false;
  timeoutId = setTimeout(() => {
    timedOut = true;
    self.postMessage({ type: "error", text: "Execution timed out after 60 seconds", id });
    self.postMessage({ type: "done", id });
  }, MAX_EXECUTION_TIME);

  try {
    // Strip ES module import/export syntax
    const processedCode = code
      .replace(/^import\s+.*?from\s+['"][^'"]+['"]\s*;?\s*$/gm, (m) => "// " + m)
      .replace(/^export\s+(default\s+)?/gm, "");

    const fn = new Function(
      "console", "process", "require", "__filename", "__dirname",
      "setTimeout", "clearTimeout", "setInterval", "clearInterval",
      "Promise", "JSON", "Math", "Date", "Array", "Object", "String", "Number",
      "Boolean", "Error", "Map", "Set", "Symbol", "Proxy", "Reflect",
      "hubData", "dataHeaders", "dataName",
      processedCode
    );

    let result = fn(
      customConsole, sandboxProcess, buildRequire(filename || "script.js"),
      filename || "script.js", "/workspace",
      setTimeout, clearTimeout, setInterval, clearInterval,
      Promise, JSON, Math, Date, Array, Object, String, Number,
      Boolean, Error, Map, Set, Symbol, Proxy, Reflect,
      hubData || [], dataHeaders || [], dataName || ""
    );

    if (result instanceof Promise) {
      result = await result;
    }

    // Used by the preprocessing custom_code step (lib/ml/preprocessing/sandboxBridge.ts) to get
    // back the script's returned rows — other callers of this worker ignore this message type.
    if (result !== undefined) {
      try {
        self.postMessage({ type: "result", data: result, id });
      } catch {
        self.postMessage({ type: "error", text: "Script's return value isn't serializable across the worker boundary.", id });
      }
    }
  } catch (err) {
    if (!timedOut) {
      self.postMessage({ type: "error", text: String(err), id });
    }
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (!timedOut) {
      self.postMessage({ type: "done", id });
    }
  }
};

self.postMessage({ type: "ready" });
