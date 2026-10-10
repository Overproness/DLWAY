// Where the cursor is in each editor pane. The cursor moves at typing speed, and the Explorer is a
// large view: kept in its state, every keystroke would render all of it. Kept here, only the small
// readout that shows the position renders.

import { useSyncExternalStore } from "react";

export type PaneId = "primary" | "split";

export interface CursorPosition {
  line: number;
  col: number;
  /** Characters selected, 0 when the selection is empty. */
  selected: number;
}

const START: CursorPosition = { line: 1, col: 1, selected: 0 };

const positions: Record<PaneId, CursorPosition> = { primary: START, split: START };
const listeners = new Set<() => void>();

export function setCursorPosition(pane: PaneId, next: CursorPosition): void {
  const current = positions[pane];
  if (current.line === next.line && current.col === next.col && current.selected === next.selected) return;
  positions[pane] = next;
  listeners.forEach((listener) => listener());
}

export function getCursorPosition(pane: PaneId): CursorPosition {
  return positions[pane];
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCursorPosition(pane: PaneId): CursorPosition {
  return useSyncExternalStore(
    subscribe,
    () => positions[pane],
    () => START,
  );
}
