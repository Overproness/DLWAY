// Rule-based tagging of text: entities, parts of speech and a dictionary. The entity and part-of-speech samples are tagged by hand; the tests hold the tagger to them, so a change that makes it worse shows.
import { describe, expect, it } from "vitest";
import { dictionaryTags, findEntities, parseDictionary, tagWords, type PosTag } from "../../lib/text/tagging";

const text = `Dr. Jane Wilson of Acme Corp. flew from London to Paris on March 3, 2024 at 9:30 am. She paid $1,200 and met Maria Garcia, the CEO of Globex Inc., about a 15% discount. Contact jane@acme.com or visit https://acme.com. The Bank of England said inflation fell in 2023.`;
const gold: [string, string][] = [
  ["PERSON", "Jane Wilson"],
  ["ORG", "Acme Corp"],
  ["PLACE", "London"],
  ["PLACE", "Paris"],
  ["DATE", "March 3, 2024"],
  ["TIME", "9:30 am"],
  ["MONEY", "$1,200"],
  ["PERSON", "Maria Garcia"],
  ["ORG", "Globex Inc"],
  ["PERCENT", "15%"],
  ["EMAIL", "jane@acme.com"],
  ["URL", "https://acme.com"],
  ["ORG", "Bank of England"],
  ["DATE", "2023"],
];

describe("named entities", () => {
  const found = findEntities(text);
  const pairs = found.map((e) => `${e.type}|${e.text}`);

  it("finds the people, organisations, places, dates, times, amounts, addresses and numbers of a paragraph", () => {
    const expected = gold.map(([t, s]) => `${t}|${s}`);
    const hit = expected.filter((e) => pairs.includes(e)).length;
    const precision = hit / pairs.length;
    const recall = hit / expected.length;
    expect(recall, `missed: ${expected.filter((e) => !pairs.includes(e)).join(", ")}`).toBeGreaterThanOrEqual(0.9);
    expect(precision, `extra: ${pairs.filter((e) => !expected.includes(e)).join(", ")}`).toBeGreaterThanOrEqual(0.85);
  });

  it("gives each entity its place in the text, in order, without overlaps", () => {
    for (const e of found) expect(text.slice(e.start, e.end)).toBe(e.text);
    for (let i = 1; i < found.length; i++) expect(found[i].start).toBeGreaterThanOrEqual(found[i - 1].end);
  });

  it("does not take the capital of a sentence's first word for a name, and keeps a title out of a person's name", () => {
    expect(findEntities("The report was long. Today the weather is fine.")).toEqual([]);
    expect(findEntities("Mr. Alan Turing worked in Manchester.").filter((e) => e.type === "PERSON").map((e) => e.text)).toEqual(["Alan Turing"]);
  });

  it("can be limited to some kinds", () => {
    expect(findEntities(text, ["EMAIL", "URL"]).map((e) => e.text)).toEqual(["jane@acme.com", "https://acme.com"]);
  });

  it("reads other shapes of dates, amounts and phone numbers", () => {
    const e = findEntities("Paid 40 euros on 2024-05-06 and 06/05/2024; call +44 20 7946 0958 before 5 pm, 3.5 percent more.");
    const has = (type: string, s: string): boolean => e.some((x) => x.type === type && x.text === s);
    expect(has("MONEY", "40 euros")).toBe(true);
    expect(has("DATE", "2024-05-06")).toBe(true);
    expect(has("DATE", "06/05/2024")).toBe(true);
    expect(has("PHONE", "+44 20 7946 0958")).toBe(true);
    expect(has("TIME", "5 pm")).toBe(true);
    expect(has("PERCENT", "3.5 percent")).toBe(true);
  });
});

const POS_GOLD: [string, PosTag[]][] = [
  ["The company announced a new product on Monday .", ["DET", "NOUN", "VERB", "DET", "ADJ", "NOUN", "ADP", "PROPN", "PUNCT"]],
  ["She quickly opened the large window and looked outside .", ["PRON", "ADV", "VERB", "DET", "ADJ", "NOUN", "CCONJ", "VERB", "ADV", "PUNCT"]],
  ["Many people want to buy cheaper products .", ["ADJ", "NOUN", "VERB", "PART", "VERB", "ADJ", "NOUN", "PUNCT"]],
  ["The government is planning to raise taxes next year .", ["DET", "NOUN", "AUX", "VERB", "PART", "VERB", "NOUN", "ADJ", "NOUN", "PUNCT"]],
  ["John Smith lives in Berlin and works at a small bank .", ["PROPN", "PROPN", "VERB", "ADP", "PROPN", "CCONJ", "VERB", "ADP", "DET", "ADJ", "NOUN", "PUNCT"]],
  ["They have been very careful with the money .", ["PRON", "AUX", "AUX", "ADV", "ADJ", "ADP", "DET", "NOUN", "PUNCT"]],
  ["Researchers found that prices rose sharply in 2020 .", ["NOUN", "VERB", "SCONJ", "NOUN", "VERB", "ADV", "ADP", "NUM", "PUNCT"]],
  ["A friendly teacher gave every student a book .", ["DET", "ADJ", "NOUN", "VERB", "DET", "NOUN", "DET", "NOUN", "PUNCT"]],
  ["We should not ignore the growing problem .", ["PRON", "AUX", "PART", "VERB", "DET", "ADJ", "NOUN", "PUNCT"]],
  ["The old man walked slowly to the station because he was tired .", ["DET", "ADJ", "NOUN", "VERB", "ADV", "ADP", "DET", "NOUN", "SCONJ", "PRON", "AUX", "ADJ", "PUNCT"]],
  ["Our team will present the results to the board next week .", ["PRON", "NOUN", "AUX", "VERB", "DET", "NOUN", "ADP", "DET", "NOUN", "ADJ", "NOUN", "PUNCT"]],
  ["Prices are rising because demand is strong .", ["NOUN", "AUX", "VERB", "SCONJ", "NOUN", "AUX", "ADJ", "PUNCT"]],
];

describe("parts of speech", () => {
  it("tags a hand-tagged sample of ordinary English with the universal tags, at least nine words in ten right", () => {
    let right = 0;
    let total = 0;
    const wrong: string[] = [];
    for (const [sentence, tags] of POS_GOLD) {
      const got = tagWords(sentence);
      expect(got.map((g) => g.word)).toHaveLength(tags.length);
      got.forEach((g, i) => {
        total++;
        if (g.tag === tags[i]) right++;
        else wrong.push(`${g.word}: ${g.tag} (wanted ${tags[i]})`);
      });
    }
    expect(right / total, wrong.join("; ")).toBeGreaterThanOrEqual(0.9);
  });

  it("gives every word its place in the text", () => {
    const sentence = "The cat sat on the mat.";
    for (const t of tagWords(sentence)) expect(sentence.slice(t.start, t.end)).toBe(t.word);
  });
});

describe("dictionary tagger", () => {
  const dictionary = parseDictionary("# products\nwidget pro = PRODUCT\nwidget = PRODUCT\nacme corp = COMPETITOR\nhelp desk; TEAM\nrefund");
  it("reads one entry a line, with a label after = or ;, and the label TERM for a bare phrase", () => {
    expect(dictionary).toEqual([
      { phrase: "widget pro", label: "PRODUCT" },
      { phrase: "widget", label: "PRODUCT" },
      { phrase: "acme corp", label: "COMPETITOR" },
      { phrase: "help desk", label: "TEAM" },
      { phrase: "refund", label: "TERM" },
    ]);
  });
  it("labels the phrases it finds, longest first, whole words only, without regard to case", () => {
    const found = dictionaryTags("The Widget Pro beats ACME Corp; ask the help  desk for a refund on a widget. Widgets are sold elsewhere, and widgetry is not a word.", dictionary);
    expect(found.map((e) => `${e.type}|${e.text}`)).toEqual(["PRODUCT|Widget Pro", "COMPETITOR|ACME Corp", "TEAM|help  desk", "TERM|refund", "PRODUCT|widget"]);
    expect(dictionaryTags("Widget and widget", dictionary, { matchCase: true }).map((e) => e.text)).toEqual(["widget"]);
  });
});
