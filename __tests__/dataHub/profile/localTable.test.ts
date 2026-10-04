import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { loadLocalTable, LOCAL_PROFILE_MAX_BYTES, profileTypedTable } from "@/lib/dataHub/profile/localTable";
import { profileDataset } from "@/lib/dataHub/profile";

describe("small table profiling", () => {
  it("profiles every Iris row without sampling", async () => {
    const csv = readFileSync("tests/datasets/iris-data.csv", "utf8");
    const local = await loadLocalTable(new Blob([csv]), "csv");
    expect(local?.source).toBeTruthy();
    const profiles = await profileDataset(local!.source!);
    expect(profiles).toHaveLength(5);
    expect(profiles.map((profile) => profile.count)).toEqual([150, 150, 150, 150, 150]);
    expect(profiles.slice(0, 4).every((profile) => profile.numeric)).toBe(true);
    expect(profiles[4].distinct).toBe(3);
  });

  it("uses all rows beyond the old 2000-row sample limit", async () => {
    const csv = `value\n${Array.from({ length: 3000 }, (_, i) => i).join("\n")}`;
    const local = await loadLocalTable(new Blob([csv]), "csv");
    const [profile] = await profileDataset(local!.source!);
    expect(profile.count).toBe(3000);
    expect(profile.numeric?.max).toBe(2999);
    expect(local?.sampleDf.rowCount).toBe(500);
  });

  it("preserves case-sensitive categories and literal NA values, and counts empty cells as null", async () => {
    const local = await loadLocalTable(new Blob(["id,label\n1,A\n2,a\n3,NA\n4,\n"]), "csv");
    const profiles = await profileDataset(local!.source!);
    expect(profiles[1]).toMatchObject({ kind: "categorical", missing: 1, distinct: 3, count: 4 });
  });

  it("keeps a mostly numeric VARCHAR column categorical", () => {
    const rows = [...Array.from({ length: 20 }, (_, i) => [String(i)]), ["unknown"]];
    expect(profileTypedTable(["mixed"], rows, [{ name: "mixed", type: "Utf8" }])[0].kind).toBe("categorical");
  });

  it("offers a bounded preview without claiming a full profile for a byte prefix", async () => {
    const file = new Blob([`a,b\n${"1,text\n".repeat(LOCAL_PROFILE_MAX_BYTES)}`]);
    const local = await loadLocalTable(file, "csv");
    expect(local?.source).toBeNull();
    expect(local?.sampleDf.rowCount).toBe(500);
  });

  it("falls back for unsafe integers, ragged rows and duplicate names", async () => {
    for (const csv of ["id\n9007199254740993\n", "a,b\n1\n", "A,a\n1,2\n"]) {
      expect(await loadLocalTable(new Blob([csv]), "csv")).toBeNull();
    }
  });

  it("handles quoted multiline cells and tab-separated data", async () => {
    const local = await loadLocalTable(new Blob(['id\tlabel\n1\t"hello\nworld"\n2\t"a\tb"\n']), "tsv");
    expect(local?.source?.rows).toEqual([[1, "hello\nworld"], [2, "a\tb"]]);
  });
});
