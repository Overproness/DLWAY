import { describe, it, expect } from "vitest";
import { parseSrt, parseVtt, parseSrtTable } from "../../lib/dataHub/parse/subtitles";

describe("parseSrt", () => {
  it("parses indexed SRT cue blocks with comma millisecond separators", () => {
    const srt = [
      "1",
      "00:00:01,000 --> 00:00:03,500",
      "Hello there.",
      "",
      "2",
      "00:01:02,250 --> 00:01:05,000",
      "Second line.",
      "Continued.",
    ].join("\n");
    const cues = parseSrt(srt);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ index: 1, start_ms: 1000, end_ms: 3500, text: "Hello there." });
    expect(cues[1].start_ms).toBe(62250);
    expect(cues[1].text).toBe("Second line. Continued.");
  });
});

describe("parseVtt", () => {
  it("parses WEBVTT cues using dot millisecond separators", () => {
    const vtt = ["WEBVTT", "", "00:00:01.000 --> 00:00:02.000", "Hi"].join("\n");
    const cues = parseVtt(vtt);
    expect(cues).toHaveLength(1);
    expect(cues[0]).toEqual({ index: 1, start_ms: 1000, end_ms: 2000, text: "Hi" });
  });

  it("handles cue identifiers before the timestamp line", () => {
    const vtt = ["WEBVTT", "", "cue-1", "00:00:00.500 --> 00:00:01.500", "Named cue"].join("\n");
    const cues = parseVtt(vtt);
    expect(cues[0].text).toBe("Named cue");
  });
});

describe("parseSrtTable", () => {
  it("produces a document table with start_ms/end_ms columns", () => {
    const srt = ["1", "00:00:00,000 --> 00:00:01,000", "Cue text"].join("\n");
    const { headers, rows } = parseSrtTable(srt, "movie.srt");
    expect(headers).toEqual([
      "doc_id",
      "source_file",
      "location",
      "text",
      "char_count",
      "token_estimate",
      "start_ms",
      "end_ms",
    ]);
    const textCol = headers.indexOf("text");
    expect(rows[0][textCol]).toBe("Cue text");
  });
});
