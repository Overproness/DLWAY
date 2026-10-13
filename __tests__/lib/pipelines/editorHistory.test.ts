// Undo and redo for the pipeline editor.

import { describe, expect, it } from "vitest";
import { DEFAULT_HISTORY_LIMIT, EditorHistory } from "../../../lib/pipelines/editorHistory";

const state = (n: number, extra: Record<string, unknown> = {}) => ({ n, ...extra });

describe("EditorHistory", () => {
  it("has nothing to undo or redo until something changes", () => {
    const h = new EditorHistory<ReturnType<typeof state>>();
    expect(h.started).toBe(false);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBeNull();
    h.reset(state(1), "a");
    expect(h.started).toBe(true);
    expect([h.canUndo, h.canRedo]).toEqual([false, false]);
    expect(h.record(state(1), "a")).toBe(false); // the same content again is not a change
    expect(h.canUndo).toBe(false);
  });

  it("steps back through changes and forward again, handing back the state to show", () => {
    const h = new EditorHistory<ReturnType<typeof state>>();
    h.reset(state(1), "a");
    expect(h.record(state(2), "b")).toBe(true);
    expect(h.record(state(3), "c")).toBe(true);
    expect(h.undoDepth).toBe(2);

    expect(h.undo()).toEqual(state(2));
    expect(h.undo()).toEqual(state(1));
    expect(h.undo()).toBeNull();
    expect([h.canUndo, h.canRedo, h.redoDepth]).toEqual([false, true, 2]);

    expect(h.redo()).toEqual(state(2));
    expect(h.redo()).toEqual(state(3));
    expect(h.redo()).toBeNull();
    expect(h.present!.key).toBe("c");
  });

  it("a new change after an undo throws away what could have been redone", () => {
    const h = new EditorHistory<ReturnType<typeof state>>();
    h.reset(state(1), "a");
    h.record(state(2), "b");
    h.record(state(3), "c");
    h.undo();
    expect(h.canRedo).toBe(true);
    expect(h.record(state(9), "z")).toBe(true);
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toEqual(state(2)); // back to where the new branch started
  });

  it("applying an undo is not itself a change: recording the state it showed adds nothing", () => {
    const h = new EditorHistory<ReturnType<typeof state>>();
    h.reset(state(1), "a");
    h.record(state(2), "b");
    const shown = h.undo()!;
    // the editor puts `shown` on screen, then reports it back
    expect(h.record(shown, "a")).toBe(false);
    expect(h.canRedo).toBe(true);
    expect(h.undoDepth).toBe(0);
  });

  it("keeps the latest copy of a state whose content did not change, so undo restores what was last on screen", () => {
    const h = new EditorHistory<ReturnType<typeof state>>();
    h.reset(state(1, { selected: false }), "a");
    h.record(state(2, { selected: false }), "b");
    h.record(state(2, { selected: true }), "b"); // selection changed, nothing meaningful did
    h.record(state(3, { selected: true }), "c");
    expect(h.undo()).toEqual(state(2, { selected: true }));
  });

  it("forgets the oldest entries beyond its limit", () => {
    const h = new EditorHistory<ReturnType<typeof state>>(3);
    h.reset(state(0), "0");
    for (let i = 1; i <= 6; i++) h.record(state(i), String(i));
    expect(h.undoDepth).toBe(3);
    expect(h.undo()).toEqual(state(5));
    expect(h.undo()).toEqual(state(4));
    expect(h.undo()).toEqual(state(3));
    expect(h.undo()).toBeNull();
    expect(DEFAULT_HISTORY_LIMIT).toBe(100);
  });

  it("reset forgets everything, a pipeline that has just been loaded can't be undone into the one before", () => {
    const h = new EditorHistory<ReturnType<typeof state>>();
    h.reset(state(1), "a");
    h.record(state(2), "b");
    h.undo();
    h.reset(state(50), "x");
    expect([h.canUndo, h.canRedo]).toEqual([false, false]);
    expect(h.present).toEqual({ state: state(50), key: "x" });
  });
});
