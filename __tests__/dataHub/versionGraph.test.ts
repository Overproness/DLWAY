import { describe, it, expect } from "vitest";
import { buildVersionGraph, type GraphVersion } from "../../lib/dataHub/versionGraph";

const v = (n: number, parent: number | null): GraphVersion => ({ id: `v${n}`, versionNumber: n, parentVersionId: parent === null ? null : `v${parent}` });
/** Newest first, as the timeline lists them. */
const list = (...versions: GraphVersion[]) => versions.sort((a, b) => b.versionNumber - a.versionNumber);
const lanesOf = (graph: ReturnType<typeof buildVersionGraph>) => graph.rows.map((r) => r.lane);
const seg = (graph: ReturnType<typeof buildVersionGraph>, id: string, lane: number) => graph.rows.find((r) => r.id === id)!.segments.find((s) => s.lane === lane);

describe("the versions timeline", () => {
  it("is one line when every version was built on the one before it", () => {
    const graph = buildVersionGraph(list(v(1, null), v(2, 1), v(3, 2), v(4, 3)), "v4");
    expect(graph.lanes).toBe(1);
    expect(lanesOf(graph)).toEqual([0, 0, 0, 0]);
    expect(seg(graph, "v4", 0)).toEqual({ lane: 0, up: false, down: true });
    expect(seg(graph, "v3", 0)).toEqual({ lane: 0, up: true, down: true });
    expect(seg(graph, "v1", 0)).toEqual({ lane: 0, up: true, down: false });
    expect(graph.rows.every((r) => r.forkedFrom.length === 0)).toBe(true);
  });

  it("is a single dot for a dataset with one version", () => {
    const graph = buildVersionGraph(list(v(1, null)), "v1");
    expect(graph.lanes).toBe(1);
    expect(seg(graph, "v1", 0)).toEqual({ lane: 0, up: false, down: false });
  });

  it("draws a version built on an older one as a branch, leaving the line at the version it came from", () => {
    // v1 → v2 → v3, and v4 built on v2: the current version is v3, so v4 is the branch.
    const graph = buildVersionGraph(list(v(1, null), v(2, 1), v(3, 2), v(4, 2)), "v3");
    expect(graph.lanes).toBe(2);
    expect(lanesOf(graph)).toEqual([1, 0, 0, 0]); // v4, v3, v2, v1
    expect(seg(graph, "v4", 1)).toEqual({ lane: 1, up: false, down: true });
    // The branch line runs past v3 (which is on the main line) and joins at v2.
    expect(seg(graph, "v3", 1)).toEqual({ lane: 1, up: true, down: true });
    expect(seg(graph, "v2", 1)).toEqual({ lane: 1, up: true, down: false });
    expect(graph.rows.find((r) => r.id === "v2")!.forkedFrom).toEqual([1]);
    // The main line has a dot in v3, v2 and v1 and joins them.
    expect(seg(graph, "v3", 0)).toEqual({ lane: 0, up: false, down: true });
    expect(seg(graph, "v4", 0)).toBeUndefined();
  });

  it("draws a branch that runs for several versions in one lane", () => {
    // v1 → v2 → v3 (current), and v2 → v4 → v5.
    const graph = buildVersionGraph(list(v(1, null), v(2, 1), v(3, 2), v(4, 2), v(5, 4)), "v3");
    expect(lanesOf(graph)).toEqual([1, 1, 0, 0, 0]); // v5, v4, v3, v2, v1
    expect(seg(graph, "v5", 1)).toEqual({ lane: 1, up: false, down: true });
    expect(seg(graph, "v4", 1)).toEqual({ lane: 1, up: true, down: true });
    expect(seg(graph, "v3", 1)).toEqual({ lane: 1, up: true, down: true });
    expect(seg(graph, "v2", 1)).toEqual({ lane: 1, up: true, down: false });
    expect(graph.rows.find((r) => r.id === "v2")!.forkedFrom).toEqual([1]);
  });

  it("gives a branch of a branch a lane of its own", () => {
    // v1 → v2 (current); v1 → v3 → v4 → v5: a branch that leaves the main line at v1.
    const graph = buildVersionGraph(list(v(1, null), v(2, 1), v(3, 1), v(4, 3), v(5, 4)), "v2");
    expect(graph.lanes).toBe(2);
    expect(lanesOf(graph)).toEqual([1, 1, 1, 0, 0]); // v5, v4, v3, v2, v1
    expect(seg(graph, "v1", 1)).toEqual({ lane: 1, up: true, down: false });
    const deeper = buildVersionGraph(list(v(1, null), v(2, 1), v(3, 1), v(4, 3), v(5, 3)), "v2");
    expect(deeper.lanes).toBe(3);
    // v5 and v3 are the first branch (v5 was built on v3, which left the main line at v1); v4 was also built on v3, so it leaves that branch in a lane of its own.
    expect(lanesOf(deeper)).toEqual([1, 2, 1, 0, 0]);
    expect(deeper.rows.find((r) => r.id === "v3")!.forkedFrom).toEqual([2]);
  });

  it("treats a version whose parent is not in the history as the top of a chain with nothing to join", () => {
    const graph = buildVersionGraph(list(v(1, null), v(2, 1), { id: "v3", versionNumber: 3, parentVersionId: "gone" }), "v2");
    expect(lanesOf(graph)).toEqual([1, 0, 0]);
    expect(seg(graph, "v3", 1)).toEqual({ lane: 1, up: false, down: false });
    expect(graph.rows.every((r) => r.forkedFrom.length === 0)).toBe(true);
  });

  it("takes the newest version as the main line when none is current", () => {
    expect(lanesOf(buildVersionGraph(list(v(1, null), v(2, 1)), null))).toEqual([0, 0]);
    expect(buildVersionGraph([], null)).toEqual({ rows: [], lanes: 1 });
  });
});
