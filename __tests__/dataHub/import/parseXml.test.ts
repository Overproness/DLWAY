import { describe, expect, it } from "vitest";
import { parseXml } from "../../../lib/dataHub/import/semiStructured";

describe("parseXml (no library)", () => {
  it("reads elements, attributes, repeated children and text", () => {
    const doc = parseXml('<?xml version="1.0"?><orders><order id="7" status="Open"><qty>3</qty><note>a &amp; b</note></order><order id="8"><qty>1.5</qty></order></orders>');
    expect(doc).toEqual({ orders: { order: [{ "@id": 7, "@status": "Open", qty: 3, note: "a & b" }, { "@id": 8, qty: 1.5 }] } });
  });

  it("keeps an element with attributes and text, empty and self-closing elements, CDATA and entities", () => {
    expect(parseXml('<a><price currency="EUR">12.50</price><empty/><also></also><raw><![CDATA[1 < 2]]></raw><esc>&lt;x&gt; &#65;&#x42;</esc></a>')).toEqual({ a: { price: { "@currency": "EUR", "#text": 12.5 }, empty: "", also: "", raw: "1 < 2", esc: "<x> AB" } });
  });

  it("leaves an id with a leading zero and a true/false as text, and drops comments", () => {
    expect(parseXml("<r><!-- note --><id>007</id><ok>true</ok><n>-4</n></r>")).toEqual({ r: { id: "007", ok: "true", n: -4 } });
  });

  it("removes namespace prefixes (and xmlns declarations) unless asked to keep them", () => {
    const xml = '<ns:feed xmlns:ns="urn:x"><ns:entry ns:id="1">hello</ns:entry></ns:feed>';
    expect(parseXml(xml)).toEqual({ feed: { entry: { "@id": 1, "#text": "hello" } } });
    expect(parseXml(xml, { stripNamespaces: false })).toEqual({ "ns:feed": { "@xmlns:ns": "urn:x", "ns:entry": { "@ns:id": 1, "#text": "hello" } } });
  });

  it("can leave attributes out, and refuses XML that is not closed", () => {
    expect(parseXml('<a x="1"><b>2</b></a>', { attributes: false })).toEqual({ a: { b: 2 } });
    expect(() => parseXml("<a><b></a>")).toThrow(/closes/);
    expect(() => parseXml("<a><b>")).toThrow(/still open/);
  });
});
