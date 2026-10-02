import { describe, it, expect } from "vitest";
import { parseCoco, parseVocXml, parseYoloLabels, parseLabelMe } from "../../lib/dataHub/parse/annotations";

describe("parseCoco", () => {
  it("joins annotations against images and categories by id", () => {
    const coco = {
      images: [{ id: 1, file_name: "a.jpg", width: 640, height: 480 }],
      categories: [{ id: 10, name: "cat" }],
      annotations: [
        { id: 100, image_id: 1, category_id: 10, bbox: [1, 2, 3, 4], area: 12, iscrowd: 0 },
      ],
    };
    const { headers, rows } = parseCoco(JSON.stringify(coco));
    expect(rows).toHaveLength(1);
    const get = (name: string) => rows[0][headers.indexOf(name)];
    expect(get("file_name")).toBe("a.jpg");
    expect(get("category")).toBe("cat");
    expect(get("bbox")).toBe("[1,2,3,4]");
    expect(get("width")).toBe(640);
  });

  it("falls back to the raw category id when categories are missing", () => {
    const coco = {
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [{ id: 1, image_id: 1, category_id: 5, bbox: [] }],
    };
    const { headers, rows } = parseCoco(JSON.stringify(coco));
    expect(rows[0][headers.indexOf("category")]).toBe("5");
  });
});

describe("parseVocXml", () => {
  it("produces one row per labeled object", () => {
    const xml = `<annotation>
      <filename>img.jpg</filename>
      <size><width>500</width><height>375</height></size>
      <object><name>dog</name><bndbox><xmin>10</xmin><ymin>20</ymin><xmax>100</xmax><ymax>200</ymax></bndbox></object>
      <object><name>cat</name><bndbox><xmin>5</xmin><ymin>5</ymin><xmax>50</xmax><ymax>50</ymax></bndbox></object>
    </annotation>`;
    const { headers, rows } = parseVocXml(xml, "img.xml");
    expect(rows).toHaveLength(2);
    expect(rows[0][headers.indexOf("category")]).toBe("dog");
    expect(rows[1][headers.indexOf("category")]).toBe("cat");
    expect(rows[0][headers.indexOf("xmax")]).toBe(100);
  });

  it("handles a single object without an array wrapper", () => {
    const xml = `<annotation><filename>x.jpg</filename><object><name>a</name><bndbox><xmin>1</xmin><ymin>1</ymin><xmax>2</xmax><ymax>2</ymax></bndbox></object></annotation>`;
    const { rows } = parseVocXml(xml, "x.xml");
    expect(rows).toHaveLength(1);
  });
});

describe("parseYoloLabels", () => {
  it("parses normalized class/bbox lines", () => {
    const text = "0 0.5 0.5 0.2 0.3\n1 0.1 0.2 0.05 0.05\n";
    const { headers, rows } = parseYoloLabels(text, "img.txt");
    expect(rows).toHaveLength(2);
    expect(rows[0][headers.indexOf("class_id")]).toBe(0);
    expect(rows[0][headers.indexOf("x_center")]).toBe(0.5);
    expect(rows[1][headers.indexOf("class_id")]).toBe(1);
  });

  it("skips malformed lines", () => {
    const text = "0 0.5 0.5 0.2 0.3\nnot a valid line\n";
    const { rows } = parseYoloLabels(text, "img.txt");
    expect(rows).toHaveLength(1);
  });
});

describe("parseLabelMe", () => {
  it("produces one row per shape", () => {
    const doc = {
      imagePath: "img.jpg",
      imageWidth: 800,
      imageHeight: 600,
      shapes: [
        { label: "person", shape_type: "polygon", points: [[1, 2], [3, 4]] },
        { label: "car", shape_type: "rectangle", points: [[0, 0], [10, 10]] },
      ],
    };
    const { headers, rows } = parseLabelMe(JSON.stringify(doc), "img.json");
    expect(rows).toHaveLength(2);
    expect(rows[0][headers.indexOf("label")]).toBe("person");
    expect(rows[1][headers.indexOf("shape_type")]).toBe("rectangle");
  });
});
