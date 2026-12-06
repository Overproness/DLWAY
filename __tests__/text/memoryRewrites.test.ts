// The text functions were rewritten to hold far less in memory over a column of a million texts (a count for each word instead of a set of documents, the
// phrases of a column counted as they are met, the topic model over typed arrays). They must give exactly what they gave: every case here compares the new
// function with the old one kept word for word in referenceText.ts, on the test corpora and on texts made to break the shortcuts.
import { describe, expect, it } from "vitest";
import { chiSquareTerms, rake, rakeCorpus, topNgrams } from "../../lib/text/keywords";
import { fitLda, fitLdaCorpus, inferTopics, LdaCorpusBuilder, topWords } from "../../lib/text/topics";
import { cleanTokens, sentences, words } from "../../lib/text/tokenize";
import { reviews, tickets, topicCorpus } from "../parity/fixtures/mlData";
import { chiSquareTermsOld, fitLdaOld, rakeOld, topNgramsOld } from "./referenceText";

/** Texts that go wrong when a shortcut is not exact: empty, only breaks, dashes at the ends, a final sigma, numbers, other scripts, repeats, case. */
const AWKWARD = [
  "",
  "   ",
  "...",
  "- a dash first - and a dash between – words — and more",
  "ends with a dash -",
  "ends with a spaced dash - ",
  "ΟΔΥΣΣΕΥΣ Σ",
  "Σοφός ΑΣ",
  "word.\n- next one",
  "Customer service was great. Customer service was bad; the price was fine, though!",
  "3.14 and 2,5 and 100 are numbers, 12abc is not",
  "İstanbul ve ISTANBUL, straße STRASSE",
  "東京で買った商品はとても良いです。这个产品质量很好",
  "the the the and and",
  "Great product (really great) \"quote\" “curly” text",
  "tab\tseparated\ttext\rwith\rcarriage returns",
  "x",
  "A. B. C. D.",
];

const generated = (n: number, seed: number): string[] => {
  let s = seed >>> 0;
  const next = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const vocabulary = "great poor delivery was late quick refund price quality support service very really but never good bad excellent the and not for with".split(" ");
  const breaks = [" ", " ", " ", ", ", ". ", "! ", "? ", " - ", "; ", ": ", "\n"];
  return Array.from({ length: n }, () => {
    const length = Math.floor(next() * 14);
    let out = "";
    for (let i = 0; i < length; i++) {
      let w = vocabulary[Math.floor(next() * vocabulary.length)];
      if (next() < 0.1) w = w.toUpperCase();
      if (next() < 0.05) w = String(Math.floor(next() * 1000));
      out += w + breaks[Math.floor(next() * breaks.length)];
    }
    return out;
  });
};

const CORPORA: Record<string, string[]> = {
  reviews: reviews(600).map((r) => r.text),
  tickets: tickets(400).map((t) => t.text),
  topics: topicCorpus(40).map((t) => t.text),
  awkward: AWKWARD,
  generated: generated(1500, 5),
};

describe("the corpora are not empty answers", () => {
  it("give phrases, n-grams, terms and topics to compare", () => {
    expect(rakeCorpus(CORPORA.reviews).length).toBeGreaterThan(20);
    expect(topNgrams(CORPORA.reviews, 2, { limit: 1000 }).length).toBeGreaterThan(20);
    const labels = CORPORA.generated.map((_, i) => (i % 3 ? "a" : "b"));
    expect(chiSquareTerms(CORPORA.generated, labels, { limit: 1000 }).length).toBeGreaterThan(5);
    expect(fitLda(CORPORA.topics.map((t) => cleanTokens(t, { stopwords: "en", removeNumbers: true, minLength: 2 })), { topics: 3, iterations: 5 }).vocabulary.length).toBeGreaterThan(20);
  });
});

describe("RAKE over a column", () => {
  for (const [name, texts] of Object.entries(CORPORA)) {
    it(`gives what RAKE over the texts joined into one gives (${name})`, () => {
      for (const language of ["en", "de"] as const) {
        expect(rakeCorpus(texts, { language })).toEqual(rakeOld(texts.join(".\n"), { language }));
      }
    });
  }

  it("is the same function for one text", () => {
    for (const t of AWKWARD) expect(rake(t)).toEqual(rakeOld(t));
    for (const t of CORPORA.reviews.slice(0, 100)) expect(rake(t, { minLength: 3, maxWords: 2 })).toEqual(rakeOld(t, { minLength: 3, maxWords: 2 }));
  });

  it("takes the options the same way", () => {
    const texts = CORPORA.generated;
    expect(rakeCorpus(texts, { maxWords: 2, minLength: 3 })).toEqual(rakeOld(texts.join(".\n"), { maxWords: 2, minLength: 3 }));
    expect(rakeCorpus([])).toEqual(rakeOld(""));
  });
});

describe("n-grams", () => {
  for (const [name, texts] of Object.entries(CORPORA)) {
    it(`count the documents of each as before (${name})`, () => {
      for (const n of [1, 2, 3]) {
        expect(topNgrams(texts, n, { limit: 100000 })).toEqual(topNgramsOld(texts, n, { limit: 100000 }));
        expect(topNgrams(texts, n, { language: "en", limit: 7, minCount: 2 })).toEqual(topNgramsOld(texts, n, { language: "en", limit: 7, minCount: 2 }));
      }
    });
  }
});

describe("chi-squared terms", () => {
  const labelled = (texts: string[], classes: string[]): string[] => texts.map((_, i) => classes[(i * 7 + (i % 3)) % classes.length]);
  for (const [name, texts] of Object.entries(CORPORA)) {
    it(`give the terms and numbers they gave (${name})`, () => {
      for (const classes of [["pos", "neg"], ["a", "b", "c", "d"], ["only"]]) {
        const labels = labelled(texts, classes);
        for (const options of [{}, { language: "en" as const, limit: 10 }, { minDocuments: 1, limit: 100000 }]) {
          expect(chiSquareTerms(texts, labels, options)).toEqual(chiSquareTermsOld(texts, labels, options));
        }
      }
    });
  }

  it("counts a document with no label, or a label that is the same as another, as before", () => {
    const texts = CORPORA.generated.slice(0, 300);
    const labels = texts.map((_, i) => (i % 5 === 0 ? "" : i % 2 ? "x" : "y"));
    expect(chiSquareTerms(texts, labels)).toEqual(chiSquareTermsOld(texts, labels));
    // Fewer labels than texts: the rest have no class but still count as documents with the term.
    expect(chiSquareTerms(texts, labels.slice(0, 200))).toEqual(chiSquareTermsOld(texts, labels.slice(0, 200)));
    expect(chiSquareTerms(texts, [])).toEqual(chiSquareTermsOld(texts, []));
    expect(chiSquareTerms([], [])).toEqual([]);
  });

  it("gives the same with many classes, where it keeps lists of documents instead of a table", () => {
    const texts = CORPORA.generated.slice(0, 700);
    for (const classes of [64, 65, 300]) {
      const labels = texts.map((_, i) => `c${(i * 13) % classes}`);
      for (const options of [{}, { minDocuments: 1, limit: 100000 }]) {
        expect(chiSquareTerms(texts, labels, options)).toEqual(chiSquareTermsOld(texts, labels, options));
      }
      // Fewer labels than texts, and a text with no label: the same on both sides of the limit.
      expect(chiSquareTerms(texts, labels.slice(0, 500), { minDocuments: 1, limit: 100000 })).toEqual(chiSquareTermsOld(texts, labels.slice(0, 500), { minDocuments: 1, limit: 100000 }));
    }
    // One class for each text (an id column used as the label).
    const ids = texts.map((_, i) => `id${i}`);
    expect(chiSquareTerms(texts, ids, { minDocuments: 1, limit: 100000 })).toEqual(chiSquareTermsOld(texts, ids, { minDocuments: 1, limit: 100000 }));
  });

  it("grows its tables past their first size", () => {
    // More distinct terms than the table starts with (1,024).
    const texts = Array.from({ length: 400 }, (_, i) => Array.from({ length: 8 }, (_, j) => `term${i * 8 + j} common${j}`).join(" "));
    const labels = texts.map((_, i) => (i % 2 ? "odd" : "even"));
    expect(chiSquareTerms(texts, labels, { minDocuments: 1, limit: 100000 })).toEqual(chiSquareTermsOld(texts, labels, { minDocuments: 1, limit: 100000 }));
  });
});

describe("the topic model", () => {
  const documentsOf = (texts: string[]): string[][] => texts.map((t) => cleanTokens(t, { stopwords: "en", removeNumbers: true, minLength: 2 }));
  for (const name of ["reviews", "tickets", "topics", "awkward"]) {
    it(`fits the same model as before (${name})`, () => {
      const documents = documentsOf(CORPORA[name]);
      for (const options of [{ topics: 3, iterations: 30, seed: 42, minCount: 2 }, { topics: 5, iterations: 20, seed: 7, minCount: 1 }, { topics: 2, iterations: 10, minCount: 50 }]) {
        const fresh = fitLda(documents, options);
        const old = fitLdaOld(documents, options);
        expect(fresh).toEqual(old);
        expect(topWords(fresh, 5)).toEqual(topWords(old, 5));
      }
    });
  }

  it("fits from a corpus collected a document at a time, as from the lists", () => {
    const documents = documentsOf(CORPORA.generated);
    const builder = new LdaCorpusBuilder();
    for (const d of documents) builder.add(d);
    const corpus = builder.build();
    expect(corpus.offsets.length).toBe(documents.length + 1);
    const options = { topics: 4, iterations: 15, seed: 3, minCount: 2, alpha: 0.2, beta: 0.05 };
    expect(fitLdaCorpus(corpus, options)).toEqual(fitLdaOld(documents, options));
  });

  it("copes with no words at all, with empty documents, and with documents that grow the builder's arrays", () => {
    expect(fitLda([], { topics: 3 })).toEqual(fitLdaOld([], { topics: 3 }));
    expect(fitLda([[], [], []], { topics: 3 })).toEqual(fitLdaOld([[], [], []], { topics: 3 }));
    const many = Array.from({ length: 6000 }, (_, i) => (i % 7 === 0 ? [] : [`w${i % 40}`, `w${(i * 3) % 40}`, "shared", "shared"]));
    const options = { topics: 3, iterations: 4, seed: 9, minCount: 1 };
    expect(fitLda(many, options)).toEqual(fitLdaOld(many, options));
    const one = Array.from({ length: 70000 }, (_, i) => `x${i % 90}`);
    const builder = new LdaCorpusBuilder();
    builder.add(one);
    builder.add(["x1", "x2"]);
    const model = fitLdaCorpus(builder.build(), { topics: 2, iterations: 2, minCount: 1 });
    expect(model).toEqual(fitLdaOld([one, ["x1", "x2"]], { topics: 2, iterations: 2, minCount: 1 }));
  });

  it("still folds a new document into a fitted model", () => {
    const documents = documentsOf(CORPORA.topics);
    const options = { topics: 4, iterations: 25, seed: 11, minCount: 2 };
    const fresh = fitLda(documents, options);
    const old = fitLdaOld(documents, options);
    const text = documents[3];
    expect(inferTopics(fresh, text)).toEqual(inferTopics(old, text));
  });
});

describe("tokenising with one segmenter kept", () => {
  const samples = ["Don't panic: it's only 5 minutes, isn't it?", "Dr. Smith arrived at 5 p.m. He sat down.", "東京で買った商品はとても良いです。", "สินค้าดีมาก ส่งเร็ว", ""];
  const freshWords = (text: string, locale = "und"): string[] => [...new Intl.Segmenter(locale, { granularity: "word" }).segment(text)].filter((s) => s.isWordLike).map((s) => s.segment);

  it("gives the words a new segmenter gives, for any locale in any order", () => {
    for (const locale of [undefined, "en", "zh", "ja", "th", "und", "en", "ja"]) for (const text of samples) expect(words(text, locale)).toEqual(freshWords(text, locale));
  });

  it("gives the same sentences the second time, and between other locales", () => {
    const first = samples.map((t) => sentences(t, "en"));
    for (const locale of ["ja", "th", "und", undefined]) for (const t of samples) sentences(t, locale);
    expect(samples.map((t) => sentences(t, "en"))).toEqual(first);
    expect(sentences("Dr. Smith arrived at 5 p.m. He sat down.")).toEqual(["Dr. Smith arrived at 5 p.m. He sat down."]);
  });

  it("refuses a locale it cannot read, every time", () => {
    expect(() => words("a", "not a locale")).toThrow();
    expect(() => words("a", "not a locale")).toThrow();
  });
});
