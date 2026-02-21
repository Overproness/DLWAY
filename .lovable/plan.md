

# Fix: `SyntaxError: Identifier 'tf' has already been declared`

## Root Cause

The TF.js worker creates an `AsyncFunction` with `tf` as a **named parameter** (line 186):

```js
const fn = new AsyncFunction(
  "console", "tf", "process", "__filename", "__dirname", "module", "exports",
  wrapped   // <-- code body
);
```

Then, the regex on line 168 transforms `const tf = require('@tensorflow/tfjs')` into `const tf = globalThis.tf;`. This creates a `const` declaration of `tf` inside the function body, but `tf` is already declared as a function parameter. In strict mode (which `const` implies), this is a `SyntaxError`.

## Fix

In `public/tfjs-worker.js`, change the regex replacement on line 168 to use plain assignment instead of `const` declaration:

**Before:**
```js
.replace(/(?:const|let|var)\s+(\w+)\s*=\s*require\(['"](?:@tensorflow\/tfjs|@tensorflow\/tfjs-core)['"]\)\s*;?/gm, "const $1 = globalThis.tf;")
```

**After:**
```js
.replace(/(?:const|let|var)\s+(\w+)\s*=\s*require\(['"](?:@tensorflow\/tfjs|@tensorflow\/tfjs-core)['"]\)\s*;?/gm, "$1 = globalThis.tf;")
```

This assigns to the existing `tf` parameter instead of redeclaring it. Works for both bundled and non-bundled code.

## File to Change

| File | Change |
|---|---|
| `public/tfjs-worker.js` line 168 | Change `const $1 = globalThis.tf;` to `$1 = globalThis.tf;` in the regex replacement |

