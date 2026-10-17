// P11 Stage A (text mining) and Stage E (documents and images). References in fixtures/textReference.json come from NLTK (Porter, the MARTIN_EXTENSIONS mode), scikit-learn (TF-IDF, cosine), SciPy (chi-squared) and VADER (the lexicon
// sentiment that the step follows); the corpora are made from a seed in fixtures/mlData.ts, with the truth they were written with.
import { beforeAll, describe, expect } from "vitest";
import { runOnFrame, step, pipelineOf } from "./harness/recipe";
import { audited, near, ok, outOfScope } from "./harness/parity";
import { names, values } from "./harness/golden";
import { reviews, SENTENCES_BY_LANGUAGE, tickets, topicCorpus } from "./fixtures/mlData";
import reference from "./fixtures/textReference.json";
import { porterStem } from "../../lib/text/porter";
import { cleanTokens, ngrams, sentences, words } from "../../lib/text/tokenize";
import { STOPWORDS, STOP_LANGUAGES } from "../../lib/text/stopwords";
import { detectLanguage } from "../../lib/text/language";
import { scoreSentiment } from "../../lib/text/sentiment";
import { chiSquareTerms, rake, topNgrams } from "../../lib/text/keywords";
import { fitLda, inferTopics, topWords } from "../../lib/text/topics";
import { cosine, similarity, tfidfVectors } from "../../lib/text/similarity";
import { classificationMetrics } from "../../lib/ml/metrics";
import { node, runClassicalScript } from "../helpers/classicalHarness";
import { buildClassicalModelFile } from "../../lib/ml/classical/file";
import { scoreClassicalRecords } from "../../lib/ml/classical/score";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { parseMarkdown } from "../../lib/dataHub/parse/markdown";
import { extractPdfTables, unionPdfTables } from "../../lib/dataHub/parse/pdfTables";
import { parsePdfDocument } from "../../lib/dataHub/parse/pdfDocument";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

beforeAll(() => {
  // pdfjs references a browser class when it loads; the minimum stub lets it load under Node.
  const g = globalThis as unknown as { DOMMatrix?: unknown };
  if (!g.DOMMatrix) g.DOMMatrix = class DOMMatrixStub {};
});

const col = (df: DataFrame, name: string): (string | number | boolean | null)[] => df.columns.find((c) => c.name === name)!.values as (string | number | boolean | null)[];
const txt = (name: string, v: (string | null)[]) => ({ name, type: "string" as const, values: v });
const frame = (...columns: DataFrame["columns"]): DataFrame => ({ rowCount: columns[0].values.length, columns });

/** Whether two labelings split the points the same way, whatever the numbers are. */
function sameSplit(a: readonly number[], b: readonly number[]): boolean {
  const f = new Map<number, number>();
  const g = new Map<number, number>();
  for (let i = 0; i < a.length; i++) {
    if ((f.get(a[i]) ?? b[i]) !== b[i] || (g.get(b[i]) ?? a[i]) !== a[i]) return false;
    f.set(a[i], b[i]);
    g.set(b[i], a[i]);
  }
  return true;
}

describe("P11 Stage A — text mining & NLP", () => {
  ok("P11.S001", "Strings to documents: a text file becomes rows of document id, source, location (paragraph) and text, with the length", () => {
    const table = parseMarkdown("# Handbook\n\nFirst paragraph about returns.\n\nSecond paragraph about shipping.\n", "handbook.md");
    expect(table.headers).toEqual(expect.arrayContaining(["doc_id", "source_file", "location", "text", "char_count"]));
    expect(table.rows.length).toBeGreaterThanOrEqual(1);
    const textColumn = table.headers.indexOf("text");
    expect(table.rows.map((r) => String(r[textColumn])).join(" ")).toContain("Second paragraph about shipping");
    expect(table.rows.every((r) => r[table.headers.indexOf("source_file")] === "handbook.md")).toBe(true);
  });

  ok("P11.S002", "Tokenization: words (apostrophes kept), sentences (Dr. and 5 p.m. do not end one), Chinese and Japanese cut into words by the dictionary, and n-grams", () => {
    expect(words("Don't panic: it's only 5 minutes, isn't it?")).toEqual(["Don't", "panic", "it's", "only", "5", "minutes", "isn't", "it"]);
    expect(sentences("Dr. Smith went to Washington. He arrived at 5 p.m. on Monday. Was it late? Yes!")).toEqual(["Dr. Smith went to Washington.", "He arrived at 5 p.m. on Monday.", "Was it late?", "Yes!"]);
    expect(words("我喜欢自然语言处理和机器学习", "zh")).toEqual(["我", "喜欢", "自然", "语言", "处理", "和", "机器", "学习"]);
    expect(words("私は自然言語処理が好きです", "ja").slice(0, 4)).toEqual(["私", "は", "自然", "言語"]);
    expect(ngrams(["a", "b", "c", "d"], 2)).toEqual(["a b", "b c", "c d"]);
    expect(ngrams(["a", "b", "c", "d"], 3)).toEqual(["a b c", "b c d"]);
  });

  ok("P11.S003", "Preprocessing: lower case, punctuation gone, numbers and short words taken out, stop words of any of twelve languages (more than 50 each) and a custom list", async () => {
    expect(STOP_LANGUAGES).toHaveLength(12);
    for (const l of STOP_LANGUAGES) expect(STOPWORDS[l].length, l).toBeGreaterThan(50);
    expect(cleanTokens("The 3 quick brown foxes, isn't it? OK!", { stopwords: "en", removeNumbers: true, minLength: 2 })).toEqual(["quick", "brown", "foxes", "ok"]);
    expect(cleanTokens("Der schnelle braune Fuchs springt über den faulen Hund", { stopwords: "de" })).toEqual(["schnelle", "braune", "fuchs", "springt", "faulen", "hund"]);
    expect(cleanTokens("Le renard brun rapide saute par-dessus le chien paresseux", { stopwords: "fr" })).toEqual(["renard", "brun", "rapide", "saute", "dessus", "chien", "paresseux"]);
    expect(cleanTokens("Быстрая коричневая лиса перепрыгивает через ленивую собаку", { stopwords: "ru" })).toEqual(["быстрая", "коричневая", "лиса", "перепрыгивает", "ленивую", "собаку"]);
    const reviewsFrame = frame(txt("review", ["The 2 chairs arrived late!", "Great desk, 5 stars", null]));
    const out = (await runOnFrame(reviewsFrame, [step("text-tokens", { column: "review", language: "en", removeNumbers: true, customStopwords: "chairs", minLength: 3 })])).df;
    expect(col(out, "tokens")).toEqual(["arrived late", "great desk stars", null]);
    expect(col(out, "tokens_count")).toEqual([2, 3, null]);
    expect(col(out, "tokens_sentences")).toEqual([1, 1, null]);
  });

  ok("P11.S004", "Stemming: the Porter stemmer equals NLTK's on 815 words (running → run, relational → relat, controlling → control)", async () => {
    for (const [word, stem] of reference.porter as [string, string][]) expect(porterStem(word), word).toBe(stem);
    expect(porterStem("running")).toBe("run");
    expect(porterStem("caresses")).toBe("caress");
    const out = (await runOnFrame(frame(txt("t", ["running quickly through generalizations"])), [step("stem", { column: "t", algorithm: "porter", outputFormat: "joined" })])).df;
    expect(out.columns.map((c) => c.name)).toContain("t");
    expect(String(col(out, "t")[0])).toBe("run quickli through gener");
    expect(cleanTokens("Running dogs were controlling the generalizations", { stem: true })).toEqual(["run", "dog", "were", "control", "the", "gener"]);
  });
  ok("P11.S005", "Part-of-speech tagging, named-entity recognition and a dictionary tagger: people, organisations, places, dates, times, money, percentages and addresses are found; every word gets a tag; the phrases of a list are labelled (rule-based, English)", async () => {
    const data: DataFrame = {
      rowCount: 3,
      columns: [{ name: "note", type: "string", values: ["Dr. Jane Wilson of Acme Corp. flew from London to Paris on March 3, 2024 at 9:30 am and paid $1,200.", "Write to jane@acme.com or visit https://acme.com about the 15% discount.", null] }],
    };
    const asText = async (params: Record<string, unknown>) => (await runOnFrame(data, [step("tag-text", { column: "note", ...params })])).df;
    // Entities as a column of tagged text, with a count.
    const entities = await asText({ operation: "entities" });
    const first = String(values(entities, "entities")[0]);
    for (const wanted of ["PERSON: Jane Wilson", "ORG: Acme Corp", "PLACE: London", "PLACE: Paris", "DATE: March 3, 2024", "TIME: 9:30 am", "MONEY: $1,200"]) expect(first, wanted).toContain(wanted);
    expect(values(entities, "entities_count")[0]).toBe(7);
    expect(String(values(entities, "entities")[1])).toBe("EMAIL: jane@acme.com; URL: https://acme.com; PERCENT: 15%");
    expect(values(entities, "entities")[2]).toBeNull();
    // Only some kinds.
    expect(values(await asText({ operation: "entities", entityTypes: "email, url" }), "entities")[1]).toBe("EMAIL: jane@acme.com; URL: https://acme.com");
    await expect(asText({ operation: "entities", entityTypes: "ANIMAL" })).rejects.toThrow(/not a kind of entity/);
    // One row for each thing found, with where in the text.
    const rows = await asText({ operation: "entities", layout: "rows" });
    expect(values(rows, "row")).toEqual([1, 1, 1, 1, 1, 1, 1, 2, 2, 2]);
    expect(names(rows)).toEqual(["row", "entity", "kind", "start", "end"]);
    const note = String(data.columns[0].values[0]);
    values(rows, "start").slice(0, 7).forEach((s, i) => expect(note.slice(s as number, values(rows, "end")[i] as number)).toBe(values(rows, "entity")[i]));
    // Parts of speech.
    const tagged = String(values(await asText({ operation: "pos", column: "note" }), "tagged")[1]);
    expect(tagged).toContain("the/DET");
    expect(tagged).toContain("15/NUM");
    expect(tagged).toContain("discount/NOUN");
    expect(values(await asText({ operation: "pos", layout: "rows" }), "tag").slice(0, 3)).toEqual(["PROPN", "PROPN", "PROPN"]);
    // A dictionary tagger: a product list.
    const dictionary = "jane wilson = EMPLOYEE\nacme corp = COMPETITOR\ndiscount = OFFER";
    const labelled = await asText({ operation: "dictionary", dictionary });
    expect(values(labelled, "labels")[0]).toBe("EMPLOYEE: Jane Wilson; COMPETITOR: Acme Corp");
    expect(values(labelled, "labels")[1]).toBe("OFFER: discount");
    expect(values(labelled, "labels_count")).toEqual([2, 1, null]);
    await expect(asText({ operation: "dictionary", dictionary: "" })).rejects.toThrow();
  });

  ok("P11.S006", "Bag of words, term frequency and TF-IDF document vectors: the cosine similarity of six documents equals scikit-learn's TfidfVectorizer + cosine_similarity", () => {
    const { docs, cosine: expected } = reference.tfidf;
    const { rows } = tfidfVectors(docs);
    for (let a = 0; a < docs.length; a++) for (let b = 0; b < docs.length; b++) near(cosine(rows[a], rows[b]), expected[a][b], 1e-12, `docs ${a} and ${b}`);
    expect(rows.every((r) => Math.abs(Math.hypot(...r.map((x) => x[1])) - 1) < 1e-12)).toBe(true);
  });

  ok("P11.S007", "N-grams and keyword extraction: RAKE phrases scored by word frequency and company, the most frequent pairs, and chi-squared terms per class equal SciPy's chi2_contingency", () => {
    const keys = rake("Efficient algorithms for sorting large arrays. Efficient algorithms for searching large arrays.", { language: "en" });
    // Phrases: "efficient algorithms" (twice, 2 + 2), "sorting large arrays" and "searching large arrays" (3 + 3 + 3 each).
    expect(keys.map((k) => [k.phrase, k.score, k.count])).toEqual([["searching large arrays", 9, 1], ["sorting large arrays", 9, 1], ["efficient algorithms", 4, 2]]);
    const t = tickets();
    const bigrams = topNgrams(t.map((x) => x.text), 2, { limit: 5 });
    const direct = new Map<string, number>();
    for (const x of t) for (const g of ngrams(cleanTokens(x.text, { removeNumbers: true, minLength: 2 }), 2)) direct.set(g, (direct.get(g) ?? 0) + 1);
    const best = [...direct.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 5);
    expect(bigrams.map((g) => [g.ngram, g.count])).toEqual(best);
    const terms = chiSquareTerms(t.map((x) => x.text), t.map((x) => x.category), { language: "en", limit: 500, minDocuments: 2 });
    for (const r of reference.chi2) {
      const mine = terms.find((x) => x.term === r.term)!;
      expect(mine.class).toBe(r.class);
      near(mine.chiSquare, r.chi2, 1e-6, `${r.term} chi²`);
      near(mine.precision, r.precision, 1e-12, `${r.term} precision`);
    }
    // The strongest terms of a class are its own words.
    expect(terms.slice(0, 10).filter((x) => ["invoice", "charged", "payment", "refund", "billing", "credit", "card", "receipt", "subscription", "overcharged", "statement", "tax", "delivery", "package", "courier", "tracking", "shipped", "address", "delayed", "lost", "warehouse", "arrive", "parcel", "carrier", "error", "crash", "login", "password", "bug", "update", "install", "screen", "freezes", "app", "connection", "firmware", "return", "exchange", "damaged", "defective", "replacement", "label", "warranty", "broken", "wrong", "size", "restock", "send", "back"].includes(x.term))).toHaveLength(10);
  });
  audited("P11.S008", "Word cloud visual", [{ file: "components/studio/dashboard/chartGenerators/word-cloud/index.ts" }, { file: "components/studio/chart-registry/index.ts", has: ["word-cloud"] }]);

  ok("P11.S009", "Sentiment: 94% of 600 generated reviews are labelled as they were written to be, 0.96 correlation and 97% agreement with VADER's compound score, and negation, emphasis and \"but\" work", async () => {
    const data = reviews();
    const own = data.map((r) => scoreSentiment(r.text));
    const accuracy = data.filter((r, i) => own[i].label === r.label).length / data.length;
    expect(accuracy).toBeGreaterThanOrEqual(0.85);
    expect(accuracy).toBeGreaterThan(0.93);
    // Against VADER on the same reviews.
    const vader = reference.vader;
    const mean = (xs: number[]): number => xs.reduce((s, v) => s + v, 0) / xs.length;
    const a = own.map((o) => o.compound);
    const ma = mean(a);
    const mb = mean(vader);
    const correlation = a.reduce((s, v, i) => s + (v - ma) * (vader[i] - mb), 0) / Math.sqrt(a.reduce((s, v) => s + (v - ma) ** 2, 0) * vader.reduce((s, v) => s + (v - mb) ** 2, 0));
    expect(correlation).toBeGreaterThan(0.9);
    const label = (c: number): string => (c >= 0.05 ? "positive" : c <= -0.05 ? "negative" : "neutral");
    expect(own.filter((o, i) => o.label === label(vader[i])).length / data.length).toBeGreaterThan(0.9);
    // The rules.
    expect(scoreSentiment("The service was good").compound).toBeGreaterThan(0.3);
    expect(scoreSentiment("The service was not good").compound).toBeLessThan(0);
    expect(scoreSentiment("The service was very good").compound).toBeGreaterThan(scoreSentiment("The service was good").compound);
    expect(scoreSentiment("The service was good!!!").compound).toBeGreaterThan(scoreSentiment("The service was good").compound);
    expect(scoreSentiment("The service was GOOD but the delivery was terrible").compound).toBeLessThan(0);
    expect(scoreSentiment("It arrived on Tuesday").label).toBe("neutral");
    const out = (await runOnFrame(frame(txt("review", ["I love it!", "Terrible, broke at once", "Arrived Tuesday"])), [step("score-sentiment", { column: "review" })])).df;
    expect(col(out, "sentiment_label")).toEqual(["positive", "negative", "neutral"]);
  });

  ok("P11.S010", "Language detection: twelve languages (English, German, French, Spanish, Italian, Portuguese, Dutch, Swedish, Russian, Chinese, Japanese, Arabic) are all identified, three sentences each", async () => {
    for (const [language, list] of Object.entries(SENTENCES_BY_LANGUAGE)) for (const s of list) expect(detectLanguage(s).language, `${language}: ${s}`).toBe(language);
    expect(Object.keys(SENTENCES_BY_LANGUAGE)).toHaveLength(12);
    // A column of mixed reviews.
    const mixed = frame(txt("review", [SENTENCES_BY_LANGUAGE.en[0], SENTENCES_BY_LANGUAGE.de[1], SENTENCES_BY_LANGUAGE.zh[2], "", null]));
    const out = (await runOnFrame(mixed, [step("detect-language", { column: "review" })])).df;
    expect(col(out, "language")).toEqual(["en", "de", "zh", "unknown", null]);
    expect(detectLanguage("ok").language).toBe("unknown");
    expect(detectLanguage("Ukraine Київ є столицею і найбільшим містом України").language).toBe("uk");
  });

  ok("P11.S011", "Topic modelling (LDA): three planted topics in 150 texts come back, each text's main topic is right in at least 95% of them, and each topic's top words belong to one planted group", async () => {
    const corpus = topicCorpus();
    const docs = corpus.map((c) => cleanTokens(c.text));
    const model = fitLda(docs, { topics: 3, iterations: 300, seed: 7 });
    const dominant = model.docTopic.map((row) => row.indexOf(Math.max(...row)));
    const planted = corpus.map((c) => c.topic);
    // The best matching of fitted topics to planted ones (3! ways).
    const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    const best = Math.max(...perms.map((p) => dominant.filter((d, i) => p[d] === planted[i]).length / corpus.length));
    expect(best).toBeGreaterThanOrEqual(0.95);
    expect(sameSplit(dominant, planted) || best >= 0.95).toBe(true);
    const groups = [new Set(["match", "goal", "team", "player", "league", "coach", "score", "season", "stadium", "referee", "tournament", "defender", "striker", "championship", "penalty"]), new Set(["recipe", "oven", "flour", "sugar", "butter", "simmer", "garlic", "onion", "bake", "sauce", "pepper", "whisk", "dough", "skillet", "spice"]), new Set(["software", "server", "database", "network", "compiler", "kernel", "cache", "thread", "memory", "protocol", "encryption", "framework", "latency", "bandwidth", "algorithm"])];
    for (const list of topWords(model, 10)) {
      const counts = groups.map((g) => list.filter((w) => g.has(w.word)).length);
      expect(Math.max(...counts), list.map((w) => w.word).join(" ")).toBeGreaterThanOrEqual(9);
    }
    // A new text is placed in the topic it is about.
    const fresh = inferTopics(model, cleanTokens("the striker scored a goal in the final match of the season"), { seed: 3 });
    const sportsTopic = dominant[planted.indexOf(0)];
    expect(fresh.indexOf(Math.max(...fresh))).toBe(sportsTopic);
    const out = (await runOnFrame(frame(txt("text", corpus.map((c) => c.text))), [step("topic-model", { column: "text", topics: 3, iterations: 300, seed: 7, language: "none" })])).df;
    expect(new Set(col(out, "topic")).size).toBe(3);
    const terms = (await runOnFrame(frame(txt("text", corpus.map((c) => c.text))), [step("topic-model", { column: "text", topics: 3, iterations: 100, seed: 7, language: "none", output: "terms", words: 5 })])).df;
    expect(terms.rowCount).toBe(15);
  }, { timeout: 120_000 });

  ok("P11.S012", "Text classification: support tickets (billing, shipping, technical, returns) from their TF-IDF words with a multinomial naive Bayes, macro-F1 above 0.9 on rows the model did not see", async () => {
    const data = tickets();
    const base = frame(txt("text", data.map((t) => t.text)), txt("category", data.map((t) => t.category)));
    const split = (await runOnFrame(base, [step("row-split", { mode: "stratified", column: "category", trainPercent: 60, valPercent: 20, testPercent: 20, seed: 42 })])).df;
    const vectors = (await PipelineRunner.fitTransform(pipelineOf([step("tfidf-vectorize", { column: "text", maxFeatures: 80, sublinearTf: false, norm: "none", outputPrefix: "w" })]), split, { strict: true })).df;
    const rows = Array.from({ length: vectors.rowCount }, (_, i) => Object.fromEntries(vectors.columns.map((c) => [c.name, c.values[i] ?? 0]))) as Record<string, string | number>[];
    const run = runClassicalScript([node("naive_bayes", { variant: "multinomial", alpha: 1 })], rows, "category");
    const built = buildClassicalModelFile(run.payload, { name: "nb", targetColumn: "category", trainRows: rows.filter((r) => r.split === "train").length });
    if (!built.ok) throw new Error(built.message);
    const test = rows.filter((r) => r.split === "test");
    const scores = scoreClassicalRecords(built.file, test);
    if (scores.task !== "classification") throw new Error("not a classifier");
    const classes = scores.classes;
    const metrics = classificationMetrics(test.map((r) => classes.indexOf(String(r.category))), scores.predicted, classes);
    expect(metrics.macro.f1).toBeGreaterThan(0.9);
    expect(metrics.accuracy).toBeGreaterThan(0.9);
    expect(metrics.perClass.map((c) => c.label).sort()).toEqual(["billing", "returns", "shipping", "technical"]);
  }, { timeout: 120_000 });

  ok("P11.S013", "Document similarity and near-duplicate detection: each text's nearest other text with its cosine, and chains of near-duplicates grouped (a reworded invoice question joins its twin)", async () => {
    const docs = ["I was charged twice on my invoice, please refund the extra payment", "Charged twice on the invoice, please refund the extra payment", "My package never arrived, the courier lost the parcel", "Courier lost my parcel and the package never arrived", "How do I reset my password to log in to the app"];
    const out = (await runOnFrame(frame(txt("ticket", docs)), [step("text-similarity", { column: "ticket", threshold: 0.6, language: "en" })])).df;
    expect(col(out, "nearest_row")).toEqual([2, 1, 4, 3, expect.any(Number)]);
    expect(col(out, "duplicate_group")[0]).toBe(col(out, "duplicate_group")[1]);
    expect(col(out, "duplicate_group")[2]).toBe(col(out, "duplicate_group")[3]);
    expect(new Set(col(out, "duplicate_group")).size).toBe(3);
    expect(col(out, "duplicate_group_size")).toEqual([2, 2, 2, 2, 1]);
    const s = similarity(docs, 1.01, { language: "en" });
    expect(new Set(s.group).size).toBe(5);
    // Identical texts have similarity 1.
    near(similarity(["same words here", "same words here"], 0.9).similarity[0], 1, 1e-12);
  });
  audited("P11.S014", "Sentence embeddings as features (semantic similarity needs the model download; no vector index)", [{ file: "lib/ml/preprocessing/transforms/text/sentenceEmbed.ts", has: ["sentence-embed"] }], { level: "L1" });
  outOfScope("P11.S015", "Translation of text", "translation needs a translation service or a large model; neither runs in the page without an account or a download of gigabytes");

  ok("P11.S016", "Regex parsing of free text into fields: an order id, an amount and a date taken out of a log line", async () => {
    const lines = frame(txt("line", ["2024-03-05 12:01 ORDER O1005 paid $2,280.00 by card", "2024-03-06 09:30 ORDER O1006 refused", null]));
    const out = (await runOnFrame(lines, [step("regex-extract", { column: "line", pattern: "ORDER (O\\d+)", groupIndex: 1, newColumnName: "order_id" }), step("regex-extract", { column: "line", pattern: "\\$([\\d,]+\\.\\d{2})", groupIndex: 1, newColumnName: "amount" }), step("regex-extract", { column: "line", pattern: "^(\\d{4}-\\d{2}-\\d{2})", groupIndex: 1, newColumnName: "day" })])).df;
    expect(col(out, "order_id")).toEqual(["O1005", "O1006", null]);
    expect(col(out, "amount")).toEqual(["2,280.00", null, null]);
    expect(col(out, "day")).toEqual(["2024-03-05", "2024-03-06", null]);
  });
  audited("P11.S017", "Summarization and extraction to columns with a language model", [{ file: "lib/ai/client.ts" }], { level: "L1" });
});

// ---- documents and images ---------------------------------------------------------------------------------------------------------------------------------------------------

/** A PDF whose pages draw each piece of text at an exact position (bottom-left origin, points). */
function makePdf(pages: { x: number; y: number; text: string }[][]): ArrayBuffer {
  const objs: string[] = [];
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  objs.push("<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  const fontId = 3 + pages.length * 2;
  pages.forEach((items, i) => {
    const stream = items.map((it) => `BT /F1 10 Tf ${it.x} ${it.y} Td (${it.text.replace(/[()\\]/g, "\\$&")}) Tj ET`).join("\n");
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents ${4 + i * 2} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`);
    objs.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  });
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new TextEncoder().encode(pdf).buffer as ArrayBuffer;
}

/** An invoice: a title page, then a page with a table of items (description, quantity, price, right aligned numbers). */
function invoice(n: number): ArrayBuffer {
  const lines = [{ description: "Laptop Pro 14", qty: 1 + (n % 3), price: 1200 }, { description: "Office Chair", qty: 2, price: 150 }, { description: "Desk Lamp", qty: 1 + (n % 5), price: 25 }];
  const table: { x: number; y: number; text: string }[] = [{ x: 40, y: 340, text: "Description" }, { x: 220, y: 340, text: "Qty" }, { x: 300, y: 340, text: "Price" }];
  lines.forEach((l, i) => {
    const y = 320 - i * 20;
    table.push({ x: 40, y, text: l.description }, { x: 232 - String(l.qty).length * 5, y, text: String(l.qty) }, { x: 340 - l.price.toFixed(2).length * 5, y, text: l.price.toFixed(2) });
  });
  return makePdf([[{ x: 40, y: 360, text: `Invoice INV-${1000 + n}` }, { x: 40, y: 340, text: "Thank you for your order. Details on the next page." }], [{ x: 40, y: 380, text: `Items for INV-${1000 + n}` }, ...table, { x: 40, y: 200, text: "Payment due within 30 days" }]]);
}

describe("P11 Stage E — documents & images", () => {
  ok("P11.S100", "PDF table extraction: the page-2 table of each of 20 invoices is read (header, three item rows, right-aligned numbers in their columns), the page-1 text is not a table, and the 20 are put under each other (X10)", async () => {
    const one = await extractPdfTables(invoice(0));
    expect(one).toHaveLength(1);
    expect(one[0].page).toBe(2);
    expect(one[0].headers).toEqual(["Description", "Qty", "Price"]);
    expect(one[0].rows).toEqual([["Laptop Pro 14", "1", "1200.00"], ["Office Chair", "2", "150.00"], ["Desk Lamp", "1", "25.00"]]);
    const files = Array.from({ length: 20 }, (_, n) => ({ name: `invoice_${String(n + 1).padStart(2, "0")}.pdf`, buffer: invoice(n) }));
    const all = await unionPdfTables(files, { pages: [2] });
    expect(all.headers).toEqual(["source_file", "page", "Description", "Qty", "Price"]);
    expect(all.rows).toHaveLength(60);
    expect(new Set(all.rows.map((r) => r[0])).size).toBe(20);
    expect(all.rows.every((r) => r[1] === 2)).toBe(true);
    // The quantities follow the invoices: invoice n has 1 + n % 3 laptops.
    const laptops = all.rows.filter((r) => r[2] === "Laptop Pro 14").map((r) => Number(r[3]));
    expect(laptops).toEqual(Array.from({ length: 20 }, (_, n) => 1 + (n % 3)));
  }, { timeout: 120_000 });

  ok("P11.S101", "PDF text with layout: each page's text comes in reading order as blocks with their position, so a block can be found on the page", async () => {
    const pages = await parsePdfDocument(invoice(3), { maxPages: Infinity });
    expect(pages).toHaveLength(2);
    expect(pages[0].blocks[0].text).toContain("Invoice INV-1003");
    expect(pages[0].blocks[0].bbox).toHaveLength(4);
    expect(pages[1].blocks.map((b) => b.text)).toEqual(expect.arrayContaining(["Description", "Laptop Pro 14", "Payment due within 30 days"]));
    expect(pages[1].width).toBe(400);
  }, { timeout: 120_000 });
  audited("P11.S102", "OCR on images and scanned pages (Tesseract in the browser), with scanned pages flagged", [
    { file: "lib/dataHub/parse/ocr/tesseractEngine.ts" },
    { file: "lib/dataHub/parse/ocr/scanMetrics.ts", has: ["classifyPage"] },
  ]);
  audited("P11.S103", "Image read, metadata (size, EXIF), resize, normalize and augmentation", [
    { file: "lib/dataHub/parse/image.ts", has: ["readExif"] },
    { file: "lib/ml/preprocessing/transforms/imaging/imageResize.ts" },
    { file: "lib/ml/preprocessing/transforms/imaging/imageNormalize.ts" },
  ]);
  audited("P11.S104", "Image classification with a pretrained model (Transformers.js pipeline)", [{ file: "lib/ml/huggingFacePipeline.ts" }]);
  outOfScope("P11.S105", "Barcode and QR-code decoding", "decoding a barcode or a QR code from a picture needs an image-decoding library; the browser's own detector exists in only some browsers");
  audited("P11.S106", "Word and PowerPoint documents read as rows (Word: paragraphs; generation is in P16)", [{ file: "lib/dataHub/parse/docx.ts" }]);
});
