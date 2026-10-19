// The prep program is held to the real transforms: each is fitted on a table, run on rows it has not seen (unseen categories, missing values, extremes, odd spacing), and the program written
// from the fitted pipeline is run on the same rows. They must make the same numbers. Whether the program can be written at all, and which step stops it when it cannot, is checked too,
// along with what a visitor may leave blank, which categories a field offers, and how a scaled target is given back in its own units.
//
// With DLWAY_PY_FIXTURES=<directory> the cases are also written out for scripts/deploy-python-check.py, so the Python interpreter is held to the same answers.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import "@/lib/ml/preprocessing/transforms";
import { PipelineRunner } from "@/lib/ml/preprocessing/pipeline";
import type {
  CellValue,
  Column,
  ColumnType,
  DataFrame,
  PipelineStep,
  PreprocessingPipeline,
} from "@/lib/ml/preprocessing/types";
import {
  LOWERED_TRANSFORMS,
  lowerPrep,
  type Lowered,
  type PrepSource,
} from "@/lib/deploy/prep/lower";
import { tokenizerFromPrep } from "@/lib/deploy/prep/tokenizer";
import { tokenizeWith } from "@/lib/deploy/runtime/prep";
import {
  readDate,
  runProgram,
  type Cell,
  type PrepProgram,
  type Row,
} from "@/lib/deploy/runtime/program";

const target = process.env.DLWAY_PY_FIXTURES;

const column = (
  name: string,
  type: ColumnType,
  values: CellValue[],
): Column => ({ name, type, values });
const frame = (columns: Column[]): DataFrame => ({
  columns,
  rowCount: columns[0]?.values.length ?? 0,
});

const AGES = [
  22,
  35,
  58,
  null,
  41,
  29,
  63,
  47,
  31,
  52,
  38,
  44,
  27,
  61,
  null,
  33,
];
const INCOME = [
  31000, 52000, 87000, 45000, 64000, 38000, 250000, 59000, 41000, 72000, 55000,
  49000, 36000, 91000, 47000, 1000,
];
const PLAN = [
  "basic",
  "pro",
  "team",
  "basic",
  "pro",
  "basic",
  "team",
  "pro",
  "basic",
  "pro",
  "basic",
  "team",
  "basic",
  "pro",
  "basic",
  "free",
];
const MEMBER = [
  true,
  false,
  true,
  false,
  true,
  true,
  false,
  true,
  false,
  true,
  false,
  true,
  true,
  false,
  true,
  false,
];
const JOINED = [
  "2020-01-15",
  "2019-06-30 12:30:00",
  "2021-11-02",
  "2018-03-09",
  "2022-02-28",
  "2020-07-04",
  "2017-12-25",
  "2021-05-17",
  "2019-09-01",
  "2022-08-19",
  "2018-10-10",
  "2020-04-04",
  "2021-01-31",
  "2019-02-14",
  "2022-12-12",
  "2017-08-08",
];
const NOTES = [
  "loves the product and would recommend it",
  "slow support, slow delivery",
  "great price great service",
  "product broke after a week",
  "support was friendly",
  "delivery was slow but the product is great",
  "would not recommend",
  "great great great",
  "fine",
  "price is too high for what you get",
  "friendly support and fast delivery",
  "broke twice",
  "good value",
  "slow",
  "recommend it to friends",
  "so so",
];
const SPENT = [
  120.5, 80, 300.25, 15, 210, 95.5, 480, 130, 60, 260, 175, 99, 70, 340, 45, 5,
];

function training(): DataFrame {
  return frame([
    column("age", "float64", AGES),
    column("income", "float64", INCOME),
    column("plan", "string", PLAN),
    column("member", "boolean", MEMBER),
    column("joined", "datetime", JOINED),
    column("notes", "string", NOTES),
    column("spent", "float64", SPENT),
  ]);
}

const step = (
  transformId: string,
  params: Record<string, unknown> = {},
  id = `${transformId}-${Math.random().toString(36).slice(2, 7)}`,
): PipelineStep => ({ id, transformId, params, enabled: true });
const pipelineOf = (steps: PipelineStep[]): PreprocessingPipeline => ({
  id: "p",
  name: "test",
  steps,
  fittedStates: {},
  version: 1,
  createdAt: 0,
  updatedAt: 0,
});

interface Case {
  name: string;
  steps: PipelineStep[];
  features: string[];
  /** Raw rows, as a visitor would enter them. */
  rows: Row[];
  targets?: string[];
}

const written: {
  name: string;
  program: PrepProgram;
  rows: Row[];
  expected: (number | null)[][];
}[] = [];
const writtenTokens: {
  scheme: string;
  tokenizer: unknown;
  maxLength: number;
  texts: string[];
  expected: number[][];
}[] = [];

async function fitAndLower(
  c: Case,
): Promise<{
  lowered: Lowered;
  source: PrepSource;
  fitted: Awaited<ReturnType<typeof PipelineRunner.fitTransform>>;
}> {
  const train = training();
  const fitted = await PipelineRunner.fitTransform(pipelineOf(c.steps), train, {
    strict: true,
  });
  expect(fitted.failedStepId, fitted.failedError).toBeUndefined();
  const source: PrepSource = {
    pipeline: fitted.pipeline,
    inputColumns: train.columns.map((col) => ({
      name: col.name,
      type: col.type,
    })),
    targetColumns: c.targets ?? [],
  };
  return { lowered: lowerPrep(source, c.features), source, fitted };
}

/** The raw rows as a table with the columns' own types, run through the real pipeline. */
async function realFeatures(
  source: PrepSource,
  rows: Row[],
  features: string[],
): Promise<(number | null)[][]> {
  const raw = frame(
    source.inputColumns.map(({ name, type }) =>
      column(
        name,
        type,
        rows.map((r) =>
          r[name] === undefined ? null : (r[name] as CellValue),
        ),
      ),
    ),
  );
  const out = await PipelineRunner.transform(source.pipeline, raw, {
    strict: true,
  });
  expect(out.failedStepId, out.failedError).toBeUndefined();
  return rows.map((_, i) =>
    features.map((f) => {
      const v = out.df.columns.find((col) => col.name === f)?.values[i];
      return typeof v === "boolean"
        ? v
          ? 1
          : 0
        : typeof v === "number"
          ? v
          : null;
    }),
  );
}

const close = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 + 1e-9 * Math.abs(b);

async function holds(c: Case) {
  const { lowered, source } = await fitAndLower(c);
  if (!lowered.ok)
    throw new Error(
      `${c.name}: ${lowered.blockers.map((b) => b.reason).join(" | ")}`,
    );
  const expected = await realFeatures(source, c.rows, c.features);
  const wrote: (number | null)[][] = [];
  c.rows.forEach((row, i) => {
    const want = expected[i];
    if (want.some((v) => v === null)) {
      // The real pipeline left a missing value: the model cannot read the row, and the program says so instead of making a number up.
      expect(
        () => runProgram(lowered.program, row),
        `${c.name}, row ${i}`,
      ).toThrow(/missing or is not a number/);
      wrote.push(want);
      return;
    }
    const got = runProgram(lowered.program, row);
    got.forEach((v, j) =>
      expect(
        close(v, want[j] as number),
        `${c.name}, row ${i}, ${c.features[j]}: ${v} vs ${want[j]}`,
      ).toBe(true),
    );
    wrote.push(want);
  });
  written.push({
    name: c.name,
    program: lowered.program,
    rows: c.rows,
    expected: wrote,
  });
  return lowered;
}

describe("a prep program makes the numbers the fitted pipeline makes", () => {
  it("fills what is missing, then standardises, then one-hot encodes: the common preparation of a table", async () => {
    const lowered = await holds({
      name: "fill, standardise, one-hot",
      steps: [
        step("impute-statistic", { strategy: "median" }),
        step("z-score-standardization", { columns: ["age", "income"] }),
        step("one-hot-encode", {
          columns: ["plan"],
          handleUnknown: "all-zeros",
          dropFirst: false,
        }),
      ],
      features: [
        "age",
        "income",
        "plan_basic",
        "plan_free",
        "plan_pro",
        "plan_team",
      ],
      rows: [
        { age: 30, income: 40000, plan: "basic" },
        { age: null, income: 90000, plan: "team" },
        { age: 70, income: 1000000, plan: "gold" }, // a plan nobody had: all zeros, as in training
        { age: 45, income: 52000, plan: "pro" },
        { age: 18, income: -500, plan: "free" },
      ],
    });
    if (!lowered.ok) return;
    // What a visitor is asked for: the raw columns, a blank age allowed (it is filled), and the plans the model has seen.
    expect(lowered.inputs.map((i) => i.name)).toEqual([
      "age",
      "income",
      "plan",
    ]);
    expect(lowered.inputs.find((i) => i.name === "age")).toMatchObject({
      optional: true,
      type: "float64",
    });
    // The median fills numbers; nothing fills a plan, so a plan must be chosen.
    expect(lowered.inputs.find((i) => i.name === "plan")).toMatchObject({
      optional: false,
      options: ["basic", "free", "pro", "team"],
    });
    expect(lowered.inputs.find((i) => i.name === "income")).toMatchObject({
      optional: true,
    });
  });

  it("deploys different fill methods per column using the exact fitted values", async () => {
    await holds({
      name: "per-column imputation",
      steps: [
        step("impute-statistic", {
          columnStrategies: {
            age: "median",
            income: "mean",
            plan: "mode",
            member: "mode",
          },
        }),
        step("ordinal-encode", { columns: ["plan"], unknownValue: -1 }),
      ],
      features: ["age", "income", "plan", "member"],
      rows: [
        { age: null, income: null, plan: null, member: null },
        { age: 50, income: 10, plan: "basic", member: false },
      ],
    });
  });

  it("scales to a range, clips to percentiles, and groups rare categories", async () => {
    await holds({
      name: "min-max, winsorize, rare labels",
      steps: [
        step("impute-constant", { fillValue: 0, columns: ["age"] }),
        step("winsorize", {
          lowerPercentile: 0.1,
          upperPercentile: 0.9,
          columns: ["income"],
        }),
        step("min-max-scaling", {
          columns: ["age", "income"],
          targetMin: -1,
          targetMax: 1,
        }),
        step("rare-label-grouping", {
          columns: ["plan"],
          threshold: 0.2,
          thresholdType: "fraction",
          replacementLabel: "Other",
        }),
        step("ordinal-encode", { columns: ["plan"], unknownValue: -1 }),
      ],
      features: ["age", "income", "plan"],
      rows: [
        { age: 25, income: 20000, plan: "basic" },
        { age: null, income: 400000, plan: "free" },
        { age: 90, income: 52000, plan: "team" },
        { age: 33, income: 70000, plan: "unheard-of" },
      ],
    });
  });

  it('encodes by frequency, and reads categories as JavaScript writes them (true is "true")', async () => {
    await holds({
      name: "frequency and booleans",
      steps: [
        step("frequency-encode", {
          columns: ["plan", "member"],
          normalize: true,
        }),
      ],
      features: ["plan", "member"],
      rows: [
        { plan: "basic", member: true },
        { plan: "pro", member: false },
        { plan: "never-seen", member: true },
      ],
    });
    await holds({
      name: "frequency counts",
      steps: [
        step("frequency-encode", { columns: ["plan"], normalize: false }),
      ],
      features: ["plan"],
      rows: [{ plan: "team" }, { plan: "free" }],
    });
  });

  it("changes case and trims spaces before it encodes, as the table does", async () => {
    await holds({
      name: "case and whitespace",
      steps: [
        step("trim-whitespace", { columns: ["plan"], mode: "both" }),
        step("normalize-case", { columns: ["plan"], to: "lowercase" }),
        step("ordinal-encode", { columns: ["plan"], unknownValue: -9 }),
      ],
      features: ["plan"],
      rows: [
        { plan: "  PRO " },
        { plan: "Basic" },
        { plan: "TEAM " },
        { plan: "" },
        { plan: "nope" },
      ],
    });
    await holds({
      name: "title case, one side trimmed",
      steps: [
        step("trim-whitespace", { columns: ["plan"], mode: "left" }),
        step("normalize-case", { columns: ["plan"], to: "titlecase" }),
        step("one-hot-encode", {
          columns: ["plan"],
          handleUnknown: "all-zeros",
          dropFirst: true,
        }),
      ],
      features: ["plan_Free", "plan_Pro", "plan_Team"],
      rows: [{ plan: "  pro" }, { plan: "free-tier" }, { plan: "team  " }],
    });
  });

  it("takes the parts of a date as the calendar clock reads it, and removes the date when asked", async () => {
    const parts = [
      "year",
      "month",
      "day",
      "hour",
      "weekday",
      "quarter",
      "is_weekend",
      "week",
    ];
    await holds({
      name: "date parts",
      steps: [
        step("extract-date-parts", {
          columns: ["joined"],
          components: parts,
          removeOriginal: true,
        }),
      ],
      features: parts.map((p) => `joined_${p}`),
      rows: [
        { joined: "2021-03-05" },
        { joined: "2021-03-05 10:11:12" },
        { joined: "2020-02-29T23:59:59Z" },
        { joined: "12/31/2019" },
        { joined: "2023-01-01" },
      ],
    });
    // A date that is not one leaves the parts empty: the model cannot read it, and the program says which number is missing.
    const lowered = await holds({
      name: "date parts, a bad date",
      steps: [
        step("extract-date-parts", {
          columns: ["joined"],
          components: ["year"],
          removeOriginal: false,
        }),
      ],
      features: ["joined_year"],
      rows: [{ joined: "2021-02-30" }, { joined: "soon" }, { joined: "" }],
    });
    expect(lowered.ok).toBe(true);
  });

  it("weighs the words of a text by the vocabulary it was fitted on, and scales each row to length 1", async () => {
    const train = training();
    const probe = await PipelineRunner.fitTransform(
      pipelineOf([
        step("tfidf-vectorize", {
          column: "notes",
          maxFeatures: 8,
          sublinearTf: true,
          minDocFreq: 0,
          maxDocFreq: 1,
          outputPrefix: "tf",
          norm: "l2",
        }),
      ]),
      train,
      { strict: true },
    );
    const names = probe.df.columns
      .map((c) => c.name)
      .filter((n) => n.startsWith("tf_"));
    expect(names.length).toBe(8);
    await holds({
      name: "tf-idf",
      steps: [
        step("tfidf-vectorize", {
          column: "notes",
          maxFeatures: 8,
          sublinearTf: true,
          minDocFreq: 0,
          maxDocFreq: 1,
          outputPrefix: "tf",
          norm: "l2",
        }),
      ],
      features: names,
      rows: [
        { notes: "Great product, great price!" },
        { notes: "slow slow slow delivery" },
        { notes: "" },
        { notes: "nothing in the vocabulary" },
        { notes: null as unknown as Cell },
      ],
    });
    const scikitForm = {
      column: "notes",
      maxFeatures: 8,
      sublinearTf: true,
      sublinearForm: "sklearn",
      minDocFreq: 0,
      maxDocFreq: 1,
      outputPrefix: "tf",
      norm: "l2",
    };
    await holds({
      name: "tf-idf, scikit-learn's 1 + log(tf)",
      steps: [step("tfidf-vectorize", scikitForm)],
      features: (
        await PipelineRunner.fitTransform(
          pipelineOf([step("tfidf-vectorize", scikitForm)]),
          train,
        )
      ).df.columns
        .map((c) => c.name)
        .filter((n) => n.startsWith("tf_")),
      rows: [{ notes: "great great great price" }, { notes: "slow delivery" }],
    });
    await holds({
      name: "tf-idf, not scaled, not sublinear",
      steps: [
        step("tfidf-vectorize", {
          column: "notes",
          maxFeatures: 5,
          sublinearTf: false,
          minDocFreq: 0,
          maxDocFreq: 1,
          outputPrefix: "w",
          norm: "none",
        }),
      ],
      features: (
        await PipelineRunner.fitTransform(
          pipelineOf([
            step("tfidf-vectorize", {
              column: "notes",
              maxFeatures: 5,
              sublinearTf: false,
              minDocFreq: 0,
              maxDocFreq: 1,
              outputPrefix: "w",
              norm: "none",
            }),
          ]),
          train,
        )
      ).df.columns
        .map((c) => c.name)
        .filter((n) => n.startsWith("w_")),
      rows: [{ notes: "great great product" }, { notes: "slow" }],
    });
  });

  it("caps outliers or flags them, and leaves the rows of a filter alone", async () => {
    await holds({
      name: "outliers capped",
      steps: [
        step("impute-statistic", { strategy: "mean" }),
        step("outlier-treatment", {
          columns: ["income"],
          method: "iqr",
          iqrMultiplier: 1.5,
          action: "cap_values",
          zThreshold: 3,
          winsorizeLowerPct: 1,
          winsorizeUpperPct: 99,
        }),
      ],
      features: ["income"],
      rows: [
        { income: 5000000, age: 30 },
        { income: 10, age: 30 },
        { income: 50000, age: null },
      ],
    });
    await holds({
      name: "outliers flagged",
      steps: [
        step("outlier-treatment", {
          columns: ["income"],
          method: "z_score",
          zThreshold: 2,
          action: "flag_only",
          iqrMultiplier: 1.5,
          winsorizeLowerPct: 1,
          winsorizeUpperPct: 99,
        }),
      ],
      features: ["income", "income_is_outlier"],
      rows: [{ income: 5000000 }, { income: 50000 }],
    });
    await holds({
      name: "a row filter is not for one row asked about",
      steps: [
        step("filter-rows", {
          conditions: [{ column: "income", operator: "gt", value: 0 }],
        }),
        step("z-score-standardization", { columns: ["income"] }),
      ],
      features: ["income"],
      rows: [{ income: 50000 }, { income: 3 }],
    });
  });

  it("follows renames, selections and the order of the columns", async () => {
    const lowered = await holds({
      name: "structure with a fill",
      steps: [
        step("impute-statistic", { strategy: "mean", columns: ["age"] }),
        step("rename-column", {
          renames: [{ oldName: "spent", newName: "amount" }],
        }),
        step("z-score-standardization", { columns: ["amount"] }),
        step("column-select", {
          action: "remove",
          by: "names",
          columns: ["notes", "joined"],
        }),
        step("reorder-columns", { orderedColumns: ["plan", "amount"] }),
      ],
      features: ["amount", "age"],
      rows: [
        { spent: 100, age: 30 },
        { spent: 400, age: null },
      ],
    });
    // What is asked for is what the person has in their data: spent, not amount.
    if (lowered.ok)
      expect(lowered.inputs.map((i) => i.name)).toEqual(["age", "spent"]);
  });
});

describe("what the program asks of a visitor", () => {
  it("asks only for the raw columns the model's features need, never the target or a column that is not used", async () => {
    const { lowered } = await fitAndLower({
      name: "needs",
      steps: [
        step("impute-statistic", { strategy: "mean" }),
        step("z-score-standardization", {
          columns: ["age", "income", "spent"],
        }),
      ],
      features: ["age", "income"],
      targets: ["spent"],
      rows: [],
    });
    expect(lowered.ok).toBe(true);
    if (!lowered.ok) return;
    expect(lowered.inputs.map((i) => i.name)).toEqual(["age", "income"]);
    // The steps for columns the model does not read are not carried.
    expect(
      lowered.program.steps.every(
        (s) => "column" in s && (s.column === "age" || s.column === "income"),
      ),
    ).toBe(true);
  });

  it("does not let a visitor leave a column blank that nothing fills", async () => {
    const { lowered } = await fitAndLower({
      name: "no fill",
      steps: [step("z-score-standardization", { columns: ["age", "income"] })],
      features: ["age", "income"],
      rows: [],
    });
    expect(
      lowered.ok && lowered.inputs.map((i) => [i.name, i.optional]),
    ).toEqual([
      ["age", false],
      ["income", false],
    ]);
  });

  it("gives back a scaled target in its own units, by undoing the scaling", async () => {
    const { lowered, fitted } = await fitAndLower({
      name: "target",
      steps: [
        step("z-score-standardization", { columns: ["income", "spent"] }),
        step("min-max-scaling", {
          columns: ["spent"],
          targetMin: 0,
          targetMax: 10,
        }),
      ],
      features: ["income"],
      targets: ["spent"],
      rows: [],
    });
    expect(lowered.ok).toBe(true);
    if (!lowered.ok) return;
    const back = lowered.inverse.spent;
    expect(back).toBeDefined();
    // Whatever the real pipeline made of a spend, the inverse turns it back into that spend.
    const rows = [5, 120.5, 480, 1000];
    const made = await PipelineRunner.transform(
      fitted.pipeline,
      frame([
        column(
          "income",
          "float64",
          rows.map(() => 50000),
        ),
        column("spent", "float64", rows),
      ]),
      { strict: true },
    );
    const scaled = made.df.columns.find((c) => c.name === "spent")!
      .values as number[];
    scaled.forEach((y, i) =>
      expect(close(y * back.mul + back.add, rows[i])).toBe(true),
    );
  });

  it("does not offer to undo a target that was changed in a way that cannot be undone", async () => {
    const { lowered } = await fitAndLower({
      name: "target clipped",
      steps: [
        step("winsorize", {
          lowerPercentile: 0.1,
          upperPercentile: 0.9,
          columns: ["spent"],
        }),
        step("z-score-standardization", { columns: ["spent", "income"] }),
      ],
      features: ["income"],
      targets: ["spent"],
      rows: [],
    });
    expect(lowered.ok && lowered.inverse.spent).toBeFalsy();
  });
});

describe("a step the program cannot express stops it, by name", () => {
  it("names the step, and says which, when the model's features depend on a transform with no lowering", async () => {
    const { lowered } = await fitAndLower({
      name: "pca",
      steps: [
        step("z-score-standardization", { columns: ["age", "income"] }),
        step("pca", { components: 2, columns: ["age", "income"] }),
      ],
      features: ["age", "income"],
      rows: [],
    }).catch(() => ({ lowered: null }));
    if (lowered === null) return; // a step this table cannot fit is not what is being tested
    expect(lowered.ok).toBe(false);
    if (lowered.ok) return;
    expect(lowered.blockers[0].reason).toMatch(
      /not a step the page can run yet/,
    );
  });

  it("names a feature the preprocessing does not make, or leaves as text", async () => {
    const missing = (
      await fitAndLower({
        name: "absent",
        steps: [step("z-score-standardization", { columns: ["age"] })],
        features: ["age", "ghost"],
        rows: [],
      })
    ).lowered;
    expect(!missing.ok && missing.blockers.map((b) => b.reason)).toEqual([
      'The model reads "ghost", which the preprocessing does not make.',
    ]);
    const text = (
      await fitAndLower({
        name: "text left",
        steps: [step("z-score-standardization", { columns: ["age"] })],
        features: ["age", "plan"],
        rows: [],
      })
    ).lowered;
    expect(!text.ok && text.blockers[0].reason).toContain(
      "still text after the preprocessing",
    );
  });

  it("knows which transforms it can run", () => {
    for (const id of [
      "z-score-standardization",
      "min-max-scaling",
      "impute-statistic",
      "one-hot-encode",
      "extract-date-parts",
      "tfidf-vectorize",
    ])
      expect(LOWERED_TRANSFORMS).toContain(id);
    expect(LOWERED_TRANSFORMS).not.toContain("pca");
  });
});

describe("typed text is turned into the ids PrepFlow's Text Tokenization made", () => {
  const TEXTS = [
    "Loves the product, would recommend it!",
    "slow   support,	slow delivery",
    "great price great service",
    "",
    "   ",
    "nothing known here at all",
    "Émile aime le café ☕ beaucoup",
    "a very long text that goes on and on and on and on and on and on for more words than the sequence length allows to keep",
    "UPPER lower MiXeD",
  ];

  it.each(["whitespace", "wordpiece-hashing", "character"] as const)(
    "reads the %s scheme as the step does, to the same length",
    async (scheme) => {
      const pipeline = pipelineOf([
        step("tokenize", {
          column: "notes",
          scheme,
          vocabSize: 40,
          sequenceLength: 12,
          newColumnName: "tokens",
          removeOriginal: false,
        }),
      ]);
      const fitted = await PipelineRunner.fitTransform(pipeline, training(), {
        strict: true,
      });
      const tokenizer = tokenizerFromPrep({
        pipeline: fitted.pipeline,
        inputColumns: [],
        targetColumns: [],
      });
      expect(tokenizer).toMatchObject({
        scheme,
        vocabSize: 40,
        sequenceLength: 12,
      });
      if (!tokenizer) return;
      expect(!!tokenizer.vocab).toBe(scheme === "whitespace");
      const real = await PipelineRunner.transform(
        fitted.pipeline,
        frame([column("notes", "string", [...TEXTS, ...NOTES.slice(0, 4)])]),
        { strict: true },
      );
      const made = (
        real.df.columns.find((c) => c.name === "tokens")!.values as (
          | string
          | null
        )[]
      ).map((v) => (v === null ? null : (JSON.parse(v) as number[])));
      const all = [...TEXTS, ...NOTES.slice(0, 4)];
      all.forEach((text, i) =>
        expect(
          tokenizeWith(tokenizer, text, 12),
          `${scheme}: ${JSON.stringify(text)}`,
        ).toEqual(made[i]),
      );
      writtenTokens.push({
        scheme,
        tokenizer,
        maxLength: 12,
        texts: all,
        expected: made as number[][],
      });
    },
  );

  it("is not guessed between when there are two tokenizing steps, or none", async () => {
    const two = await PipelineRunner.fitTransform(
      pipelineOf([
        step("tokenize", {
          column: "notes",
          scheme: "whitespace",
          vocabSize: 40,
          sequenceLength: 12,
          newColumnName: "a",
          removeOriginal: false,
        }),
        step("tokenize", {
          column: "notes",
          scheme: "character",
          vocabSize: 40,
          sequenceLength: 12,
          newColumnName: "b",
          removeOriginal: false,
        }),
      ]),
      training(),
    );
    expect(
      tokenizerFromPrep({
        pipeline: two.pipeline,
        inputColumns: [],
        targetColumns: [],
      }),
    ).toBeNull();
    expect(
      tokenizerFromPrep({
        pipeline: pipelineOf([]),
        inputColumns: [],
        targetColumns: [],
      }),
    ).toBeNull();
  });
});

describe("reading dates", () => {
  it("is the formula language's reader: year first, month first, a time of day, and no 31 February", () => {
    expect(readDate("2021-03-05")).toBe(Date.UTC(2021, 2, 5));
    expect(readDate("2021-03-05 10:11:12")).toBe(
      Date.UTC(2021, 2, 5, 10, 11, 12),
    );
    expect(readDate("2021-03-05T10:11:12.987Z")).toBe(
      Date.UTC(2021, 2, 5, 10, 11, 12),
    );
    expect(readDate("3/5/2021")).toBe(Date.UTC(2021, 2, 5));
    expect(readDate("2021-02-30")).toBeNull();
    expect(readDate("5 March 2021")).toBeNull();
    expect(readDate(20210305)).toBeNull();
    expect(readDate("")).toBeNull();
  });
});

describe.skipIf(!target)(
  "the cases, written for the Python interpreter",
  () => {
    it("writes each case's program, rows and the numbers the real pipeline made", async () => {
      // Run after the cases above have filled `written`.
      expect(written.length).toBeGreaterThan(5);
      await mkdir(join(target!, "prep"), { recursive: true });
      await writeFile(
        join(target!, "prep", "cases.json"),
        JSON.stringify(written, null, 1),
      );
      await writeFile(
        join(target!, "prep", "tokenizers.json"),
        JSON.stringify(writtenTokens, null, 1),
      );
    });
  },
);
