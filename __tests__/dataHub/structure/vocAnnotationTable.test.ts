import { describe, it, expect } from "vitest";
import { buildVocAnnotationTable } from "../../../lib/dataHub/structure/vocAnnotationTable";

function col(df: Awaited<ReturnType<typeof buildVocAnnotationTable>>, name: string) {
  return df.columns.find((c) => c.name === name);
}

const singleObjectXml = `<annotation>
  <folder>VOC2012</folder>
  <filename>0001.jpg</filename>
  <object>
    <name>cat</name>
    <pose>Unspecified</pose>
    <truncated>0</truncated>
    <difficult>0</difficult>
    <bndbox>
      <xmin>10</xmin>
      <ymin>20</ymin>
      <xmax>110</xmax>
      <ymax>220</ymax>
    </bndbox>
  </object>
</annotation>`;

const multiObjectXml = `<annotation>
  <filename>0002.jpg</filename>
  <object>
    <name>dog</name>
    <truncated>1</truncated>
    <difficult>0</difficult>
    <bndbox><xmin>1</xmin><ymin>2</ymin><xmax>3</xmax><ymax>4</ymax></bndbox>
  </object>
  <object>
    <name>cat</name>
    <truncated>0</truncated>
    <difficult>1</difficult>
    <bndbox><xmin>5</xmin><ymin>6</ymin><xmax>7</xmax><ymax>8</ymax></bndbox>
  </object>
</annotation>`;

const noObjectXml = `<annotation><filename>0003.jpg</filename></annotation>`;

describe("lib/dataHub/structure/vocAnnotationTable.ts", () => {
  it("builds one row for a single-<object> file (fast-xml-parser's non-array single-child quirk handled)", async () => {
    const df = await buildVocAnnotationTable([{ annotationPath: "Annotations/0001.xml", xmlText: singleObjectXml }], ["JPEGImages/0001.jpg"]);
    expect(df.rowCount).toBe(1);
    expect(col(df, "category_name")?.values).toEqual(["cat"]);
    expect(col(df, "image_path")?.values).toEqual(["JPEGImages/0001.jpg"]);
    expect(col(df, "bbox_xmin")?.values).toEqual([10]);
    expect(col(df, "bbox_ymax")?.values).toEqual([220]);
  });

  it("builds multiple rows for a multi-<object> file, all real objects present", async () => {
    const df = await buildVocAnnotationTable([{ annotationPath: "Annotations/0002.xml", xmlText: multiObjectXml }], ["JPEGImages/0002.jpg"]);
    expect(df.rowCount).toBe(2);
    expect(col(df, "category_name")?.values).toEqual(["dog", "cat"]);
    expect(col(df, "bbox_xmin")?.values).toEqual([1, 5]);
  });

  it("resolves image_path by basename regardless of the xml and image directories' differing prefixes", async () => {
    const df = await buildVocAnnotationTable(
      [{ annotationPath: "a/b/Annotations/0001.xml", xmlText: singleObjectXml }],
      ["totally/different/JPEGImages/0001.jpg"],
    );
    expect(col(df, "image_path")?.values).toEqual(["totally/different/JPEGImages/0001.jpg"]);
  });

  it("leaves image_path null when no tree file's basename resolves", async () => {
    const df = await buildVocAnnotationTable([{ annotationPath: "Annotations/0001.xml", xmlText: singleObjectXml }], []);
    expect(col(df, "image_path")?.values).toEqual([null]);
  });

  it("produces a zero-row table for a file with no <object> entries at all", async () => {
    const df = await buildVocAnnotationTable([{ annotationPath: "Annotations/0003.xml", xmlText: noObjectXml }], ["JPEGImages/0003.jpg"]);
    expect(df.rowCount).toBe(0);
  });

  it("converts difficult/truncated to real booleans, not the source '0'/'1' strings", async () => {
    const df = await buildVocAnnotationTable([{ annotationPath: "Annotations/0002.xml", xmlText: multiObjectXml }], []);
    expect(col(df, "truncated")?.values).toEqual([true, false]);
    expect(col(df, "difficult")?.values).toEqual([false, true]);
  });

  it("omits difficult/truncated/pose/bbox columns entirely when no real object across every file has them", async () => {
    const bareXml = `<annotation><object><name>thing</name></object></annotation>`;
    const df = await buildVocAnnotationTable([{ annotationPath: "a.xml", xmlText: bareXml }], []);
    expect(col(df, "difficult")).toBeUndefined();
    expect(col(df, "truncated")).toBeUndefined();
    expect(col(df, "pose")).toBeUndefined();
    expect(col(df, "bbox_xmin")).toBeUndefined();
    expect(col(df, "category_name")?.values).toEqual(["thing"]);
  });

  it("aggregates objects across multiple annotation files into one combined table, in file order", async () => {
    const df = await buildVocAnnotationTable(
      [
        { annotationPath: "Annotations/0001.xml", xmlText: singleObjectXml },
        { annotationPath: "Annotations/0002.xml", xmlText: multiObjectXml },
      ],
      ["JPEGImages/0001.jpg", "JPEGImages/0002.jpg"],
    );
    expect(df.rowCount).toBe(3);
    expect(col(df, "annotation_path")?.values).toEqual(["Annotations/0001.xml", "Annotations/0002.xml", "Annotations/0002.xml"]);
    expect(col(df, "annotation_id")?.values).toEqual([0, 1, 2]);
  });

  it("skips a malformed file's objects without throwing, still tabulating every other file", async () => {
    const df = await buildVocAnnotationTable(
      [
        { annotationPath: "bad.xml", xmlText: "<not valid xml <<<" },
        { annotationPath: "Annotations/0001.xml", xmlText: singleObjectXml },
      ],
      ["JPEGImages/0001.jpg"],
    );
    expect(df.rowCount).toBe(1);
    expect(col(df, "category_name")?.values).toEqual(["cat"]);
  });

  it("handles an empty file list, producing a real zero-row, header-only table", async () => {
    const df = await buildVocAnnotationTable([], []);
    expect(df.rowCount).toBe(0);
    expect(col(df, "annotation_id")).toBeDefined();
  });
});
