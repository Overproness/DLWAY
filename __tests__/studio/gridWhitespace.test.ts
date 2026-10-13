import { describe, it, expect } from "vitest";
import { hasHiddenWhitespace, whitespaceSegments } from "../../components/studio/grid/whitespace";

const shown = (text: string) => whitespaceSegments(text).map((s) => s.text).join("");
const marks = (text: string) => whitespaceSegments(text).filter((s) => s.mark).map((s) => s.text);

describe("making whitespace visible", () => {
  it("leaves ordinary text, with single spaces between words, as it is", () => {
    expect(whitespaceSegments("hello world")).toEqual([{ text: "hello world", mark: false }]);
    expect(hasHiddenWhitespace("hello world")).toBe(false);
    expect(hasHiddenWhitespace("")).toBe(false);
  });

  it("marks a space at either end, however many", () => {
    expect(shown(" Oslo")).toBe("·Oslo");
    expect(shown("Oslo ")).toBe("Oslo·");
    expect(shown("  Oslo   ")).toBe("··Oslo···");
    expect(whitespaceSegments("Oslo ")).toEqual([{ text: "Oslo", mark: false }, { text: "·", mark: true }]);
    expect(hasHiddenWhitespace("Oslo ")).toBe(true);
  });

  it("marks two or more spaces in a row, but not a single one between words", () => {
    expect(shown("New  York")).toBe("New··York");
    expect(shown("a b  c")).toBe("a b··c");
    expect(marks("a b  c")).toEqual(["··"]);
  });

  it("marks tabs, line breaks (a CRLF is one) and non-breaking spaces", () => {
    expect(shown("a\tb")).toBe("a→b");
    expect(shown("a\nb")).toBe("a↵b");
    expect(shown("a\r\nb")).toBe("a↵b");
    expect(shown("a\rb")).toBe("a↵b");
    expect(shown("a b")).toBe("a⍽b");
    expect(marks("x\t\n y")).toEqual(["→↵"]);
  });

  it("a cell of only spaces is all marks", () => {
    expect(whitespaceSegments("   ")).toEqual([{ text: "···", mark: true }]);
    expect(whitespaceSegments(" ")).toEqual([{ text: "·", mark: true }]);
  });

  it("keeps every character of the text in order, only drawing whitespace differently", () => {
    const text = " a  b\tc\nd e ";
    expect(shown(text).replace(/[·→↵⍽]/g, "_")).toBe("_a__b_c_d_e_");
    expect(whitespaceSegments(text).map((s) => s.text).join("").length).toBe(text.length);
  });
});
