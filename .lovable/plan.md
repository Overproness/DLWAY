
# Plan: Fix `require is not defined` Once and For All

## Root Cause

When you run `node src/train.js`, the code contains `require('@tensorflow/tfjs')`, so it routes to `runTFJSCode` which sends the code to the **TF.js Web Worker**. The worker runs in a completely isolated context -- it has NO access to `fileContents` from the editor. 

The worker handles `require('@tensorflow/tfjs')` via regex replacement (replacing it with `globalThis.tf`), but `require('./model')` and `require('./data')` are **not handled** -- the worker has no file system. So they hit the browser's actual `require` which doesn't exist, hence `ReferenceError: require is not defined`.

## The Fix: Bundle Modules Before Sending to Worker

Before sending code to the worker, resolve all `require('./...')` calls on the main thread by **inlining** the required module code. This is essentially a mini-bundler.

### How it works

In `runTFJSCode` (CodeEditor.tsx), before calling `tfjsRunCode(fullCode, ...)`:

1. Scan the code for `require('./model')`, `require('./data')`, etc.
2. Look up each path in `fileContents` (with extension resolution)
3. Wrap each module's code in a factory function
4. Prepend a mini module registry + `require` function to the code
5. Send the bundled code to the worker

```
// Before (sent to worker as-is -- worker can't resolve these):
const tf = require('@tensorflow/tfjs');
const { createModel } = require('./model');

// After bundling (all modules inlined):
const __modules = {};
const __moduleCache = {};
function require(id) {
  if (id === '@tensorflow/tfjs' || id === '@tensorflow/tfjs-core') return globalThis.tf;
  if (__moduleCache[id]) return __moduleCache[id].exports;
  const mod = { exports: {} };
  __moduleCache[id] = mod;
  __modules[id](mod, mod.exports, require);
  return mod.exports;
}
__modules['./model'] = function(module, exports, require) {
  // ... inlined content of src/model.js ...
};
__modules['./data'] = function(module, exports, require) {
  // ... inlined content of src/data.js ...
};

// --- entry point ---
const tf = require('@tensorflow/tfjs');
const { createModel } = require('./model');
...
```

### Worker-side change

Update the worker's regex replacements to **not strip** `require` calls (since our bundled code provides its own `require` function). Specifically, remove the catch-all regex that strips non-TF requires, and let the bundled `require` handle everything.

### Changes

| File | Change |
|---|---|
| `src/components/studio/CodeEditor.tsx` | Add `bundleForWorker(code, filename, fileContents)` function that resolves all relative requires into a self-contained bundle. Call it in `runTFJSCode` before sending to worker. |
| `public/tfjs-worker.js` | Update regex replacements: keep TF.js-specific ones, but stop stripping generic `require` calls since the bundled code provides its own `require`. |

### The bundler function (new, in CodeEditor.tsx)

```typescript
function bundleForWorker(
  entryCode: string,
  entryFile: string,
  allFiles: Record<string, string>
): string {
  const resolved = new Map<string, string>(); // moduleId -> code
  
  function resolveModule(moduleId: string, fromFile: string): string | null {
    const dir = fromFile.includes("/") 
      ? fromFile.substring(0, fromFile.lastIndexOf("/")) 
      : "";
    const rawPath = moduleId.replace(/^\.\//, "").replace(/^\.\.\//, "../");
    const base = dir ? `${dir}/${rawPath}` : rawPath;
    const candidates = [base, `${base}.js`, `${base}.ts`, `${base}/index.js`];
    for (const c of candidates) {
      if (allFiles[c]) return c;
    }
    return null;
  }
  
  // Recursively collect all required modules
  function collect(code: string, currentFile: string) {
    const requireRegex = /require\(['"](\.[^'"]+)['"]\)/g;
    let match;
    while ((match = requireRegex.exec(code)) !== null) {
      const modId = match[1];
      if (resolved.has(modId)) continue;
      const resolvedPath = resolveModule(modId, currentFile);
      if (resolvedPath && allFiles[resolvedPath]) {
        resolved.set(modId, allFiles[resolvedPath]);
        collect(allFiles[resolvedPath], resolvedPath); // recurse
      }
    }
  }
  
  collect(entryCode, entryFile);
  
  if (resolved.size === 0) return entryCode; // no local requires
  
  // Build bundled output
  const lines: string[] = [];
  lines.push("// === Auto-bundled modules ===");
  lines.push("const __modules = {};");
  lines.push("const __moduleCache = {};");
  lines.push("const __require = (typeof require !== 'undefined') ? require : function(){};");
  lines.push("function require(id) {");
  lines.push("  if (id === '@tensorflow/tfjs' || id === '@tensorflow/tfjs-core') return globalThis.tf;");
  lines.push("  if (__moduleCache[id]) return __moduleCache[id].exports;");
  lines.push("  if (!__modules[id]) throw new Error('Module not found: ' + id);");
  lines.push("  const mod = { exports: {} };");
  lines.push("  __moduleCache[id] = mod;");
  lines.push("  __modules[id](mod, mod.exports, require);");
  lines.push("  return mod.exports;");
  lines.push("}");
  lines.push("");
  
  for (const [modId, modCode] of resolved) {
    // Strip the module's own require('@tensorflow/tfjs') since our require handles it
    lines.push(`__modules['${modId}'] = function(module, exports, require) {`);
    lines.push(modCode);
    lines.push("};");
    lines.push("");
  }
  
  lines.push("// === Entry point ===");
  lines.push(entryCode);
  
  return lines.join("\n");
}
```

### Worker regex update

Current problematic lines in `tfjs-worker.js`:
```js
.replace(/require\(['"]@tensorflow\/tfjs['"]\)/g, "tf")
```
This only catches bare `require(...)` expressions (not `const tf = require(...)` which is handled above). But there's no handler for `require('./model')` -- the worker just leaves it, and since `require` isn't defined in the worker scope, it crashes.

With our bundler, the code sent to the worker already has its own `require` function defined. So in the worker, we need to:
1. Keep the `const $1 = globalThis.tf` replacement for TF.js requires (avoids TDZ)
2. **Remove** the catch-all `require(...)` → `tf` replacement since it would break our bundled `require`
3. Keep the import/export strippers

### Implementation Order

1. Add `bundleForWorker` function in CodeEditor.tsx
2. Call it in `runTFJSCode` before `tfjsRunCode`  
3. Update worker regex to not clobber non-TF requires
4. Test by navigating to Studio, loading TF template, running `node src/train.js`
