import { describe, it, expect } from "vitest";
import { sniffFormat } from "../../lib/dataHub/formats/sniff";

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("sniffFormat content detection for annotation formats", () => {
  it("detects a COCO-style .json as coco, overriding the generic json extension", () => {
    const coco = JSON.stringify({
      images: [{ id: 1, file_name: "a.jpg" }],
      annotations: [{ id: 1, image_id: 1, category_id: 1, bbox: [0, 0, 1, 1] }],
      categories: [{ id: 1, name: "x" }],
    });
    const result = sniffFormat({ name: "instances.json", size: coco.length, head: bytes(coco) });
    expect(result.formatId).toBe("coco");
    expect(result.matchedBy).toBe("content");
  });

  it("detects a LabelMe-style .json as labelme", () => {
    const labelme = JSON.stringify({ imagePath: "a.jpg", shapes: [{ label: "x", points: [[0, 0]] }] });
    const result = sniffFormat({ name: "a.json", size: labelme.length, head: bytes(labelme) });
    expect(result.formatId).toBe("labelme");
  });

  it("leaves a plain JSON object as json", () => {
    const plain = JSON.stringify({ a: 1, b: 2 });
    const result = sniffFormat({ name: "data.json", size: plain.length, head: bytes(plain) });
    expect(result.formatId).toBe("json");
  });

  it("detects a Pascal VOC .xml as voc", () => {
    const voc = `<annotation><filename>a.jpg</filename><object><name>dog</name><bndbox><xmin>1</xmin></bndbox></object></annotation>`;
    const result = sniffFormat({ name: "a.xml", size: voc.length, head: bytes(voc) });
    expect(result.formatId).toBe("voc");
  });

  it("leaves a plain XML document as xml", () => {
    const xml = `<root><item>1</item></root>`;
    const result = sniffFormat({ name: "a.xml", size: xml.length, head: bytes(xml) });
    expect(result.formatId).toBe("xml");
  });

  it("detects a YOLO label .txt from its 5-numeric-column content, overriding the weak txt match", () => {
    const yolo = "0 0.5 0.5 0.2 0.3\n1 0.1 0.2 0.05 0.05\n";
    const result = sniffFormat({ name: "img.txt", size: yolo.length, head: bytes(yolo) });
    expect(result.formatId).toBe("yolo");
    expect(result.matchedBy).toBe("content");
  });

  it("leaves ordinary prose .txt as txt", () => {
    const prose = "This is just a regular text file.\nWith a couple of lines.\n";
    const result = sniffFormat({ name: "notes.txt", size: prose.length, head: bytes(prose) });
    expect(result.formatId).toBe("txt");
  });
});
