
# Plan: Top Bar Data Badge, Auto-Open Properties Panel, and E2E Verification

## What's Actually Needed

After reading the full codebase, here's the precise state of each request:

**1. Persistent data badge in top bar** — Not yet built. The top bar in `Studio.tsx` (lines 279-314) has no awareness of `activeDataset`. We add a compact clickable badge between the search bar and the right-side controls.

**2. Auto-open Properties Panel on "Add Input Layer"** — Already 90% done by existing code. `addNode` at line 299 calls `setSelectedNodes(new Set([newNode.id]))`, which makes the `PropertiesPanel` appear immediately (it renders when `selectedNode` is truthy, line 930). No structural change needed — we just need to ensure the `setHintDismissed(true)` + `addNode(...)` call order is correct and that it works visually.

**3. E2E verification** — We run the test in the browser tool to check the full workflow.

---

## Change 1: Persistent Data Context Badge in Studio Top Bar (`Studio.tsx`)

### Where it goes

In the top bar's right group (lines 303-313), insert the badge **before** the theme button, so it's always visible regardless of which studio view is active:

```
[v2.0] [⬡ iris.csv · 150 rows] [☀] [JD]
```

### Design

- Only renders when `activeDataset !== null`
- Clickable — clicking it navigates to the Data Hub view (`setActiveView("data")`)
- Shows a green dot to signal "active"
- Tooltip explains what it does
- Uses the same compact `h-5` badge style as the `v2.0` badge already present

```tsx
{/* Active dataset badge — persistent across all views */}
{activeDataset && (
  <Tooltip delayDuration={300}>
    <TooltipTrigger asChild>
      <button
        onClick={() => setActiveView("data")}
        className="hidden sm:flex items-center gap-1.5 h-6 px-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 transition-colors text-[10px] font-medium"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
        <Database className="h-2.5 w-2.5 shrink-0" />
        <span className="max-w-[120px] truncate">{activeDataset.name}</span>
        <span className="text-emerald-400/60">· {activeDataset.records.length} rows</span>
      </button>
    </TooltipTrigger>
    <TooltipContent side="bottom" className="text-xs">
      Active dataset — click to open Data Hub
    </TooltipContent>
  </Tooltip>
)}
```

Note: `Database` is already imported in `Studio.tsx` (line 5). `Tooltip`, `TooltipContent`, `TooltipTrigger` are already imported (line 11). No new imports needed.

**File:** `src/pages/Studio.tsx`
- Lines 303-313 (right side of top bar): insert the badge between the existing badge group and the theme button

---

## Change 2: Confirm Auto-Open Properties Panel Behavior

The `addNode` function (line 299) already calls:
```typescript
setSelectedNodes(new Set([newNode.id]));
```

And `selectedNode` (line 716) is derived as:
```typescript
const selectedNode = nodes.find(n => selectedNodes.has(n.id));
```

And the Properties Panel renders conditionally at line 930:
```tsx
{selectedNode && (
  <PropertiesPanel node={selectedNode} ... />
)}
```

Since React batches `setNodes` and `setSelectedNodes` from the same `addNode` callback into the same render, after clicking "Add Input Layer":
- The new Input node appears on canvas ✓
- `selectedNode` equals the new node ✓  
- `PropertiesPanel` renders on the right ✓
- The panel shows the pre-configured `units` value (= `sharedDataset.headers.length`) ✓

**No code change needed here.** The Properties Panel auto-opens because `addNode` already calls `setSelectedNodes`. This is already working correctly.

---

## Summary of Files to Modify

| File | Change | Lines |
|---|---|---|
| `src/pages/Studio.tsx` | Add persistent data context badge to top bar right section | 303–313 |

One file, one targeted insertion. No new dependencies, no new imports needed.

---

## Implementation Notes

- **Placement in top bar**: The badge goes inside the existing `<div className="flex items-center gap-2">` at line 303, just before the theme button (`<Button variant="ghost" size="icon"...>`). This keeps it with the right-side controls.
- **Color choice**: Emerald green (`emerald-400/500`) distinguishes the data badge clearly from the indigo/primary color used for the `v2.0` badge and other primary-colored elements, visually signaling "data is active."
- **Click behavior**: Clicking navigates to Data Hub (`"data"` view) so users can manage their datasets. This makes the badge interactive and useful, not just informational.
- **Truncation**: `max-w-[120px] truncate` prevents long filenames from breaking the top bar layout on smaller screens. The `hidden sm:flex` class hides it on very narrow viewports (same as other top bar items).
- **No badge when no dataset**: When `activeDataset` is null (no dataset loaded), the badge is simply not rendered — no placeholder or "no data" state needed since the rest of the Studio works fine without data.
- **TooltipProvider**: The existing `Studio.tsx` top-level component is already wrapped in the Radix tooltip provider (via the global app setup), so `Tooltip` components work here without any wrapper changes.
