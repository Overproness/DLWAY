import { describe, it, expect } from "vitest";
import {
  computeFolderRuleSplits,
  computeRandomSplits,
  computeSplitStats,
  computeSplitAssignment,
  computeStratifiedSplits,
  type SplitConfig,
} from "../../../lib/dataHub/structure/splits";

describe("lib/dataHub/structure/splits.ts", () => {
  describe("computeFolderRuleSplits", () => {
    it("assigns each path to the split whose rule pattern matches it", () => {
      const rules = [
        { id: "r1", role: "train", pattern: "train/**" },
        { id: "r2", role: "val", pattern: "val/**" },
      ];
      const result = computeFolderRuleSplits(rules, ["train/a.jpg", "train/b.jpg", "val/c.jpg", "test/d.jpg"]);
      expect(result.assignmentByPath).toEqual({ "train/a.jpg": "train", "train/b.jpg": "train", "val/c.jpg": "val" });
      expect(result.unassignedPaths).toEqual(["test/d.jpg"]);
      expect(result.splitOrder).toEqual(["train", "val"]);
    });

    it("returns everything unassigned when there are no rules", () => {
      const result = computeFolderRuleSplits([], ["a.jpg", "b.jpg"]);
      expect(result.assignmentByPath).toEqual({});
      expect(result.unassignedPaths).toEqual(["a.jpg", "b.jpg"]);
    });
  });

  describe("computeRandomSplits", () => {
    const buckets = [
      { split: "train", percent: 80 },
      { split: "val", percent: 20 },
    ];

    it("is deterministic, the same seed and file list always produce the same assignment", () => {
      const paths = Array.from({ length: 50 }, (_, i) => `img${i}.jpg`);
      const a = computeRandomSplits(paths, { seed: 42, buckets });
      const b = computeRandomSplits(paths, { seed: 42, buckets });
      expect(a.assignmentByPath).toEqual(b.assignmentByPath);
    });

    it("a different seed produces a different assignment (with high probability over 50 files)", () => {
      const paths = Array.from({ length: 50 }, (_, i) => `img${i}.jpg`);
      const a = computeRandomSplits(paths, { seed: 1, buckets });
      const b = computeRandomSplits(paths, { seed: 2, buckets });
      expect(a.assignmentByPath).not.toEqual(b.assignmentByPath);
    });

    it("assigns every path to one of the configured splits, never leaving anything unassigned", () => {
      const paths = Array.from({ length: 30 }, (_, i) => `img${i}.jpg`);
      const result = computeRandomSplits(paths, { seed: 7, buckets });
      expect(result.unassignedPaths).toEqual([]);
      expect(Object.keys(result.assignmentByPath)).toHaveLength(30);
      for (const split of Object.values(result.assignmentByPath)) {
        expect(["train", "val"]).toContain(split);
      }
    });

    it("roughly respects the configured percentages over a large-enough sample", () => {
      const paths = Array.from({ length: 2000 }, (_, i) => `img${i}.jpg`);
      const result = computeRandomSplits(paths, { seed: 42, buckets });
      const trainCount = Object.values(result.assignmentByPath).filter((s) => s === "train").length;
      const trainPct = trainCount / paths.length;
      expect(trainPct).toBeGreaterThan(0.75);
      expect(trainPct).toBeLessThan(0.85);
    });

    it("group-by-regex keeps every file sharing a captured key in the SAME split, leak-proof by construction", () => {
      const paths = [
        "scene_01/frame_001.jpg", "scene_01/frame_002.jpg", "scene_01/frame_003.jpg",
        "scene_02/frame_001.jpg", "scene_02/frame_002.jpg",
        "scene_03/frame_001.jpg",
      ];
      const result = computeRandomSplits(paths, { seed: 42, buckets, groupByRegex: "^(scene_\\d+)/" });
      const splitOfScene1 = new Set(["scene_01/frame_001.jpg", "scene_01/frame_002.jpg", "scene_01/frame_003.jpg"].map((p) => result.assignmentByPath[p]));
      const splitOfScene2 = new Set(["scene_02/frame_001.jpg", "scene_02/frame_002.jpg"].map((p) => result.assignmentByPath[p]));
      expect(splitOfScene1.size).toBe(1); // every frame from scene_01 in one split
      expect(splitOfScene2.size).toBe(1); // every frame from scene_02 in one split
    });

    it("falls back to per-file grouping (no leakage guarantee needed) for an invalid regex", () => {
      const result = computeRandomSplits(["a.jpg", "b.jpg"], { seed: 1, buckets, groupByRegex: "(unterminated[" });
      expect(Object.keys(result.assignmentByPath)).toHaveLength(2);
    });

    it("returns everything unassigned when no bucket has a positive percentage", () => {
      const result = computeRandomSplits(["a.jpg"], { seed: 1, buckets: [{ split: "train", percent: 0 }] });
      expect(result.unassignedPaths).toEqual(["a.jpg"]);
    });
  });

  describe("computeSplitStats", () => {
    it("tallies file count and total bytes per split, including a split with zero matches", () => {
      const assignment = {
        assignmentByPath: { "train/a.jpg": "train", "train/b.jpg": "train", "val/c.jpg": "val" },
        unassignedPaths: [],
        splitOrder: ["train", "val", "test"],
      };
      const sizeByPath = { "train/a.jpg": 10, "train/b.jpg": 20, "val/c.jpg": 5 };
      const stats = computeSplitStats(assignment, sizeByPath);
      expect(stats).toEqual([
        { split: "train", fileCount: 2, totalBytes: 30 },
        { split: "val", fileCount: 1, totalBytes: 5 },
        { split: "test", fileCount: 0, totalBytes: 0 },
      ]);
    });
  });

  describe("computeSplitAssignment (lock test split)", () => {
    const paths = Array.from({ length: 50 }, (_, i) => `img${i}.jpg`);
    const randomConfig: SplitConfig = {
      strategy: "random",
      folderRules: [],
      random: { seed: 42, buckets: [{ split: "train", percent: 60 }, { split: "val", percent: 20 }, { split: "test", percent: 20 }] },
      lockTestSplit: false,
      updatedAt: 0,
    };

    it("behaves identically to the unwrapped strategy when lockTestSplit is off", () => {
      const locked = computeSplitAssignment(randomConfig, paths);
      const unwrapped = computeRandomSplits(paths, randomConfig.random);
      expect(locked.assignmentByPath).toEqual(unwrapped.assignmentByPath);
    });

    it("keeps locked test paths assigned to test even after the seed changes", () => {
      const before = computeRandomSplits(paths, randomConfig.random);
      const lockedTestPaths = paths.filter((p) => before.assignmentByPath[p] === "test");
      expect(lockedTestPaths.length).toBeGreaterThan(0); // sanity: the fixture actually produced some

      const changedSeedConfig: SplitConfig = { ...randomConfig, lockTestSplit: true, lockedTestPaths, random: { ...randomConfig.random, seed: 999 } };
      const result = computeSplitAssignment(changedSeedConfig, paths);
      for (const p of lockedTestPaths) expect(result.assignmentByPath[p]).toBe("test");
    });

    it("only reshuffles the NON-locked remainder among the non-test buckets, never touching a locked path's assignment", () => {
      const before = computeRandomSplits(paths, randomConfig.random);
      const lockedTestPaths = paths.filter((p) => before.assignmentByPath[p] === "test");
      const nonTestPaths = paths.filter((p) => !lockedTestPaths.includes(p));

      const config: SplitConfig = { ...randomConfig, lockTestSplit: true, lockedTestPaths, random: { ...randomConfig.random, seed: 7 } };
      const result = computeSplitAssignment(config, paths);
      // every non-locked path lands in train or val, never test (test is reserved for locked paths only)
      for (const p of nonTestPaths) expect(["train", "val"]).toContain(result.assignmentByPath[p]);
    });

    it("is a no-op when lockedTestPaths is empty (nothing snapshotted yet)", () => {
      const config: SplitConfig = { ...randomConfig, lockTestSplit: true, lockedTestPaths: [] };
      const result = computeSplitAssignment(config, paths);
      expect(result.assignmentByPath).toEqual(computeRandomSplits(paths, randomConfig.random).assignmentByPath);
    });

    it("silently drops a locked path that's no longer in the tree", () => {
      const config: SplitConfig = { ...randomConfig, lockTestSplit: true, lockedTestPaths: ["deleted-file.jpg"] };
      const result = computeSplitAssignment(config, paths);
      expect(result.assignmentByPath).toEqual(computeRandomSplits(paths, randomConfig.random).assignmentByPath);
      expect(result.assignmentByPath["deleted-file.jpg"]).toBeUndefined();
    });

    it("also locks correctly under the folder_rule strategy, excluding the test rule from the remaining computation", () => {
      const folderConfig: SplitConfig = {
        strategy: "folder_rule",
        folderRules: [
          { id: "r1", role: "train", pattern: "train/**" },
          { id: "r2", role: "test", pattern: "held_out/**" },
        ],
        random: randomConfig.random,
        lockTestSplit: true,
        lockedTestPaths: ["held_out/a.jpg"],
        updatedAt: 0,
      };
      const filePaths = ["train/a.jpg", "held_out/a.jpg", "held_out/b.jpg"];
      const result = computeSplitAssignment(folderConfig, filePaths);
      // held_out/a.jpg is locked to test regardless; held_out/b.jpg is NOT locked and the test
      // rule is excluded from the remaining computation, so it falls back to unassigned.
      expect(result.assignmentByPath).toEqual({ "train/a.jpg": "train", "held_out/a.jpg": "test" });
      expect(result.unassignedPaths).toEqual(["held_out/b.jpg"]);
      expect(result.splitOrder).toEqual(["train", "test"]);
    });
  });

  describe("computeStratifiedSplits", () => {
    const buckets = [{ split: "train", percent: 60 }, { split: "val", percent: 40 }];

    it("preserves class balance across splits, not just the overall dataset's balance", () => {
      // 40 cats, 10 dogs — a plain random split of the whole pool could easily starve the
      // minority class from one side; stratification must not.
      const cats = Array.from({ length: 40 }, (_, i) => `cat${i}.jpg`);
      const dogs = Array.from({ length: 10 }, (_, i) => `dog${i}.jpg`);
      const classLabelByPath: Record<string, string> = {};
      for (const p of cats) classLabelByPath[p] = "cat";
      for (const p of dogs) classLabelByPath[p] = "dog";

      const result = computeStratifiedSplits([...cats, ...dogs], classLabelByPath, { seed: 1, buckets });
      const catTrainCount = cats.filter((p) => result.assignmentByPath[p] === "train").length;
      const dogTrainCount = dogs.filter((p) => result.assignmentByPath[p] === "train").length;
      // Each class independently lands close to the configured 60/40 split — not exactly (hash
      // noise), but nowhere near "all dogs in one split," which a non-stratified approach risks.
      expect(catTrainCount).toBeGreaterThan(15);
      expect(catTrainCount).toBeLessThan(33);
      expect(dogTrainCount).toBeGreaterThan(1);
      expect(dogTrainCount).toBeLessThan(9);
    });

    it("is deterministic for a fixed seed", () => {
      const classLabelByPath = { "a.jpg": "cat", "b.jpg": "dog" };
      const a = computeStratifiedSplits(["a.jpg", "b.jpg"], classLabelByPath, { seed: 5, buckets });
      const b = computeStratifiedSplits(["a.jpg", "b.jpg"], classLabelByPath, { seed: 5, buckets });
      expect(a.assignmentByPath).toEqual(b.assignmentByPath);
    });

    it("leaves a path with no known class label genuinely unassigned, not guessed", () => {
      const classLabelByPath = { "a.jpg": "cat" };
      const result = computeStratifiedSplits(["a.jpg", "unknown.jpg"], classLabelByPath, { seed: 1, buckets });
      expect(result.assignmentByPath["unknown.jpg"]).toBeUndefined();
      expect(result.unassignedPaths).toEqual(["unknown.jpg"]);
    });

    it("returns everything unassigned when there are no real buckets configured", () => {
      const result = computeStratifiedSplits(["a.jpg"], { "a.jpg": "cat" }, { seed: 1, buckets: [] });
      expect(result.unassignedPaths).toEqual(["a.jpg"]);
    });
  });

  describe("computeSplitAssignment with strategy: stratified", () => {
    const stratifiedConfig: SplitConfig = {
      strategy: "stratified",
      folderRules: [],
      random: { seed: 1, buckets: [{ split: "train", percent: 60 }, { split: "val", percent: 40 }] },
      lockTestSplit: false,
      updatedAt: 0,
    };

    it("dispatches to computeStratifiedSplits when classLabelByPath is supplied", () => {
      const classLabelByPath = { "a.jpg": "cat", "b.jpg": "dog" };
      const result = computeSplitAssignment(stratifiedConfig, ["a.jpg", "b.jpg"], classLabelByPath);
      expect(result.assignmentByPath["a.jpg"]).toBeDefined();
      expect(result.assignmentByPath["b.jpg"]).toBeDefined();
    });

    it("leaves everything unassigned (not a silent fallback to random) when no classLabelByPath is supplied at all", () => {
      const result = computeSplitAssignment(stratifiedConfig, ["a.jpg", "b.jpg"]);
      expect(result.assignmentByPath).toEqual({});
      expect(result.unassignedPaths).toEqual(["a.jpg", "b.jpg"]);
    });

    it("locking test still works under the stratified strategy, pinning locked paths and re-stratifying the rest", () => {
      const cats = Array.from({ length: 10 }, (_, i) => `cat${i}.jpg`);
      const classLabelByPath: Record<string, string> = {};
      for (const p of cats) classLabelByPath[p] = "cat";
      const config: SplitConfig = {
        ...stratifiedConfig,
        random: { seed: 1, buckets: [{ split: "train", percent: 50 }, { split: "val", percent: 30 }, { split: "test", percent: 20 }] },
      };
      const before = computeSplitAssignment(config, cats, classLabelByPath);
      const lockedTestPaths = cats.filter((p) => before.assignmentByPath[p] === "test");
      expect(lockedTestPaths.length).toBeGreaterThan(0);

      const locked: SplitConfig = { ...config, lockTestSplit: true, lockedTestPaths, random: { ...config.random, seed: 999 } };
      const after = computeSplitAssignment(locked, cats, classLabelByPath);
      for (const p of lockedTestPaths) expect(after.assignmentByPath[p]).toBe("test");
    });
  });
});
