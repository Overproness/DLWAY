import { describe, it, expect } from "vitest";
import { parseXMLTable } from "../../lib/dataHub/parse/xml";

describe("parseXMLTable", () => {
  it("auto-detects the repeated record element and flattens fields", () => {
    const xml = `
      <root>
        <records>
          <record><id>1</id><name>Alice</name></record>
          <record><id>2</id><name>Bob</name></record>
        </records>
      </root>
    `;
    const { headers, rows, recordPath } = parseXMLTable(xml);
    expect(headers.sort()).toEqual(["id", "name"]);
    expect(rows).toHaveLength(2);
    expect(recordPath).toBe("root.records.record");
    const idCol = headers.indexOf("id");
    expect(rows.map((r) => r[idCol])).toEqual([1, 2]);
  });

  it("exposes attributes with an @ prefix", () => {
    const xml = `<items><item id="1" name="a"/><item id="2" name="b"/></items>`;
    const { headers, rows } = parseXMLTable(xml);
    expect(headers).toEqual(expect.arrayContaining(["@id", "@name"]));
    const idCol = headers.indexOf("@id");
    expect(rows.map((r) => r[idCol])).toEqual([1, 2]);
  });

  it("flattens nested elements with dot-joined names", () => {
    const xml = `
      <people>
        <person><name><first>Alice</first><last>Zhao</last></name></person>
        <person><name><first>Bob</first><last>Lee</last></name></person>
      </people>
    `;
    const { headers, rows } = parseXMLTable(xml);
    expect(headers.sort()).toEqual(["name.first", "name.last"]);
    const firstCol = headers.indexOf("name.first");
    expect(rows.map((r) => r[firstCol])).toEqual(["Alice", "Bob"]);
  });

  it("honors an explicit record path override", () => {
    const xml = `<a><b><c><item><x>1</x></item><item><x>2</x></item></c></b></a>`;
    const { rows } = parseXMLTable(xml, "a.b.c.item");
    expect(rows).toHaveLength(2);
  });
});
