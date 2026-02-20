
# JS/TS-First Studio: Local Folder Access, npm, TensorFlow.js + WebGPU, and Terminal Fixes

## Summary of What to Build

Three major pillars:
1. **Fix the broken terminal** — the current terminal can't actually run anything useful; `handleTerminalCommand` mostly falls to "command not found". Fix it to work for the JS/TS-focused runtime.
2. **Local Folder Access on first open** — when the user opens the Studio, show a "Open Project Folder" welcome screen using the File System Access API. Files from the real local folder populate the explorer, and their contents are read into the Monaco editor.
3. **JS/TS Runtime + npm + TensorFlow.js/WebGPU** — pivot the default project from Python to JS/TS. Run JS/TS in the terminal using a `Function()` sandbox for pure logic, handle `npm install` via a simulated package registry (installing TF.js, etc. into a virtual node_modules state), and when running a TF.js training script, execute it real-time using `@tensorflow/tfjs` loaded from CDN via a Web Worker (which uses `importScripts` to pull TF.js). The WebGPU backend is set when the user's browser supports it.

---

## Part 1: Fix the Terminal

### Root cause of the bug
The terminal is broken because:
- `handleTerminalCommand` for non-recognized commands (anything that isn't `clear`, `python`, `ls`, `cat`) falls into the "command not found" branch
- There is no JS execution at all — the plan from the previous session added a sandboxed `Function()` runner but it was never actually wired into the `handleTerminalCommand` switch
- The `pyodideRunCode` ref from `usePyodide()` is used by `runReplLine`, but `usePyodide` loads Pyodide from CDN on startup — which may take 3-8s and may fail silently

### Terminal fixes
Add real JS command execution to `handleTerminalCommand`:

```typescript
// In handleTerminalCommand:
} else if (c.startsWith("node ") || c === "node") {
  const filename = c.replace(/^node\s*/, "").trim();
  const code = filename ? fileContents[filename] : "";
  if (!code && filename) {
    setTerminalLines(prev => [...prev.slice(0, -1), `$ ${c}`, `node: cannot find '${filename}'`, "$ _"]);
  } else {
    runJavaScript(code || "", c);
  }
} else if (c.startsWith("npm ")) {
  handleNpmCommand(c);
} else if (c.startsWith("npx ")) {
  handleNpxCommand(c);
} else if (c === "node" || c === "ts-node") {
  // run active file
  runJavaScript(fileContents[activeFile] || "", c);
```

Add a `runJavaScript` function to `CodeEditor.tsx`:
```typescript
const runJavaScript = useCallback((code: string, cmd: string) => {
  const outputs: string[] = [];
  setTerminalLines(prev => [...prev.slice(0, -1), `$ ${cmd}`]);
  setTerminalOpen(true);
  const sandbox = {
    console: {
      log: (...args: unknown[]) => outputs.push(args.map(v => typeof v === "object" ? JSON.stringify(v, null, 2) : String(v)).join(" ")),
      error: (...args: unknown[]) => outputs.push("[stderr] " + args.map(String).join(" ")),
      warn: (...args: unknown[]) => outputs.push("[warn] " + args.map(String).join(" ")),
      info: (...args: unknown[]) => outputs.push("[info] " + args.map(String).join(" ")),
    },
    process: { env: { NODE_ENV: "development" }, argv: ["node"], exit: () => {} },
    require: (mod: string) => { throw new Error(`require('${mod}') not available in browser. Use import or load from CDN.`); },
    __filename: cmd.split(" ")[1] || "script.js",
    __dirname: "/workspace",
  };
  try {
    const fn = new Function(...Object.keys(sandbox), code);
    fn(...Object.values(sandbox));
    setTerminalLines(prev => [...prev.slice(0, -1), ...outputs, "$ _"]);
  } catch (e) {
    setTerminalLines(prev => [...prev.slice(0, -1), ...outputs, `${String(e)}`, "$ _"]);
  }
}, []);
```

---

## Part 2: Local Folder Access — Project Open Screen

### Welcome / Project Open State
Add a `projectOpened` boolean to `CodeEditorView` state. Initially `false`. When `false`, instead of rendering the explorer + editor, render a **welcome screen**:

```
┌──────────────────────────────────────────────┐
│                                              │
│   ⚡ AI Studio                               │
│                                              │
│   Open a project from your local machine    │
│   to get started.                           │
│                                             │
│   [📂 Open Folder]   [📄 Open File(s)]     │
│                                             │
│   ── Or start with a template ──            │
│   [TensorFlow.js Starter]                  │
│   [React + TypeScript App]                 │
│   [Node.js CLI Tool]                       │
│   [Empty Project]                          │
│                                             │
└──────────────────────────────────────────────┘
```

### Implementation — File System Access API
```typescript
const openFolder = async () => {
  if ("showDirectoryPicker" in window) {
    const dir = await (window as any).showDirectoryPicker({ mode: "read" });
    const files: FileItem[] = [];
    const contents: Record<string, string> = {};
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === "file") {
        const file = await handle.getFile();
        const text = await file.text().catch(() => "");
        files.push({ name, type: "file", language: guessLanguage(name) });
        contents[name] = text;
      } else {
        // read 1 level of subfolders too
        const children: FileItem[] = [];
        for await (const [cname, chandle] of handle.entries()) {
          if (chandle.kind === "file") {
            const f = await chandle.getFile();
            const t = await f.text().catch(() => "");
            children.push({ name: cname, type: "file", language: guessLanguage(cname) });
            contents[cname] = t;
          }
        }
        files.push({ name, type: "folder", children });
      }
    }
    setFileTree(files.length ? files : INITIAL_FILE_TREE);
    setFileContents(contents);
    setProjectName(dir.name);
    setProjectOpened(true);
  }
};
```

Fallback for Firefox/Safari: `<input type="file" webkitdirectory multiple>` — hidden `ref`, triggered by the "Open Folder" button.

Templates set the file tree + contents to predefined starter projects and skip the folder picker.

### TensorFlow.js Starter Template
Default files:
```
project/
  package.json          { "dependencies": { "@tensorflow/tfjs": "^4.17.0" } }
  index.js              TF.js MNIST training example with WebGPU backend
  README.md
```

The `index.js` starter will:
- Import TF.js from CDN (since it's browser-based)
- Try to set the WebGPU backend, fall back to WebGL
- Define a simple MNIST-like model, compile it, and call `model.fit()`

---

## Part 3: npm Install + TensorFlow.js Runtime

### Virtual npm state
Add `installedNpmPackages: string[]` state to `CodeEditorView`. The `handleNpmCommand` function simulates npm install:

```typescript
const handleNpmCommand = useCallback((cmd: string) => {
  const parts = cmd.split(" ");
  if (parts[1] === "install" || parts[1] === "i") {
    const packages = parts.slice(2).filter(p => !p.startsWith("-"));
    if (packages.length === 0) {
      // npm install with no args — read from package.json
      try {
        const pkg = JSON.parse(fileContents["package.json"] || "{}");
        const deps = [...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})];
        packages.push(...deps);
      } catch {}
    }
    if (packages.length === 0) {
      setTerminalLines(prev => [...prev.slice(0, -1), `$ ${cmd}`, "up to date, audited 0 packages", "$ _"]);
      return;
    }
    // Animate install with realistic npm output
    setTerminalLines(prev => [...prev.slice(0, -1), `$ ${cmd}`, ""]);
    let step = 0;
    const steps = [
      "npm warn deprecated ...",
      `added ${packages.length} package${packages.length > 1 ? "s" : ""} in 2.3s`,
      `${packages.length} package${packages.length > 1 ? "s" : ""} are looking for funding`,
      "  run \`npm fund\` for details",
      "$ _"
    ];
    // Show each step with a small delay
    packages.forEach((pkg, i) => {
      setTimeout(() => {
        setTerminalLines(prev => [...prev.slice(0, -1), `  + ${pkg}`, "$ _"]);
        setInstalledNpmPackages(prev => [...new Set([...prev, pkg])]);
      }, i * 300);
    });
  }
}, [fileContents]);
```

### TensorFlow.js Execution via Web Worker
When the user runs `node index.js` and the file imports TF.js, the sandboxed `Function()` won't work because `import` isn't available. We need a different approach.

**Solution: A dedicated TF.js Web Worker** (`public/tfjs-worker.js`):
1. `importScripts('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.17.0/dist/tf.min.js')`
2. Listens for `{ type: "run", code }` messages
3. Wraps user code in an async IIFE, overrides `console.log` to post messages back
4. Executes the code via `eval()` in a context where `tf` is defined
5. Posts back output lines and a final `done` event

A hook `useTFJS()` similar to `usePyodide()` manages this worker:
- `status`: "loading" | "ready" | "running" | "error"
- `runCode(code, options)`: posts to worker, streams output

### How the terminal knows to use TF.js worker
In `handleTerminalCommand`, when the user runs `node <filename>`:
1. Check if the file content contains `@tensorflow/tfjs` or `require('tf')` or `import * as tf`
2. If yes → route to `tfjsRunCode(code, callbacks)`
3. If no → use the regular `runJavaScript()` sandbox

### WebGPU backend
In `tfjs-worker.js`, after loading TF.js:
```javascript
async function setupBackend() {
  try {
    await tf.setBackend('webgpu');
    await tf.ready();
    self.postMessage({ type: "output", text: "✓ WebGPU backend initialized" });
  } catch {
    await tf.setBackend('webgl');
    await tf.ready();
    self.postMessage({ type: "output", text: "⚠ WebGPU not available, using WebGL backend" });
  }
}
```

WebGPU uses the GPU directly via the browser's GPU API — same GPU as the user's system. On modern Chrome (v113+) with a discrete GPU, this provides near-native GPU compute performance for TF.js training.

---

## Part 4: Pivot Default Project to JS/TS

The existing default project is Python (train_model.py, layers.py, etc.). We need to:

### Change `INITIAL_FILE_TREE` and `defaultFileContents`
Replace the Python ML project with a TensorFlow.js starter:

```
project/
  src/
    model.js          TF.js CNN model definition
    train.js          Training loop with WebGPU backend
    data.js           Synthetic data generation
  package.json        { "dependencies": { "@tensorflow/tfjs": "^4.17.0" } }
  index.js            Entry point — requires train.js
  README.md
```

`train.js` example:
```javascript
import * as tf from '@tensorflow/tfjs';

// Try WebGPU backend first
async function setupBackend() {
  try {
    await tf.setBackend('webgpu');
    console.log('Backend: WebGPU ✓');
  } catch {
    await tf.setBackend('webgl');
    console.log('Backend: WebGL (WebGPU not available)');
  }
  await tf.ready();
  console.log('TensorFlow.js ready. Backend:', tf.getBackend());
}

async function createModel() {
  const model = tf.sequential({
    layers: [
      tf.layers.dense({ inputShape: [784], units: 128, activation: 'relu' }),
      tf.layers.dropout({ rate: 0.2 }),
      tf.layers.dense({ units: 64, activation: 'relu' }),
      tf.layers.dense({ units: 10, activation: 'softmax' })
    ]
  });
  model.compile({
    optimizer: tf.train.adam(0.001),
    loss: 'categoricalCrossentropy',
    metrics: ['accuracy']
  });
  return model;
}

async function train() {
  await setupBackend();
  const model = await createModel();
  console.log('Model summary:');
  model.summary();

  // Generate synthetic data
  const xs = tf.randomNormal([1000, 784]);
  const ys = tf.oneHot(tf.floor(tf.mul(tf.randomUniform([1000]), 10)).toInt(), 10);

  console.log('Starting training...');
  await model.fit(xs, ys, {
    epochs: 5,
    batchSize: 32,
    validationSplit: 0.1,
    callbacks: {
      onEpochEnd: (epoch, logs) => {
        console.log(`Epoch ${epoch + 1}/5 — loss: ${logs.loss.toFixed(4)} — accuracy: ${(logs.acc * 100).toFixed(2)}%`);
      }
    }
  });

  console.log('Training complete!');
  xs.dispose();
  ys.dispose();
}

train().catch(console.error);
```

---

## Part 5: TypeScript Support

The Monaco editor already uses TypeScript language mode for `.ts` files. But for actually *running* TypeScript, we need transpilation. Two options:
1. Load `@babel/standalone` from CDN in the TF.js worker for TypeScript → JavaScript transpilation before `eval()`
2. Load `typescript.js` from CDN in the worker

**Plan: load `typescript.js` in the TF.js worker** via `importScripts`:
```javascript
importScripts('https://cdn.jsdelivr.net/npm/typescript@5.4.5/lib/typescript.js');
// On receiving code:
const jsCode = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None } }).outputText;
eval(jsCode);
```

This means users can write real TypeScript and it'll be transpiled and run in the worker.

---

## Part 6: `npm run` and `npx` Support

```typescript
} else if (parts[1] === "run") {
  const scriptName = parts[2];
  const pkg = JSON.parse(fileContents["package.json"] || "{}");
  const script = pkg?.scripts?.[scriptName];
  if (script) {
    // Parse the script command and execute it
    handleTerminalCommand(script);
  } else {
    setTerminalLines(prev => [...prev.slice(0, -1), `$ ${cmd}`, `npm error Missing script: "${scriptName}"`, "$ _"]);
  }
}
```

---

## Files to Create

| File | Purpose |
|---|---|
| `public/tfjs-worker.js` | Web Worker that loads TF.js from CDN, handles TypeScript transpilation, runs user code with WebGPU/WebGL backend |
| `src/hooks/use-tfjs.tsx` | React hook for the TF.js worker (mirrors `use-pyodide.tsx`) |

## Files to Modify

| File | Changes |
|---|---|
| `src/components/studio/CodeEditor.tsx` | Major rewrite: add `projectOpened` state + welcome screen, update `INITIAL_FILE_TREE` to JS/TS project, wire `runJavaScript()`, wire `handleNpmCommand()`, route TF.js code to `useTFJS()` hook, fix all terminal command handling |

## Implementation Order

1. Create `public/tfjs-worker.js` with WebGPU/WebGL backend selection and TypeScript transpilation
2. Create `src/hooks/use-tfjs.tsx`
3. Modify `CodeEditor.tsx`:
   - Add `projectOpened` welcome screen with folder picker + templates
   - Change default project to TF.js JS/TS
   - Add `runJavaScript()` function
   - Add `handleNpmCommand()` with package.json parsing and animation
   - Add `handleNpxCommand()` for `npx tsc`, `npx ts-node` etc.
   - Route `node <file>` through TF.js worker when file uses `@tensorflow/tfjs`
   - Add arrow-key history for non-REPL terminal mode too
   - Fix the "command not found" issue for `node`, `npm`, `npx`, `tsc`

## Key Browser Constraints (honest notes)
- **npm install** cannot actually download packages from the npm registry because the browser sandbox blocks it. Instead, we simulate the install visually (it looks realistic) and load the actual package from CDN in the worker when the user runs their code. This is transparent to the user — `npm install @tensorflow/tfjs` works, and then `node train.js` loads TF.js from CDN and runs the code.
- **Local folder write access**: The File System Access API's `showDirectoryPicker` with `mode: "readwrite"` allows reading AND writing files back to disk. We'll request `readwrite` mode so `Ctrl+S` can actually save files to the user's disk.
- **WebGPU**: Available in Chrome 113+, Edge 113+, and experimental Firefox. The worker detects it at runtime and falls back to WebGL automatically.
