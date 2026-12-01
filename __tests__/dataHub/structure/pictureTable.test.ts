// The table of pictures a folder dataset becomes (lib/dataHub/structure/pictureTable.ts), for Fine-Tune and the Model Builder, which read a table and not a tree. It has to be the
// table a folder dropped on the library page gives (the same columns, in the same order), since everything that trains on pictures reads that one.

import { describe, expect, it } from "vitest";
import { buildPictureTable, classesFromFolders, countClasses } from "../../../lib/dataHub/structure/pictureTable";
import { dataFrameToCsv } from "../../../lib/dataHub/transform/dataFrameToCsv";
import { isPictureTable } from "../../../components/studio/builder/hubGraph";
import { isPictureDataset, suggestColumns } from "../../../lib/fineTune/head/columns";

const files = [
  { path: "train/cats/0001.jpg", hash: "a".repeat(64), size: 1200 },
  { path: "train/dogs/0002.jpg", hash: "b".repeat(64), size: 3400 },
  { path: "val/cats/0003.jpg", hash: "c".repeat(64), size: 560 },
];

describe("classes from folders", () => {
  it("names a picture's class by the folder it is in, not by the folders above that", () => {
    expect(classesFromFolders(files.map((file) => file.path))).toEqual({ "train/cats/0001.jpg": "cats", "train/dogs/0002.jpg": "dogs", "val/cats/0003.jpg": "cats" });
  });

  it("gives a picture in no folder no class", () => {
    expect(classesFromFolders(["loose.jpg", "pets/cat.png"])).toEqual({ "pets/cat.png": "pets" });
  });
});

describe("the table of pictures", () => {
  const classByPath = classesFromFolders(files.map((file) => file.path));

  it("has the columns a folder dropped on the library page has, in the same order", () => {
    const table = buildPictureTable({ files, classByPath });
    expect(table.columns.map((column) => column.name)).toEqual(["sample_id", "media_ref", "file_name", "folder", "size_bytes", "label"]);
    expect(table.rowCount).toBe(3);
    const row = (i: number) => Object.fromEntries(table.columns.map((column) => [column.name, column.values[i]]));
    expect(row(0)).toEqual({ sample_id: "train/cats/0001.jpg", media_ref: "a".repeat(64), file_name: "0001.jpg", folder: "train/cats", size_bytes: 1200, label: "cats" });
    expect(row(2)).toMatchObject({ file_name: "0003.jpg", folder: "val/cats", label: "cats" });
  });

  it("names each row by its path, which is the same every time the table is made", () => {
    const ids = (table = buildPictureTable({ files, classByPath })) => table.columns[0].values;
    expect(ids()).toEqual(files.map((file) => file.path));
    expect(ids()).toEqual(ids(buildPictureTable({ files, classByPath })));
    expect(new Set(ids()).size).toBe(3);
  });

  it("adds the split when the Splits tab has put pictures in splits, and the size when it was worked out", () => {
    const table = buildPictureTable({ files, classByPath, splitByPath: { "train/cats/0001.jpg": "train", "train/dogs/0002.jpg": "train", "val/cats/0003.jpg": "val" }, dimensionsByPath: { "train/cats/0001.jpg": { width: 64, height: 48 }, "train/dogs/0002.jpg": null } });
    expect(table.columns.map((column) => column.name)).toEqual(["sample_id", "media_ref", "file_name", "folder", "size_bytes", "width", "height", "label", "split"]);
    expect(table.columns.find((column) => column.name === "split")!.values).toEqual(["train", "train", "val"]);
    expect(table.columns.find((column) => column.name === "width")!.values).toEqual([64, null, null]);
    // No split assigned to any picture, no dimensions asked for: neither column is there to be empty.
    expect(buildPictureTable({ files, classByPath, splitByPath: {}, dimensionsByPath: {} }).columns.map((column) => column.name)).toEqual(["sample_id", "media_ref", "file_name", "folder", "size_bytes", "label"]);
  });

  it("leaves the label empty for a picture with no class, and counts the classes it has", () => {
    const table = buildPictureTable({ files, classByPath: { "train/cats/0001.jpg": "cats" } });
    expect(table.columns.find((column) => column.name === "label")!.values).toEqual(["cats", "", ""]);
    expect(countClasses(table)).toBe(1);
    expect(countClasses(buildPictureTable({ files, classByPath }))).toBe(2);
    expect(countClasses({ columns: [] })).toBe(0);
  });

  it("is a table of pictures to everything that reads one: the Data Hub's own test, Fine-Tune's, and the Model Builder's", () => {
    const table = buildPictureTable({ files, classByPath });
    expect(isPictureTable(table.columns.map((column) => column.name))).toBe(true);
    const headers = table.columns.map((column) => column.name);
    const records = Array.from({ length: table.rowCount }, (_, i) => Object.fromEntries(table.columns.map((column) => [column.name, column.values[i]])));
    expect(isPictureDataset(headers)).toBe(true);
    expect(suggestColumns({ name: "animals-pictures.csv", headers, records })).toEqual({ input: "media_ref", label: "label" });
  });

  it("goes out as a CSV a table reader can take back: one line for each picture, the hash and the class in it", () => {
    const csv = dataFrameToCsv(buildPictureTable({ files, classByPath }));
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("sample_id,media_ref,file_name,folder,size_bytes,label");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe(`train/cats/0001.jpg,${"a".repeat(64)},0001.jpg,train/cats,1200,cats`);
  });
});
