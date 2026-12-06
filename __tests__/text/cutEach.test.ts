// A column of texts is cut a chunk at a time, in one pass over the texts joined with a paragraph separator (lib/text/tokenize.ts: one `segment()` call a text made the
// renderer hold gigabytes over a million reviews). The words and sentences must be the very ones each text gives alone. Every case compares the chunked function with the
// per-text one, over texts made to break the separator: marks and joiners at the ends, lone surrogates, line breaks of every kind, abbreviations, numbers, and the scripts the
// platform cuts with a dictionary.
import { describe, expect, it } from "vitest";
import { cleanTokens, cleanTokensEach, sentences, sentencesEach, words, wordsEach } from "../../lib/text/tokenize";

const PIECES = [
  "a", "b", "Z", "é", "ß", "1", "22", "3.14", "2,5", " ", "  ", "\t", ".", ",", "!", "?", "'", "’", "\"", "-", "–", ":", ";", "(", ")", "…", "%", "_",
  "\r", "\n", "\r\n", "\u0085", " ", " ", "‍", "‌", "́", "̈", "️", "﻿",
  "Dr.", "p.m.", "e.g.", "U.S.A.", "don't", "can’t", "rock'n'roll", "x-ray", "1,000.50", "a.b", "3:30",
  "😀", "👨‍👩‍👧", "🇵🇰", "\ud800", "\udc00", "\ud83d", "\ude00",
  "Привет", "мир", "γειά", "Σ", "שלום", "مرحبا", "नमस्ते", "한국어", "ひらがな", "カタカナ", "日本語", "中文测试", "สวัสดีครับ", "ສະບາຍດີ", "မြန်မာ", "ភាសាខ្មែរ",
];

function rng(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
}

function randomTexts(count: number, seed: number): string[] {
  const next = rng(seed);
  return Array.from({ length: count }, () => {
    const length = Math.floor(next() * 12);
    let text = "";
    for (let i = 0; i < length; i++) text += PIECES[Math.floor(next() * PIECES.length)] + (next() < 0.5 ? " " : "");
    return text;
  });
}

const FIXED = [
  "",
  " ",
  " ",
  "Hello world. How are you? Fine, thanks! Dr. Smith went to Washington at 5 p.m. and left.",
  "It costs 3.50. Really? Yes!",
  "ends with a joiner ‍",
  "́ starts with a mark",
  "😀",
  "tail\r",
  "\nhead",
  "東京で買った商品はとても良いです。这个产品质量很好",
  "สวัสดีครับ ขอบคุณมาก",
];

describe("cutting a column a chunk at a time", () => {
  it("gives each text its own words, as cutting it alone does", () => {
    const texts = [...FIXED, ...randomTexts(6000, 1)];
    const chunked = [...wordsEach(texts)];
    expect(chunked.length).toBe(texts.length);
    texts.forEach((text, i) => expect(chunked[i], JSON.stringify(text)).toEqual(words(text)));
  });

  it("gives each text its own sentences, as cutting it alone does", () => {
    const texts = [...FIXED, ...randomTexts(6000, 2)];
    const chunked = [...sentencesEach(texts)];
    expect(chunked.length).toBe(texts.length);
    texts.forEach((text, i) => expect(chunked[i], JSON.stringify(text)).toEqual(sentences(text)));
  });

  it("cleans each text as it would alone, with every kind of cleaning", () => {
    const texts = [...FIXED, ...randomTexts(2000, 3)];
    const options = [
      {},
      { lowercase: false },
      { removeNumbers: true, minLength: 2 },
      { stopwords: "en" as const, stem: true },
      { stopwords: "en" as const, extraStopwords: ["Dr", "world"], removeNumbers: true, minLength: 3 },
    ];
    for (const o of options) {
      const chunked = [...cleanTokensEach(texts, o)];
      texts.forEach((text, i) => expect(chunked[i], `${JSON.stringify(o)} ${JSON.stringify(text)}`).toEqual(cleanTokens(text, o)));
    }
  });

  it("holds for a locale, and for texts that fill more than one chunk", () => {
    const texts = randomTexts(1300, 4);
    expect([...wordsEach(texts, "de")]).toEqual(texts.map((t) => words(t, "de")));
    expect([...sentencesEach(texts, "ja")]).toEqual(texts.map((t) => sentences(t, "ja")));
    // Long texts: the chunk is cut by characters, not only by the number of texts.
    const long = Array.from({ length: 30 }, (_, i) => `${"word ".repeat(9000)}end ${i}`);
    expect([...wordsEach(long)]).toEqual(long.map((t) => words(t)));
  });

  it("gives a missing text no words, and keeps the order of the rest", () => {
    const column = ["one two", null, undefined, "", "three"];
    expect([...wordsEach(column)]).toEqual([["one", "two"], [], [], [], ["three"]]);
    expect([...sentencesEach(column)]).toEqual([["one two"], [], [], [], ["three"]]);
    expect([...cleanTokensEach(column)]).toEqual([["one", "two"], [], [], [], ["three"]]);
    expect([...wordsEach([])]).toEqual([]);
  });

  it("is not fooled by a separator inside a text", () => {
    const texts = ["alpha beta", "gamma", "delta ", " epsilon zeta"];
    expect([...wordsEach(texts)]).toEqual(texts.map((t) => words(t)));
    expect([...sentencesEach(texts)]).toEqual(texts.map((t) => sentences(t)));
  });
});
