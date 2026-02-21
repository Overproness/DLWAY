

# Fix: Training Output Not Reaching Terminal + WebGPU Guidance

## Root Cause

In `public/tfjs-worker.js`, the user code wrapper creates an async IIFE with `.catch()` that **consumes** the returned promise without awaiting it. The outer AsyncFunction completes immediately, firing the `done` message and clearing `activeRunId` before training even starts. All subsequent `console.log` calls fail the `if (activeRunId)` check and never reach the terminal.

## Changes

### 1. Fix the async wrapper in `tfjs-worker.js` (lines 174-178)

**Before:**
```js
(async function __userScript__() {
  ${jsCode}
})().catch(function(e) { console.error(String(e)); });
```

**After:**
```js
await (async function __userScript__() {
  ${jsCode}
})();
```

Adding `await` ensures the outer AsyncFunction waits for the user's training to complete before `done` is posted. Remove `.catch()` since the outer `try/catch` at line 197 already handles errors.

### 2. Always post console messages, even without activeRunId (lines 23-50)

Remove the `if (activeRunId)` guard from `self.console` overrides. Instead, always post output messages. This ensures init-phase messages (backend selection, TF.js version) also reach the terminal when a run is active. Use a fallback `id` of `null` which the main thread can broadcast.

### 3. Add WebGPU guidance messages (lines 65-108)

When WebGPU is unavailable, post a detailed guidance message explaining:
- Why WebGPU isn't available (browser/OS support)
- How to enable it (Chrome flags, browser switch)
- What backend is being used instead and performance implications

**Message content:**
```
WebGPU is not available in this browser.
To enable WebGPU acceleration:
  - Chrome 113+: navigate to chrome://flags/#enable-unsafe-webgpu and enable it
  - Edge 113+: navigate to edge://flags/#enable-unsafe-webgpu and enable it
  - Firefox Nightly: set dom.webgpu.enabled in about:config
  - Safari 18+: Enable in Develop > Feature Flags > WebGPU
Falling back to WebGL (still GPU-accelerated, ~2-5x slower than WebGPU).
```

### 4. Post backend info during init even without a run active

Currently init messages use `self.postMessage` with no `id`, so the main thread broadcasts them to all active callbacks. This works. But the backend fallback warning during user code (from `setupBackend` in the template's `train.js`) uses `console.warn` which requires `activeRunId`. With fix #2, this is resolved.

## Files to Change

| File | Change |
|---|---|
| `public/tfjs-worker.js` | (a) Fix async wrapper to `await` the IIFE; (b) Remove `activeRunId` guard from console overrides so all logs are posted; (c) Add detailed WebGPU enablement guidance when falling back |

## Technical Details

### The wrapper fix

```js
// Line 174-178 — old:
const wrapped = `
(async function __userScript__() {
  ${jsCode}
})().catch(function(e) { console.error(String(e)); });
`;

// New:
const wrapped = `
  ${jsCode}
`;
```

Since `fn` is already an AsyncFunction (created via `Object.getPrototypeOf(async function(){}).constructor`), the body is inherently async. There is no need for a nested IIFE at all. The `try/catch` on line 180 catches thrown errors, and the `await fn(...)` on line 187 properly waits for completion. This is the simplest and most correct approach.

### Console override fix

```js
// Remove: if (activeRunId) { ... }
// Replace with unconditional posting:
self.console = {
  log: (...args) => {
    const text = args.map(a => (typeof a === "object" ? JSON.stringify(a, null, 2) : String(a))).join(" ");
    self.postMessage({ type: "output", text, id: activeRunId });
    originalConsole.log(...args);
  },
  // ... same pattern for error, warn, info
};
```

By always posting (even with `id: null`), the main thread's `onmessage` handler in `use-tfjs.tsx` will broadcast to all active callbacks when `id` is null (line 46-49 already handles this case).

### WebGPU guidance

Add after the WebGPU attempt fails (line 74-76):

```js
self.postMessage({ 
  type: "output", 
  text: [
    "┌─ WebGPU Not Available ──────────────────────────────────────┐",
    "│ To enable WebGPU (fastest GPU acceleration):                │",
    "│  Chrome 113+:  chrome://flags/#enable-unsafe-webgpu         │",
    "│  Edge 113+:    edge://flags/#enable-unsafe-webgpu           │",
    "│  Firefox:      about:config → dom.webgpu.enabled = true     │",
    "│  Safari 18+:   Develop → Feature Flags → WebGPU             │",
    "│                                                              │",
    "│ Falling back to WebGL (still GPU-accelerated).              │",
    "└──────────────────────────────────────────────────────────────┘"
  ].join("\n"),
  level: "warn"
});
```

