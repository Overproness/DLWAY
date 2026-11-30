// Tables with known problems, each made from a clean one by planting exactly one thing, so a check can be held to finding what was planted and nothing else. Seeded, so every run has the same rows.

import { mulberry32 } from "../../../lib/repro/seed";
import type { IntegrityInput } from "../../../lib/dataHub/integrity/types";

export type Row = Record<string, unknown>;
export interface Table {
  headers: string[];
  records: Row[];
  /** The positions of the rows a fixture planted something in. */
  planted: number[];
}

const gaussian = (random: () => number) => Math.sqrt(-2 * Math.log(Math.max(random(), 1e-12))) * Math.cos(2 * Math.PI * random());

/** A table with a label that is fairly predictable from x1 (an AUC near 0.8), and nothing wrong with it: 70% train, 15% validation, 15% test, in random order. */
export function clean(n = 600, seed = 1, noise = 1.3): Table {
  const random = mulberry32(seed);
  const records: Row[] = [];
  for (let i = 0; i < n; i++) {
    const x1 = gaussian(random);
    const x2 = gaussian(random);
    const labelNoise = gaussian(random);
    const u = random();
    records.push({
      id: 100000 + Math.floor(random() * 900000) + i * 1000000,
      x1: Math.round(x1 * 1e6) / 1e6,
      x2: Math.round(x2 * 1e6) / 1e6,
      colour: ["red", "green", "blue"][Math.floor(random() * 3)],
      label: x1 + noise * labelNoise > 0 ? "yes" : "no",
      split: u < 0.7 ? "train" : u < 0.85 ? "val" : "test",
    });
  }
  return { headers: ["id", "x1", "x2", "colour", "label", "split"], records, planted: [] };
}

export const asInput = (table: Table, extra: Partial<IntegrityInput> = {}): IntegrityInput => ({ headers: table.headers, records: table.records, target: "label", idColumns: ["id"], ...extra });

const indices = (table: Table, part: string) => table.records.map((r, i) => (r.split === part ? i : -1)).filter((i) => i >= 0);

/** `count` of the test rows replaced by copies of training rows (the same features and label). */
export function withExactDuplicates(table: Table, count: number): Table {
  const records = table.records.map((r) => ({ ...r }));
  const train = indices(table, "train");
  const test = indices(table, "test");
  const planted: number[] = [];
  for (let k = 0; k < count; k++) {
    const t = test[k];
    const source = records[train[k * 3]];
    records[t] = { ...source, id: 9_000_000 + k, split: "test" };
    planted.push(t);
  }
  return { ...table, records, planted };
}

/** Copies of training rows in test that differ by what nobody means: case, a digit past the sixth, a trailing space. */
export function withNearDuplicates(table: Table, count: number): Table {
  const records = table.records.map((r) => ({ ...r }));
  const train = indices(table, "train");
  const test = indices(table, "test");
  const planted: number[] = [];
  for (let k = 0; k < count; k++) {
    const t = test[k];
    const source = records[train[k * 3]];
    records[t] = { ...source, id: 9_100_000 + k, x1: Number(source.x1) + 3e-9, x2: Number(source.x2) - 2e-9, colour: ` ${String(source.colour).toUpperCase()} `, split: "test" };
    planted.push(t);
  }
  return { ...table, records, planted };
}

/** A patient column: the rows of one patient are in one part (`leak` false), or spread over parts (`leak` true: the patients of `count` test rows also have a training row). */
export function withPatients(table: Table, leak: boolean, count = 25): Table {
  const records = table.records.map((r) => ({ ...r }));
  const planted: number[] = [];
  // two rows per patient, in the same part
  const byPart: Record<string, number[]> = { train: indices(table, "train"), val: indices(table, "val"), test: indices(table, "test") };
  let patient = 1;
  for (const rows of Object.values(byPart)) for (let i = 0; i < rows.length; i += 2) {
    records[rows[i]].patient_id = `P${patient}`;
    if (rows[i + 1] !== undefined) records[rows[i + 1]].patient_id = `P${patient}`;
    patient++;
  }
  if (leak) {
    const train = byPart.train;
    for (let k = 0; k < count; k++) {
      const t = byPart.test[k];
      records[t].patient_id = records[train[k]].patient_id;
      planted.push(t);
    }
  }
  return { headers: [...table.headers, "patient_id"], records, planted };
}

/** A date column. Test rows are newer than the training rows (`older` false) or earlier (`older` true). */
export function withDates(table: Table, older: boolean): Table {
  const day = 86400000;
  const base = Date.UTC(2024, 0, 1);
  const random = mulberry32(5);
  const records = table.records.map((r) => {
    const train = r.split === "train";
    const offset = train ? Math.floor(random() * 300) : 300 + Math.floor(random() * 60);
    const when = older && !train ? -Math.floor(random() * 60) - 1 : offset;
    return { ...r, seen: new Date(base + when * day).toISOString().slice(0, 10) };
  });
  return { headers: [...table.headers, "seen"], records, planted: older ? indices({ ...table, records }, "test").concat(indices({ ...table, records }, "val")) : [] };
}

/** A feature that is the label (as 0 and 1) plus noise of the given size; a size of 0.1 puts its AUC near 1. */
export function withLeakyFeature(table: Table, noise: number, name = "score"): Table {
  const random = mulberry32(11);
  const records = table.records.map((r) => ({ ...r, [name]: (r.label === "yes" ? 1 : 0) + noise * gaussian(random) }));
  return { headers: [...table.headers, name], records, planted: [] };
}

/** The label written as another column: a renamed copy, and a column of 1 where it is "yes". */
export function withTargetCopies(table: Table): Table {
  const records = table.records.map((r) => ({ ...r, outcome: r.label === "yes" ? "Y" : "N", is_yes: r.label === "yes" ? 1 : 0 }));
  return { headers: [...table.headers, "outcome", "is_yes"], records, planted: [] };
}

/** The same rows sorted by label, each keeping the part it was in: the position of a row tells its label. */
export function sortedByLabel(table: Table): Table {
  return { ...table, records: [...table.records].sort((a, b) => String(a.label).localeCompare(String(b.label))), planted: [] };
}

/** Sorted by label, then split in the order the rows come: training holds the first 70%, test the last 30%. */
export function sortedAndSplitInOrder(table: Table): Table {
  const records = [...table.records].sort((a, b) => String(a.label).localeCompare(String(b.label))).map((r, i, all) => ({ ...r, split: i < all.length * 0.7 ? "train" : "test" }));
  return { ...table, records, planted: [] };
}

/** 2% of the labels flipped. */
export function withLabelNoise(table: Table, fraction = 0.02): Table {
  const random = mulberry32(21);
  const planted: number[] = [];
  const records = table.records.map((r, i) => {
    if (random() >= fraction) return r;
    planted.push(i);
    return { ...r, label: r.label === "yes" ? "no" : "yes" };
  });
  return { ...table, records, planted };
}

/** Rows with identical features and different labels. */
export function withConflicts(table: Table, pairs: number): Table {
  const records = table.records.map((r) => ({ ...r }));
  const planted: number[] = [];
  const train = indices(table, "train");
  for (let k = 0; k < pairs; k++) {
    const a = train[k * 2];
    const b = train[k * 2 + 1];
    records[b] = { ...records[a], id: records[b].id, label: records[a].label === "yes" ? "no" : "yes" };
    planted.push(a, b);
  }
  return { ...table, records, planted };
}

/** A class that only the test rows have. */
export function withUnseenClass(table: Table, count = 6): Table {
  const records = table.records.map((r) => ({ ...r }));
  const test = indices(table, "test");
  const planted: number[] = [];
  for (let k = 0; k < count; k++) {
    records[test[k]].label = "maybe";
    planted.push(test[k]);
  }
  return { ...table, records, planted };
}

/** Texts that are different from one another (random words), 70% in training and the rest in test. */
export function texts(n: number, seed = 3): Table {
  const random = mulberry32(seed);
  const vocabulary = Array.from({ length: 4000 }, (_, i) => `w${i.toString(36)}`);
  const records: Row[] = [];
  for (let i = 0; i < n; i++) {
    const words = Array.from({ length: 24 }, () => vocabulary[Math.floor(random() * vocabulary.length)]);
    records.push({ text: words.join(" "), label: random() < 0.5 ? "pos" : "neg", split: i < n * 0.7 ? "train" : "test" });
  }
  return { headers: ["text", "label", "split"], records, planted: [] };
}

/** Test texts that are training texts with one word changed (and one with a word added). */
export function withNearTexts(table: Table, count: number): Table {
  const records = table.records.map((r) => ({ ...r }));
  const train = indices(table, "train");
  const test = indices(table, "test");
  const planted: number[] = [];
  for (let k = 0; k < count; k++) {
    const words = String(records[train[k]].text).split(" ");
    words[3] = "changed";
    if (k % 2) words.push("extra");
    records[test[k]].text = words.join(" ");
    planted.push(test[k]);
  }
  return { ...table, records, planted };
}

/** A regression table: y = 3 x1 + noise. */
export function regression(n = 500, seed = 4): Table {
  const random = mulberry32(seed);
  const records: Row[] = [];
  for (let i = 0; i < n; i++) {
    const x1 = gaussian(random);
    const x2 = gaussian(random);
    const u = random();
    records.push({ x1, x2, y: 3 * x1 + 4 * gaussian(random), split: u < 0.7 ? "train" : u < 0.85 ? "val" : "test" });
  }
  return { headers: ["x1", "x2", "y", "split"], records, planted: [] };
}
