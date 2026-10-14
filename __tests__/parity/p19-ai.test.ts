// P19 — AI-assisted analytics. DLWAY's assistant (Copilot) is a coding agent: it reads and writes the project's files, notebooks and pipelines through tools, with a language model behind it that needs a network and gives different words each time, so a
// golden "ask → answer" check cannot run here, and there is no question box that answers from the model. What can be held to the numbers is the part of "augmented analytics" that is plain computation: the Smart narrative visual, drivers behind a number by
// the dashboard's own filters, model explanations (P10), anomaly detection on a series, and a sentiment function over rows. The rest is listed as missing or audited.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini } from "./harness/engine";
import { enrichedOrders } from "./harness/enriched";
import { runOnFrame, step } from "./harness/recipe";
import { audited, gap, ok } from "./harness/parity";
import { renderChart } from "./harness/chartRender";
import { asMap, chart, condition, dataset, dimension, measure, recordsOf, widget } from "./harness/dashboardScene";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

let engine: EngineHandle;
beforeAll(async () => {
  engine = await openEngine();
  const t = await loadMini(engine);
  dataset.records = recordsOf((await enrichedOrders(engine, t)).df);
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const narrative = (key: string, rows: ReturnType<typeof chart>): string => renderChart("smart-narrative", rows, { measureKeys: [key] }).body.textContent ?? "";

describe("P19 Stage A — natural-language query", () => {
  gap("P19.S001", "A question typed in words ('total sales by region') becomes a chart", "no question box; a chart is built from fields");
  gap("P19.S002", "Synonyms and a linguistic schema for questions (revenue → Sales, client → Customer)", "synonyms are stored on the model's measures (P07.S101); nothing reads them to answer a question");
  gap("P19.S003", "Suggested questions", "none");
  gap("P19.S004", "Time words in a question ('sales last quarter')", "no question box; the model's date functions answer them when written (P07, P08)");
  gap("P19.S005", "Top-N and superlatives in a question", "no question box; a Top N filter answers it when set (P13.S021)");
  gap("P19.S006", "Comparisons in a question ('Express vs Standard average sales')", "no question box");
  gap("P19.S007", "Teach the question box a term ('big orders' = qty > 20)", "no question box");
  gap("P19.S008", "Show the query a generated answer used", "no generated answers; a model's query is the DAX the person wrote");
  audited("P19.S009", "Calculation authoring in words: the Copilot panel writes code, formulas and pipelines in the project through tools and shows each change as a diff before it is kept", [{ file: "lib/copilot/agent-loop.ts" }, { file: "lib/copilot/diff.ts" }, { file: "components/studio/CopilotPanel.tsx" }], { level: "L1" });
  audited("P19.S010", "Data-preparation steps in words: the assistant builds and runs pipelines (steps, wires, parameters) through its pipeline tools", [{ file: "lib/copilot/tools/pipelines.ts" }, { file: "__tests__/copilot/tools-pipelines.test.ts" }], { level: "L1" });
  gap("P19.S011", "A whole report page from a description", "the assistant can write the dashboard's code objects; there is no 'create a sales overview page' that builds a page of visuals");
});

describe("P19 Stage B — automated insights", () => {
  ok("P19.S020", "Explain a data point: March's sales are 2480 and one order line, O1005 (a Laptop for C004, 2280), is 92% of it — found by filtering to the month and ranking its order lines", () => {
    const month = condition({ field: "month", op: "in", values: ["2024-03"] });
    const lines = chart(widget("w", "column", { columns: [dimension("order_id")], rows: [measure("sales")] }), { page: [month] });
    const sorted = [...lines].sort((a, b) => Number(b.sales) - Number(a.sales));
    const total = sorted.reduce((s, r) => s + Number(r.sales), 0);
    expect(total).toBe(2480);
    expect(sorted[0].name).toBe("O1005");
    expect(Math.round((Number(sorted[0].sales) / total) * 100)).toBe(92);
    expect(dataset.records.find((r) => r.order_id === "O1005")).toMatchObject({ product_name: "Laptop Pro 14", cust_id: "C004" });
  }, { level: "L1" });
  gap("P19.S020b", "'Why is March high?' answered by a button: drivers found and ranked for the clicked value", "no explain command; the drivers are found by filtering and ranking, as above");
  audited("P19.S021", "Key influencers: permutation importance on held-out rows puts recency first, then complaints and frequency, matching the churn generator's truth (P10.S112); there is no Key Influencers visual", [{ file: "__tests__/parity/p10-tuning-explain-deploy.test.ts", has: ["P10.S112", "recency"] }, { file: "lib/ml/explain/permutation.ts" }], { level: "L1" });
  gap("P19.S022", "A decomposition tree whose 'AI split' picks the field that explains most (Category, then Technology)", "the tree splits by the fields the person picks, level by level");

  ok("P19.S024", "Smart narrative: the text for Sales by region says that 'East' leads with 3.9K (61.8% of the total) and that 'Unknown' is lowest at 75; with a filter on Technology it is written again from the filtered numbers", () => {
    const byRegion = chart(widget("w", "smart-narrative", { columns: [dimension("region")], rows: [measure("sales")] }));
    const text = narrative("sales", byRegion);
    expect(text).toContain('Across 5 categories, total sales is 6.3K.');
    expect(text).toContain('"East" leads with 3.9K (61.8% of the total).');
    expect(text).toContain('"Unknown" is lowest at 75.');
    const technology = chart(widget("w", "smart-narrative", { columns: [dimension("region")], rows: [measure("sales")] }), { page: [condition({ field: "category", op: "in", values: ["Technology"] })] });
    expect(asMap(technology, "sales").East).toBe(3480);
    expect(narrative("sales", technology)).toContain('"East" leads with 3.5K');
  });
  ok("P19.S025", "Quick insight, the majority: of Sales by category 'Technology' leads with 4.9K (78.1% of the total) — the finding a scan for a dominant value would report", () => {
    const rows = chart(widget("w", "smart-narrative", { columns: [dimension("category")], rows: [measure("sales")] }));
    expect(narrative("sales", rows)).toContain('"Technology" leads with 4.9K (78.1% of the total).');
  }, { level: "L1" });
  gap("P19.S025b", "Quick insights that scan a dataset on their own for outliers, trends and correlations", "the profile reports distributions, quality issues and correlations (P02) but ranks no 'insights'");
  gap("P19.S026", "Metric digests and proactive insights pushed to people", "a run's failure or warning can post to a webhook; no digests");
  gap("P19.S027", "A forecast explained in words", "a forecast is drawn with its band; the narrative is not written for it");
  audited("P19.S028", "Segmentation suggestions: k-means with the silhouette, elbow and Calinski–Harabasz scores to choose k (P10.S070)", [{ file: "lib/ml/clustering.ts" }], { level: "L1" });
  gap("P19.S023", "Anomaly detection on a line chart with an explanation (the missing 2022-07 month is flagged)", "anomaly detection works across columns of rows (P10.S077) and on series by change points (P11); a chart does not mark anomalies or explain them");
});

describe("P19 Stage C — generative assistance in authoring", () => {
  gap("P19.S040", "Explain this formula, DAX, M or workflow in plain language", "the assistant can be asked in the Copilot panel; the answer is not checked here");
  gap("P19.S041", "Suggestions to fix a formula error", "the formula editor names the error and the function's example; it does not propose a fix");
  gap("P19.S042", "Generate descriptions for measures and columns", "the model documentation lists what the person wrote (P07.S104); descriptions are not generated");
  gap("P19.S043", "Suggest synonyms for questions", "no question box");
  audited("P19.S044", "Code in a script step written by the assistant: the Copilot's notebook and Python tools run the code it writes", [{ file: "lib/copilot/tools/python.ts" }, { file: "lib/copilot/tools/notebook.ts" }], { level: "L1" });
  gap("P19.S045", "A chart from a description, or restyled in words", "no chart-from-text; the assistant edits the code of a custom chart (P12.S011)");

  ok("P19.S046", "A language function over rows: a Sentiment step reads each comment and writes a label and a score — 'I love it!' is positive, 'Terrible, broke at once' is negative, 'Arrived Tuesday' is neutral — the rule-based way, with no model call", async () => {
    const frame = { rowCount: 3, columns: [{ name: "review", type: "string" as const, values: ["I love it!", "Terrible, broke at once", "Arrived Tuesday"] }] };
    const out = (await runOnFrame(frame, [step("score-sentiment", { column: "review" })])).df;
    const label = out.columns.find((c) => /label|sentiment$/.test(c.name) && c.type === "string") ?? out.columns[out.columns.length - 1];
    expect((label.values as string[]).map((v) => String(v).toLowerCase())).toEqual(["positive", "negative", "neutral"]);
  }, { level: "L1" });
  gap("P19.S046b", "A prompt column: a language model answers a question about each row (COPILOT(), AI.* functions, an LLM prompt node)", "no row-wise model call; sentiment, language, keywords and topics are computed by rules and statistics (P11)");
  audited("P19.S047", "Chat with memory: the Copilot keeps a session with the conversation, the files it touched and checkpoints, and compacts old turns", [{ file: "lib/copilot/session.ts" }, { file: "lib/copilot/compaction.ts" }, { file: "lib/copilot/checkpoints.ts" }], { level: "L1" });
});

describe("P19 Stage D — AI governance", () => {
  gap("P19.S060", "AI respects row- and object-level security: east.manager asking for total sales gets 3900", "the assistant works on the project's files with the signed-in person's permissions; it does not answer from the model under a role (security is P17)");
  gap("P19.S061", "Switches that turn AI off for a tenant or workspace", "AI features are off until the person adds a provider key, per browser");
  audited("P19.S062", "Choice of model and where data goes: providers are configured by the person (own keys, own base URL), the key is kept in the browser's vault and requests go from the browser, or through the app's proxy when chosen", [{ file: "lib/ai/providers/registry.ts" }, { file: "lib/ai/credentials.ts" }, { file: "lib/copilot/providerRoute.ts" }], { level: "L1" });
  audited("P19.S063", "Prompt and response logging: each session keeps its turns, tool calls and token usage, in the browser", [{ file: "lib/copilot/session.ts" }, { file: "lib/copilot/usage.ts" }], { level: "L1" });
  gap("P19.S064", "Citations that link numbers in an answer back to visuals or queries", "no answers from the model");
  gap("P19.S065", "A hallucination test set: 50 questions with golden answers, at least 95% exact match", "no question answering to test; the golden cases run against the engines directly (all the other suites)");
});
