// A churn dataset with a known cause, for P10. The label is made from a logistic model whose signs are fixed in advance — the longer since the last order (recency) the likelier to leave, the more
// orders (frequency) the less likely, the more complaints the likelier, a high return rate the likelier — and the top 12% by that risk are the churners, so the positive rate is exactly 12% and a model
// that learns something must find the signs back. Seeded: the same table every run.
import type { DataFrame } from "../../../lib/ml/preprocessing/types";

export const ML_SEED = 20240101;
export const ML_POSITIVE_RATE = 0.12;

/** A small, good PRNG (mulberry32), so a fixture does not depend on the platform. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const REGIONS = ["East", "West", "Asia", "Europe"];
export const SEGMENTS = ["Consumer", "Corporate", "Home Office"];
const day = (serial: number): string => new Date(serial * 86_400_000).toISOString().slice(0, 10);

export interface ChurnOptions {
  n?: number;
  seed?: number;
  positiveRate?: number;
}

/** One row per customer: id, signup date, region, segment, tenure_days, recency_days, frequency, monetary, avg_order_value, return_rate, complaints, churned (0/1). */
export function churnFrame(options: ChurnOptions = {}): DataFrame {
  const n = options.n ?? 3000;
  const rand = mulberry32(options.seed ?? ML_SEED);
  const snapshot = Date.UTC(2024, 5, 30) / 86_400_000;
  const cols = { id: [] as string[], signup: [] as string[], region: [] as string[], segment: [] as string[], tenure: [] as number[], recency: [] as number[], frequency: [] as number[], monetary: [] as number[], aov: [] as number[], returns: [] as number[], complaints: [] as number[] };
  const risk: number[] = [];
  for (let i = 0; i < n; i++) {
    const tenure = 30 + Math.floor(rand() * 1000);
    const recency = 1 + Math.floor(rand() * rand() * 360) + Math.floor(rand() * 20);
    const frequency = 1 + Math.floor(-Math.log(1 - rand()) * 6);
    const aov = Math.round((20 + -Math.log(1 - rand()) * 90) * 100) / 100;
    const returns = Math.round(Math.min(0.6, rand() * rand() * 0.8) * 1000) / 1000;
    const complaints = Math.floor(-Math.log(1 - rand()) * 0.9);
    const u = Math.min(1 - 1e-9, Math.max(1e-9, rand()));
    risk.push(0.014 * (recency - 100) - 0.16 * (frequency - 6) + 0.55 * complaints + 2.2 * returns + Math.log(u / (1 - u)));
    cols.id.push(`C${String(i + 1).padStart(5, "0")}`);
    cols.signup.push(day(snapshot - tenure));
    cols.region.push(REGIONS[Math.floor(rand() * REGIONS.length)]);
    cols.segment.push(SEGMENTS[Math.floor(rand() * SEGMENTS.length)]);
    cols.tenure.push(tenure);
    cols.recency.push(recency);
    cols.frequency.push(frequency);
    cols.aov.push(aov);
    cols.monetary.push(Math.round(aov * frequency * 100) / 100);
    cols.returns.push(returns);
    cols.complaints.push(complaints);
  }
  const positives = Math.round(n * (options.positiveRate ?? ML_POSITIVE_RATE));
  const order = risk.map((r, i) => [r, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const churned = new Array<number>(n).fill(0);
  for (let k = 0; k < positives; k++) churned[order[k][1]] = 1;
  const col = <T extends string | number>(name: string, type: "string" | "int64" | "float64", values: T[]) => ({ name, type, values: values as (string | number)[] });
  return {
    rowCount: n,
    columns: [
      col("cust_id", "string", cols.id),
      col("signup_date", "string", cols.signup),
      col("region", "string", cols.region),
      col("segment", "string", cols.segment),
      col("tenure_days", "int64", cols.tenure),
      col("recency_days", "int64", cols.recency),
      col("frequency", "int64", cols.frequency),
      col("monetary", "float64", cols.monetary),
      col("avg_order_value", "float64", cols.aov),
      col("return_rate", "float64", cols.returns),
      col("complaints", "int64", cols.complaints),
      col("churned", "int64", churned),
    ],
  };
}

/** The rows of a table as plain objects (what the classical training scripts read). */
export function rowsOf(df: DataFrame): Record<string, string | number>[] {
  return Array.from({ length: df.rowCount }, (_, i) => Object.fromEntries(df.columns.map((c) => [c.name, (c.values[i] ?? "") as string | number])));
}

// ---- small shapes for the unsupervised and evaluation steps ----------------------------------------------------------------------------------------------------------------------------------------

const gauss = (rand: () => number): number => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());

/** Three round groups in two dimensions, and (optionally) a few points far from all of them: 3 × `each` rows (+ `outliers`). */
export function blobs(each = 100, outliers = 0, seed = 7): number[][] {
  const rand = mulberry32(seed);
  const centres = [[0, 0], [6, 1], [2, 7]];
  const points: number[][] = [];
  for (const c of centres) for (let i = 0; i < each; i++) points.push([c[0] + gauss(rand) * 0.9, c[1] + gauss(rand) * 0.9]);
  for (let i = 0; i < outliers; i++) points.push([-8 + rand() * 24, -8 + rand() * 24]);
  return points;
}

/** A two-class problem with a score that ranks it well but not perfectly: actual labels and scores in 0..1. */
export function scored(n = 1000, positiveRate = 0.2, seed = 11): { positive: boolean[]; score: number[]; predictedClass: number[]; actualClass: number[] } {
  const rand = mulberry32(seed);
  const positive: boolean[] = [];
  const score: number[] = [];
  for (let i = 0; i < n; i++) {
    const y = rand() < positiveRate;
    positive.push(y);
    score.push(1 / (1 + Math.exp(-(gauss(rand) * 1.2 + (y ? 1.4 : -0.8)))));
  }
  return { positive, score, predictedClass: score.map((s) => (s >= 0.5 ? 1 : 0)), actualClass: positive.map((p) => (p ? 1 : 0)) };
}

/** A three-class confusion matrix (actual × predicted) for kappa, MCC and specificity. */
export const CONFUSION3 = [
  [50, 3, 2],
  [10, 35, 5],
  [4, 6, 40],
];

/** Market baskets: 12 items, a few planted habits (diapers → beer, bread + butter → jam, coffee → milk). */
export function baskets(n = 2000, seed = 5): string[][] {
  const rand = mulberry32(seed);
  const items = ["bread", "butter", "jam", "milk", "coffee", "tea", "diapers", "beer", "chips", "soda", "eggs", "apples"];
  const out: string[][] = [];
  for (let i = 0; i < n; i++) {
    const basket = new Set<string>();
    for (const item of items) if (rand() < 0.12) basket.add(item);
    if (rand() < 0.15) {
      basket.add("diapers");
      if (rand() < 0.7) basket.add("beer");
    }
    if (rand() < 0.2) {
      basket.add("bread");
      basket.add("butter");
      if (rand() < 0.6) basket.add("jam");
    }
    if (rand() < 0.18) {
      basket.add("coffee");
      if (rand() < 0.75) basket.add("milk");
    }
    if (basket.size === 0) basket.add(items[Math.floor(rand() * items.length)]);
    out.push([...basket].sort());
  }
  return out;
}

// ---- a social graph with planted communities (X18) ----------------------------------------------------------------------------------------------------------------------------------------

/** 120 people in four groups of 30: many ties inside a group, few between groups, with a weight (interactions) on each tie. Plus a small separate clique (a component of its own) of 4. */
export function socialGraph(seed = 3): { from: string; to: string; weight: number }[] {
  const rand = mulberry32(seed);
  const edges: { from: string; to: string; weight: number }[] = [];
  const person = (i: number): string => `P${String(i).padStart(3, "0")}`;
  const seen = new Set<string>();
  const add = (a: number, b: number): void => {
    if (a === b) return;
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from: person(a), to: person(b), weight: 1 + Math.floor(rand() * 5) });
  };
  for (let a = 0; a < 120; a++) for (let b = a + 1; b < 120; b++) {
    const same = Math.floor(a / 30) === Math.floor(b / 30);
    if (rand() < (same ? 0.25 : 0.012)) add(a, b);
  }
  // Make sure each person has at least one tie inside their group, so the groups are real.
  for (let a = 0; a < 120; a++) add(a, Math.floor(a / 30) * 30 + ((a % 30) + 1) % 30);
  // A clique of four apart from everyone else.
  for (let a = 200; a < 204; a++) for (let b = a + 1; b < 204; b++) add(a, b);
  return edges;
}

// ---- series for the time-series steps ----------------------------------------------------------------------------------------------------------------------------------------------------

/** Daily sales for 240 days: a rising trend, a weekly pattern (weekends high), noise, and (optionally) a few outliers. */
export function seasonalSeries(options: { n?: number; seed?: number; outliers?: boolean } = {}): number[] {
  const n = options.n ?? 240;
  const rand = mulberry32(options.seed ?? 9);
  const weekly = [0, -4, -3, -2, 1, 8, 12];
  return Array.from({ length: n }, (_, t) => {
    let v = 100 + 0.25 * t + weekly[t % 7] + gauss(rand) * 1.5;
    if (options.outliers && (t === 50 || t === 130 || t === 200)) v += 40;
    return Math.round(v * 1000) / 1000;
  });
}

/** An autoregressive series (each value 0.7 of the one before plus a shock): its autocorrelation falls off geometrically and its partial autocorrelation stops after lag 1. */
export function arSeries(n = 300, seed = 21): number[] {
  const rand = mulberry32(seed);
  const out: number[] = [];
  let x = 0;
  for (let t = 0; t < n; t++) {
    x = 0.7 * x + gauss(rand);
    out.push(Math.round(x * 10000) / 10000);
  }
  return out;
}

/** A level that steps three times (at 80, 170 and 230 of 300) with noise. */
export function stepSeries(n = 300, seed = 33): number[] {
  const rand = mulberry32(seed);
  return Array.from({ length: n }, (_, t) => Math.round(((t < 80 ? 10 : t < 170 ? 16 : t < 230 ? 7 : 13) + gauss(rand) * 1.2) * 1000) / 1000);
}

/** Dates and values at uneven gaps (1–5 days) for the rolling-by-time step: 120 readings from 2024-01-01. */
export function irregularSeries(seed = 4): { date: string[]; value: number[] } {
  const rand = mulberry32(seed);
  let day = Date.UTC(2024, 0, 1) / 86_400_000;
  const date: string[] = [];
  const value: number[] = [];
  for (let i = 0; i < 120; i++) {
    date.push(new Date(day * 86_400_000).toISOString().slice(0, 10));
    value.push(Math.round((50 + 10 * gauss(rand)) * 100) / 100);
    day += 1 + Math.floor(rand() * 5);
  }
  return { date, value };
}

// ---- text for the text-mining steps ---------------------------------------------------------------------------------------------------------------------------------------------------

const pick = <T>(rand: () => number, items: readonly T[]): T => items[Math.floor(rand() * items.length)];

const PRODUCTS = ["laptop", "office chair", "desk lamp", "wireless mouse", "notebook", "standing desk"];
const POSITIVE_PHRASES = [
  "I love this {p}, it works perfectly",
  "The {p} is excellent and arrived early",
  "Great quality, would recommend this {p} to anyone",
  "Very happy with the {p}, it feels solid",
  "Absolutely fantastic {p}, worth every penny",
  "The {p} is good and easy to use",
  "Impressed by how well the {p} performs",
  "Best {p} I have owned, no complaints at all",
  "Really nice {p}, comfortable and reliable",
  "Delighted with my {p}, thanks for the fast delivery",
  "This {p} exceeded my expectations",
  "Pleasant surprise, the {p} is better than expected",
];
const NEGATIVE_PHRASES = [
  "The {p} is terrible and stopped working after a week",
  "I hate this {p}, it is a complete waste of money",
  "Awful quality, the {p} broke on the first day",
  "Very disappointed with the {p}, it arrived damaged",
  "Worst {p} ever, do not buy",
  "The {p} is slow, noisy and not worth the price",
  "Poor build, the {p} is flimsy and uncomfortable",
  "Horrible experience, the {p} never worked and support was rude",
  "I want a refund, this {p} is useless",
  "The {p} is not good, it keeps crashing",
  "Unhappy with the {p}, it is cheap and faulty",
  "Disappointing {p}, nothing like the description",
];
const NEUTRAL_PHRASES = [
  "The {p} arrived on Tuesday in a brown box",
  "I ordered the {p} last week for the office",
  "The {p} is black and weighs about two kilos",
  "Package contained the {p} and a manual",
  "I bought the {p} for my brother",
  "The {p} comes in three sizes",
  "Delivery of the {p} took four days",
  "The {p} has a one year warranty",
];

/** Product reviews with the sentiment they were written to have (positive, negative or neutral), some with a second sentence or an exclamation. */
export function reviews(n = 600, seed = 77): { text: string; label: "positive" | "negative" | "neutral" }[] {
  const rand = mulberry32(seed);
  return Array.from({ length: n }, () => {
    const u = rand();
    const label = u < 0.4 ? "positive" : u < 0.8 ? "negative" : "neutral";
    const phrases = label === "positive" ? POSITIVE_PHRASES : label === "negative" ? NEGATIVE_PHRASES : NEUTRAL_PHRASES;
    let text = pick(rand, phrases).replace("{p}", pick(rand, PRODUCTS));
    if (rand() < 0.3) text += label === "positive" ? "!" : label === "negative" ? "." : ".";
    if (rand() < 0.25) text += ` ${pick(rand, NEUTRAL_PHRASES).replace("{p}", pick(rand, PRODUCTS))}.`;
    return { text, label };
  });
}

const TICKET_VOCAB: Record<string, string[]> = {
  billing: ["invoice", "charged", "payment", "refund", "billing", "credit", "card", "receipt", "subscription", "overcharged", "statement", "tax"],
  shipping: ["delivery", "package", "courier", "tracking", "shipped", "address", "delayed", "lost", "warehouse", "arrive", "parcel", "carrier"],
  technical: ["error", "crash", "login", "password", "bug", "update", "install", "screen", "freezes", "app", "connection", "firmware"],
  returns: ["return", "exchange", "damaged", "defective", "replacement", "label", "warranty", "broken", "wrong", "size", "send back", "restock"],
};
const TICKET_COMMON = ["please", "help", "order", "customer", "service", "thank", "hello", "issue", "problem", "need", "my", "the", "is", "with", "have", "i", "this", "about", "again", "still"];

/** Support tickets of four categories: each is made mostly of its own words with common ones mixed in. */
export function tickets(n = 800, seed = 15): { text: string; category: string }[] {
  const rand = mulberry32(seed);
  const categories = Object.keys(TICKET_VOCAB);
  return Array.from({ length: n }, () => {
    const category = pick(rand, categories);
    const own = TICKET_VOCAB[category];
    const other = TICKET_VOCAB[pick(rand, categories)];
    const words: string[] = [];
    const length = 8 + Math.floor(rand() * 10);
    for (let i = 0; i < length; i++) words.push(rand() < 0.5 ? pick(rand, own) : rand() < 0.12 ? pick(rand, other) : pick(rand, TICKET_COMMON));
    return { text: words.join(" "), category };
  });
}

/** A corpus with three planted topics (sports, cooking, computing): each text draws 85% of its words from one topic and the rest from the others and a few common words. */
export function topicCorpus(perTopic = 50, seed = 31): { text: string; topic: number }[] {
  const rand = mulberry32(seed);
  const topics = [
    ["match", "goal", "team", "player", "league", "coach", "score", "season", "stadium", "referee", "tournament", "defender", "striker", "championship", "penalty"],
    ["recipe", "oven", "flour", "sugar", "butter", "simmer", "garlic", "onion", "bake", "sauce", "pepper", "whisk", "dough", "skillet", "spice"],
    ["software", "server", "database", "network", "compiler", "kernel", "cache", "thread", "memory", "protocol", "encryption", "framework", "latency", "bandwidth", "algorithm"],
  ];
  const common = ["today", "people", "often", "really", "great", "week", "many", "year"];
  const out: { text: string; topic: number }[] = [];
  for (let t = 0; t < topics.length; t++) {
    for (let d = 0; d < perTopic; d++) {
      const words: string[] = [];
      for (let i = 0; i < 40; i++) {
        const u = rand();
        words.push(u < 0.85 ? pick(rand, topics[t]) : u < 0.93 ? pick(rand, topics[Math.floor(rand() * topics.length)]) : pick(rand, common));
      }
      out.push({ text: words.join(" "), topic: t });
    }
  }
  // Mixed up, so the order says nothing.
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** One ordinary sentence in each of twelve languages (three each), for language detection. */
export const SENTENCES_BY_LANGUAGE: Record<string, string[]> = {
  en: ["The weather is nice today and we are going to the park with our friends.", "I would like to order two coffees and a piece of cake, please.", "She has been working on this project for several months and it is almost finished."],
  de: ["Das Wetter ist heute schön und wir gehen mit unseren Freunden in den Park.", "Ich möchte bitte zwei Kaffee und ein Stück Kuchen bestellen.", "Sie arbeitet seit mehreren Monaten an diesem Projekt und es ist fast fertig."],
  fr: ["Il fait beau aujourd'hui et nous allons au parc avec nos amis.", "Je voudrais commander deux cafés et un morceau de gâteau, s'il vous plaît.", "Elle travaille sur ce projet depuis plusieurs mois et il est presque terminé."],
  es: ["Hoy hace buen tiempo y vamos al parque con nuestros amigos.", "Quisiera pedir dos cafés y un trozo de pastel, por favor.", "Ella ha estado trabajando en este proyecto durante varios meses y casi está terminado."],
  it: ["Oggi il tempo è bello e andiamo al parco con i nostri amici.", "Vorrei ordinare due caffè e una fetta di torta, per favore.", "Lei lavora a questo progetto da diversi mesi ed è quasi finito."],
  pt: ["Hoje o tempo está bom e vamos ao parque com os nossos amigos.", "Gostaria de pedir dois cafés e uma fatia de bolo, por favor.", "Ela trabalha neste projeto há vários meses e já está quase terminado."],
  nl: ["Het weer is vandaag mooi en we gaan met onze vrienden naar het park.", "Ik wil graag twee koffie en een stuk taart bestellen, alstublieft.", "Zij werkt al enkele maanden aan dit project en het is bijna klaar."],
  sv: ["Vädret är fint idag och vi går till parken med våra vänner.", "Jag skulle vilja beställa två kaffe och en bit tårta, tack.", "Hon har arbetat med det här projektet i flera månader och det är nästan klart."],
  ru: ["Сегодня хорошая погода, и мы идём в парк с нашими друзьями.", "Я хотел бы заказать два кофе и кусок торта, пожалуйста.", "Она работает над этим проектом уже несколько месяцев, и он почти готов."],
  zh: ["今天天气很好，我们和朋友们一起去公园。", "我想点两杯咖啡和一块蛋糕，谢谢。", "她在这个项目上工作了好几个月，现在差不多完成了。"],
  ja: ["今日は天気がいいので、友達と一緒に公園に行きます。", "コーヒーを二つとケーキを一切れ注文したいです。", "彼女はこのプロジェクトに数か月取り組んでいて、もうすぐ終わります。"],
  ar: ["الطقس جميل اليوم وسنذهب إلى الحديقة مع أصدقائنا.", "أود أن أطلب قهوتين وقطعة من الكعكة من فضلك.", "إنها تعمل على هذا المشروع منذ عدة أشهر وهو على وشك الانتهاء."],
};
