import { describe, it, expect, beforeAll } from "vitest";
import { JSDOM } from "jsdom";
import { parseHtml } from "../../lib/dataHub/parse/html";

// parseHtml uses the browser-native DOMParser; polyfill it with jsdom's implementation
// for this Node-environment test run (jsdom is already a project dependency).
beforeAll(() => {
  const dom = new JSDOM("");
  (globalThis as unknown as { DOMParser: typeof DOMParser }).DOMParser = dom.window.DOMParser;
});

describe("parseHtml", () => {
  it("converts simple HTML into a single document row of markdown text", () => {
    const html = "<html><body><h1>Hello</h1><p>World</p></body></html>";
    const { headers, rows } = parseHtml(html, "page.html");
    expect(headers).toEqual(["doc_id", "source_file", "location", "text", "char_count", "token_estimate"]);
    expect(rows).toHaveLength(1);
    const textCol = headers.indexOf("text");
    const text = String(rows[0][textCol]);
    expect(text).toContain("Hello");
    expect(text).toContain("World");
  });

  it("sets doc_id and source_file to the given file name", () => {
    const { headers, rows } = parseHtml("<p>x</p>", "article.html");
    const docIdCol = headers.indexOf("doc_id");
    expect(rows[0][docIdCol]).toBe("article.html");
  });
});
