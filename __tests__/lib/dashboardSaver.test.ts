// The dashboard's autosave must not drop an edit that is still waiting out its delay when the
// dashboard goes away (switching project, leaving the Studio).

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { DashboardDocument } from "../../lib/dashboard-store";

const doc = (tag: string) => ({ pages: [], activePageId: tag, globalFilters: [], bookmarks: [], parameters: [], calculatedFields: [], fieldTypeOverrides: {} }) as unknown as DashboardDocument;

describe("createDashboardSaver", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function saver() {
    const { createDashboardSaver } = await import("../../lib/dashboard-store");
    const save = vi.fn();
    return { save, saver: createDashboardSaver(800, save) };
  }

  it("saves the last edit once, after the delay", async () => {
    const { save, saver: s } = await saver();
    s.schedule(doc("one"), "p1");
    vi.advanceTimersByTime(500);
    s.schedule(doc("two"), "p1");
    vi.advanceTimersByTime(799);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].activePageId).toBe("two");
  });

  it("writes an edit that is still waiting as soon as it is flushed, to the project it was made in", async () => {
    const { save, saver: s } = await saver();
    s.schedule(doc("late edit"), "project-A");
    expect(s.waiting).toBe(true);
    s.flush(); // the dashboard is going away; another project is already the open one
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ activePageId: "late edit" }), "project-A");
    expect(s.waiting).toBe(false);
  });

  it("does not save the same edit again when the timer would have fired", async () => {
    const { save, saver: s } = await saver();
    s.schedule(doc("edit"), "p1");
    s.flush();
    vi.advanceTimersByTime(5000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("saves nothing when flushed with nothing waiting", async () => {
    const { save, saver: s } = await saver();
    s.flush();
    s.schedule(doc("edit"), "p1");
    vi.advanceTimersByTime(800);
    s.flush();
    expect(save).toHaveBeenCalledTimes(1);
  });
});
