// P16 — Output, publishing, sharing & embedding. What leaves the tool is checked where it lands: a file written into a project folder is read back from that folder; a table kept up to date by a pipeline is read back from the dataset it writes; a pipeline
// handed to another project is imported there. They run the real pipelines (harness/pipelineEnv.ts: real coordinator, adapters and DuckDB-WASM) on GlobalMart Mini. Distribution to people — links, subscriptions, embedding, REST — needs accounts and a server
// that a browser-only tool does not have, and is listed as missing.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { asHandle, FakeDirectory } from "../helpers/fakeFolder";
import { audited, gap, ok } from "./harness/parity";
import { MINI_CSV } from "./fixtures/globalmartMini";
import { PROJECT, addDataset, addVersion, edge, freshEnv, globalmart, node, publish, rowsOf, run, runOk, sqlStep, SALES_BY_SHIP_MODE, type Env } from "./harness/pipelineEnv";
import { toCsvText } from "../../lib/ml/csvText";
import { matchesPipelineSearch, tagsInUse } from "../../lib/pipelines/definitions/search";
import { runAlertFor } from "../../lib/pipelines/runtime/runNotify";
import type { DashboardDocument } from "../../lib/dashboard-store";
import type { PipelineParameter } from "../../lib/pipelines/types";

let mockedActiveProjectId: string | null = null;

vi.mock("@/lib/project-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return {
    ...actual,
    setActiveProjectId: (id: string | null) => {
      mockedActiveProjectId = id;
      actual.setActiveProjectId(id);
    },
    getActiveProjectId: () => mockedActiveProjectId,
    getProjectLockState: () => "leader" as const,
    subscribeProjectLock: () => () => {},
  };
});

/** The project folder on disk, as an in-memory directory the Save files step writes into. */
async function withFolder(env: Env) {
  const folder = await import("../../lib/pipelines/portability/projectFolder");
  const project = new FakeDirectory();
  folder.setProjectFolderAccessForTests(async () => ({ ok: true, root: asHandle(project) }));
  void env;
  return project;
}

const saveStep = (dataFormat: "original" | "csv", folderName = "exports/globalmart", onExisting: "rename" | "replace" = "rename") => ({ operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: folderName, onExisting, dataFormat } });
const upsertStep = (keyColumns: string[]) => ({ operationId: "data.upsertRows", config: { projectId: PROJECT, keyColumns, output: { mode: "dedicated" } } });
const newRowsStep = (keyColumns: string[]) => ({ operationId: "data.newRows", config: { projectId: PROJECT, keyColumns, includeChanged: false, output: { mode: "dedicated" } } });

describe("P16 — what leaves the tool", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  // ── Stage A — data writers ─────────────────────────────────────────────────────────────────────────────────────
  ok("P16.S001", "CSV writer: the cleaned Standard orders are written to the project folder as CSV (header and 7 lines, empty cells empty), and the customers file keeps 'Élodie Martin' intact in UTF-8", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const project = await withFolder(env);
    const customers = await addDataset(env, "customers", MINI_CSV.customers);
    const readCustomers = await env.nodeFromAsset(PROJECT, "dataSource", customers.dataset.id);
    const nodes = [node("read", g.read, {}, env), node("clean", g.clean, {}, env), node("save", saveStep("csv", "exports/orders"), {}, env), node("readC", readCustomers!, {}, env), node("saveC", saveStep("original", "exports/customers"), {}, env)];
    const revision = await publish(env, { name: "Write CSV", nodes, edges: [edge("read", "output", "clean", "primary"), edge("clean", "output", "save", "data"), edge("readC", "output", "saveC", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const files = await project.listAll();
    const orders = files.find((f) => f.startsWith("exports/orders/"))!;
    expect(orders).toMatch(/\.csv$/);
    const text = (await project.read(orders))!;
    const lines = text.trim().split("\n");
    expect(lines).toHaveLength(8);
    expect(lines[0].split(",")).toEqual(expect.arrayContaining(["order_id", "ship_mode", "sales"]));
    expect(lines.slice(1).every((l) => l.includes("Standard"))).toBe(true);
    const customersFile = (await project.read(files.find((f) => f.startsWith("exports/customers/"))!))!;
    expect(customersFile).toContain("Élodie Martin");
    expect(customersFile.charCodeAt(0)).not.toBe(0xfeff);
    expect(customersFile).toBe(MINI_CSV.customers.endsWith("\n") ? MINI_CSV.customers : `${MINI_CSV.customers}\n`);
  });
  ok("P16.S001c", "The CSV text a step writes quotes a cell holding a comma, a quote or a line break (quotes doubled), writes an empty cell for a missing value and ends each line with a line feed", () => {
    expect(toCsvText(["id", "note", "when"], [[1, 'say "hi", twice', null], [2, "two\nlines", "2024-01-05"]])).toBe('id,note,when\n1,"say ""hi"", twice",\n2,"two\nlines",2024-01-05\n');
  });
  gap("P16.S001b", "CSV writer options: delimiter, quote mode, line ending, UTF-8 with a byte-order mark, header on or off, null text, decimal separator, date format, append or fail if the file exists", "the CSV is comma-separated, LF-ended, UTF-8 without a mark, with a header; a file that exists is kept (numbered) or replaced");
  gap("P16.S002", "Excel writer: sheet name, start cell, append or overwrite a sheet, template file, auto-size, freeze header, autofilter", "there is no .xlsx writer (the importer reads workbooks)");
  gap("P16.S003", "Writing into a branded Excel template, cell by cell, with formatting", "no .xlsx writer");

  ok("P16.S004", "Parquet writer: a pipeline's result is a Parquet dataset that reads back in the engine with all its rows, and Save files writes that Parquet file to the folder as it is stored", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const project = await withFolder(env);
    const revision = await publish(env, { name: "Parquet", nodes: [node("read", g.read, {}, env), node("clean", g.clean, {}, env), node("save", saveStep("original", "exports/parquet"), {}, env)], edges: [edge("read", "output", "clean", "primary"), edge("clean", "output", "save", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    expect(await rowsOf(env, result.node("clean")!.outputsByPort!.output.versionId!)).toHaveLength(7);
    const file = (await project.listAll()).find((f) => f.startsWith("exports/parquet/"))!;
    expect(file).toMatch(/\.parquet$/);
    expect((await project.read(file))!.startsWith("PAR1")).toBe(true);
  });
  gap("P16.S004b", "Avro, ORC, JSON, NDJSON, XML and Arrow writers, and a Hive-style partitioned folder (year=2024/month=01/)", "a table is saved as Parquet (as stored) or CSV; 'replace partitions' keeps a table up to date by a column, not by folders");

  ok("P16.S005", "Upsert on a key is idempotent: writing the 12 orders keyed by order_id twice leaves 12 rows; a changed order (O1001 quantity 3) and a new order (O1013) change one row and add one — 13 rows", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const nodes = [node("read", g.read, {}, env), node("upsert", upsertStep(["order_id"]), {}, env)];
    const revision = await publish(env, { name: "Upsert", nodes, edges: [edge("read", "output", "upsert", "data")] });
    const first = await runOk(env, revision.id);
    expect(first.run.status, first.why).toBe("succeeded");
    expect(await rowsOf(env, first.node("upsert")!.outputsByPort!.output.versionId!)).toHaveLength(12);
    const again = await runOk(env, revision.id);
    expect(again.run.status, again.why).toBe("succeeded");
    const same = await rowsOf(env, again.node("upsert")!.outputsByPort!.output.versionId!);
    expect(same).toHaveLength(12);
    // changed and new orders arrive
    const lines = MINI_CSV.orders.trim().split("\n");
    const changed = lines.map((l) => (l.startsWith("O1001,") ? l.replace(/^(O1001,[^,]*,[^,]*,[^,]*,[^,]*,[^,]*,)(\d+)/, "$13") : l));
    await addVersion(env, g.dataset.id, `${changed.join("\n")}\nO1013,2024-06-30,2024-07-01,C001,P01,S1,1,100,0,Standard,Delivered`);
    const third = await runOk(env, revision.id);
    const rows = await rowsOf(env, third.node("upsert")!.outputsByPort!.output.versionId!);
    expect(rows).toHaveLength(13);
    expect(rows.filter((r) => r.order_id === "O1001")).toHaveLength(1);
    expect(Number(rows.find((r) => r.order_id === "O1001")!.qty)).toBe(3);
  });
  audited("P16.S005b", "A database writer: create table, append, truncate and insert, upsert on a key, with a write approval before anything leaves the project", [{ file: "lib/pipelines/adapters/writeDatabaseAdapter.ts", has: ["data.writeDatabase"] }, { file: "lib/pipelines/runtime/writeApprovals.ts" }], { level: "L1" });
  gap("P16.S006", "Bulk loaders: Snowflake COPY, BigQuery load, Redshift COPY", "the database writer inserts rows through the connection");
  gap("P16.S007", "Hyper extract writer and publish a data source to Tableau", "no Tableau output");
  gap("P16.S008", "Push to a Power BI dataset, OneLake or a Lakehouse", "no Microsoft Fabric output");
  gap("P16.S009", "Cloud storage writers (S3, ADLS, GCS, SharePoint)", "files are written to the project folder on the computer; a storage service can be reached through a database or URL connection, not written to as files");
  gap("P16.S010", "Write-back from a dashboard: a user edits a target and it is written to a table", "dashboards are read-only views of a dataset");
  gap("P16.S011", "Model writers PMML, ONNX and pickle (P10)", "a model is saved as a TensorFlow.js or JavaScript model file and exported inside a deployment bundle; PMML, ONNX and pickle are not written");
  audited("P16.S012", "Image writer: a dashboard exports as a PNG and a chart's SVG and CSV data can be exported from the frame", [{ file: "components/studio/Dashboard.tsx", has: ["dashboard.png"] }, { file: "components/studio/dashboard/chartGenerators/bar/render.ts", has: ["export-svg", "export-csv"] }], { level: "L1" });
  gap("P16.S013", "Email with attachments", "no mail sending; a finished run raises an in-app or webhook notification");
  gap("P16.S014", "Dynamic output file names from a field value: one file per region", "Save files names a file after its dataset and version; one table per value is made by a sweep (P15.S063) but is not named by the value");

  ok("P16.S015", "Incremental append with a watermark: the first run takes the 12 orders, after one new order arrives the next run takes only that order, and a run with nothing new takes nothing and stops what follows", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const nodes = [node("read", g.read, {}, env), node("new", newRowsStep(["order_id"]), {}, env), node("count", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env)];
    const revision = await publish(env, { name: "New rows", nodes, edges: [edge("read", "output", "new", "data"), edge("new", "output", "count", "data")] });
    const first = await runOk(env, revision.id);
    expect(first.run.status, first.why).toBe("succeeded");
    expect(await rowsOf(env, first.node("count")!.outputsByPort!.output.versionId!)).toEqual([{ n: 12 }]);
    await addVersion(env, g.dataset.id, `${MINI_CSV.orders.trim()}\nO1013,2024-06-30,2024-07-01,C001,P01,S1,1,100,0,Standard,Delivered`);
    const second = await runOk(env, revision.id);
    expect(second.run.status, second.why).toBe("succeeded");
    expect(await rowsOf(env, second.node("count")!.outputsByPort!.output.versionId!)).toEqual([{ n: 1 }]);
    const third = await runOk(env, revision.id);
    expect(third.run.status, third.why).toBe("succeeded");
    expect(third.node("count")?.status).toBe("skipped");
  });
  gap("P16.S015b", "A slowly changing dimension type 2 writer (valid-from / valid-to history)", "the writers keep the current row for a key (upsert) or add new rows; history rows are not made");

  // ── Stage B — reports & documents ──────────────────────────────────────────────────────────────────────────────
  audited("P16.S030", "A dashboard exports as an image of the current page with its filters applied", [{ file: "components/studio/Dashboard.tsx", has: ["Export PNG"] }], { level: "L1" });
  gap("P16.S030b", "Export a dashboard to PDF (current view, all pages, hidden pages left out)", "the export is a PNG of the open page");
  gap("P16.S031", "Export to PowerPoint, live or as an image per page", "no .pptx output");
  gap("P16.S032", "Crosstab to Excel and a visual's data to CSV from the report", "a chart's data copies as CSV from its frame; a dataset is saved as CSV by a pipeline (P16.S001)");
  gap("P16.S033", "Export underlying or summarized data from a visual, with row limits (150k / 30k)", "no per-visual data export with limits");
  gap("P16.S034", "Paginated, pixel-perfect reports: headers, footers, page numbers, groups with page breaks, subreports", "no paginated report builder");
  gap("P16.S035", "Print layout and print to PDF of a workbook", "no print layout");
  gap("P16.S036", "Word and PowerPoint documents from templates with placeholders", "no document generation");
  gap("P16.S037", "Analyze in Excel: a pivot connected to the published model", "no Excel connection to a model");
  gap("P16.S038", "A live report embedded in PowerPoint", "no live embed");

  // ── Stage C — publishing & content management ─────────────────────────────────────────────────────────────────
  ok("P16.S050", "Publish and hand over: a pipeline is saved as a file (steps, settings, parameters, the names of the datasets it uses) and imported into another project, which says which datasets are missing there", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const parameter: PipelineParameter = { name: "ship_mode", type: "string", default: "Standard" };
    const clean = node("clean", { ...g.clean, config: { ...(g.clean.config as object), parameterValues: { ship_mode: "Standard" } } }, { parameterBindings: { "parameterValues.ship_mode": "ship_mode" } }, env);
    const revision = await publish(env, { name: "Clean orders", nodes: [node("read", g.read, {}, env), clean], edges: [edge("read", "output", "clean", "primary")], parameterSchema: [parameter] });
    const exporter = await import("../../lib/pipelines/portability/exportDefinition");
    const importer = await import("../../lib/pipelines/portability/importDefinition");
    const definition = await env.revisionStore.getDefinition(revision.definitionId);
    const exported = await exporter.buildPipelineExport(PROJECT, definition!);
    expect(exported.ok, exported.ok ? "" : exported.message).toBe(true);
    if (!exported.ok) return;
    const text = exporter.serializePipelineExport(exported.file);
    expect(text).toContain("dlway-pipeline");
    expect(text).not.toContain(PROJECT);
    // another project
    env.projectStore.ensureProject("p-other", "p-other");
    const imported = await importer.importPipelineDefinition("p-other", text);
    expect(imported.ok, imported.ok ? "" : imported.message).toBe(true);
    if (!imported.ok) return;
    expect(imported.report.stepCount).toBe(2);
    expect(imported.report.missing.map((m) => m.name).join(" ")).toMatch(/orders/i);
    expect((imported.report.definition.draft?.parameters ?? []).map((p) => p.name)).toEqual(["ship_mode"]);
  });
  gap("P16.S051", "Workspaces and folders with roles (Admin, Member, Contributor, Viewer) (P17)", "a project belongs to the person who has it open; there are no roles");
  gap("P16.S052", "Apps and audiences: package content for consumers", "no consumer-facing app packaging for dashboards");
  gap("P16.S053", "Embedded credentials versus prompting the user", "credentials are kept in the browser's vault for the person who set them");

  ok("P16.S054", "Scheduled refresh of a report: a pipeline reads the orders and refreshes the dashboard from the new version — the snapshot names the version that fed it — and the schedule that starts it is a cron time or a new dataset version (P15.S120, S121)", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const field = (name: string, type: "dimension" | "measure") => ({ name, id: name, type });
    const dashboard: DashboardDocument = {
      pages: [{ id: "p1", name: "Sales", widgets: [{ id: "w1", datasetId: g.dataset.id, chartType: "bar", shelves: { columns: [field("ship_mode", "dimension")], rows: [field("qty", "measure")], color: [], size: [], shape: [], detail: [], tooltip: [], playAxis: [] }, marks: {}, x: 0, y: 0, width: 4, height: 4 } as never], filters: { segments: {}, regions: {}, dateRange: [0, 100] }, filterConditions: [], crossFilter: null }],
      activePageId: "p1", globalFilters: [], bookmarks: [], parameters: [], calculatedFields: [], fieldTypeOverrides: {},
    };
    env.projectStore.upsertAsset({ id: "visual-report-main", type: "visualReport", name: "Dashboard", module: "visuals", status: "ready", metadata: { document: dashboard } }, PROJECT);
    const nodes = [node("read", g.read, {}, env), node("refresh", { operationId: "report.refreshDashboard", config: { projectId: PROJECT, datasetId: g.dataset.id } }, {}, env)];
    const revision = await publish(env, { name: "Refresh sales report", nodes, edges: [edge("read", "output", "refresh", "data")] });
    const first = await runOk(env, revision.id);
    expect(first.run.status, first.why).toBe("succeeded");
    const snapshot = first.node("refresh")!.outputsByPort!.snapshot;
    expect(env.projectStore.getAsset(snapshot.assetId!, PROJECT)?.type).toBe("reportSnapshot");
    expect(snapshot.versionId).toBe(env.useDatasetStore.getState().datasets[g.dataset.id].currentVersionId);
    // new data arrives, the next run refreshes from it
    const newer = await addVersion(env, g.dataset.id, `${MINI_CSV.orders.trim()}\nO1013,2024-06-30,2024-07-01,C001,P01,S1,1,100,0,Standard,Delivered`);
    const second = await runOk(env, revision.id);
    expect(second.run.status, second.why).toBe("succeeded");
    expect(second.node("refresh")!.outputsByPort!.snapshot.versionId).toBe(newer.id);
  });
  ok("P16.S055", "Dev → Test → Prod: one pipeline, a parameter bound to the dataset it reads — the test stage reads a small copy (2 orders), production reads the full table (12) — and each run records which it used", async () => {
    const env = await freshEnv();
    const prod = await addDataset(env, "orders", MINI_CSV.orders);
    const lines = MINI_CSV.orders.trim().split("\n");
    const test = await addDataset(env, "orders (test)", [lines[0], lines[1], lines[2]].join("\n"));
    const read = await env.nodeFromAsset(PROJECT, "dataSource", prod.dataset.id);
    const parameter: PipelineParameter = { name: "source", type: "string", default: prod.dataset.id };
    const revision = await publish(env, { name: "Staged", nodes: [node("read", read!, { parameterBindings: { datasetId: "source" } }, env), node("count", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env)], edges: [edge("read", "output", "count", "data")], parameterSchema: [parameter] });
    const production = await runOk(env, revision.id);
    expect(production.run.status, production.why).toBe("succeeded");
    expect(await rowsOf(env, production.node("count")!.outputsByPort!.output.versionId!)).toEqual([{ n: 12 }]);
    const staging = await runOk(env, revision.id, { parameterValues: { source: test.dataset.id } });
    expect(staging.run.status, staging.why).toBe("succeeded");
    expect(await rowsOf(env, staging.node("count")!.outputsByPort!.output.versionId!)).toEqual([{ n: 2 }]);
    expect(staging.run.parameterValues).toEqual({ source: test.dataset.id });
  }, { level: "L1" });
  gap("P16.S055b", "Deployment pipelines that compare stages and push content from one to the next", "stages are one pipeline run with different parameter values; there is no stage comparison or promotion");
  gap("P16.S056", "Content endorsement: promoted and certified (P17)", "no endorsement; a dataset has a description and tags");
  ok("P16.S057", "Finding content: pipelines are found by words in their name, description, tags and the names of the datasets they use (any case, any order), and the tags in use are counted", () => {
    const refresh = { name: "Refresh sales report", description: "Weekly dashboard refresh from the orders export", tags: ["Weekly", "reporting"] };
    const churn = { name: "Churn model", description: "Retrain from CRM data", tags: ["ml", "weekly"] };
    expect(matchesPipelineSearch("sales weekly", refresh, [])).toBe(true);
    expect(matchesPipelineSearch("ORDERS", refresh, [])).toBe(true);
    expect(matchesPipelineSearch("customers", refresh, ["orders.csv", "Customers"])).toBe(true);
    expect(matchesPipelineSearch("churn nightly", churn, [])).toBe(false);
    expect(tagsInUse([refresh, churn]).find((t) => t.tag.toLowerCase() === "weekly")?.count).toBe(2);
  }, { level: "L1" });
  gap("P16.S057b", "Favourites, recents and collections of content", "the library lists pipelines with search, tags and sorting");
  gap("P16.S058", "Usage metrics per report (views, viewers, load time)", "no usage tracking: nothing is sent anywhere, and nobody else opens the project");
  audited("P16.S059", "Starter pipelines (templates) are offered from the project's own assets; template apps for dashboards are not", [{ file: "lib/pipelines/templates/templates.ts", has: ["PIPELINE_TEMPLATES"] }], { level: "L1" });
  gap("P16.S060", "Shared dashboards pinning tiles from several reports, with a Q&A tile", "one dashboard per project, with pages");
  gap("P16.S061", "Metrics, scorecards and goals with check-ins and status rules", "no scorecards; a KPI visual shows a value against a target");
  gap("P16.S062", "Mobile apps with offline use, annotate, share and push notifications", "the app runs in a browser, offline once loaded (a progressive web app), without mobile-specific features");
  gap("P16.S063", "Teams, Slack and SharePoint integration: tabs, link unfurl, share a chart in chat", "a run's failure can be sent to a webhook; there is no chat integration");

  // ── Stage D — distribution ─────────────────────────────────────────────────────────────────────────────────────
  gap("P16.S080", "Share links with permissions (people in the organisation, specific people, anyone with the link)", "no hosting: a project is a folder and a pipeline or a deployment bundle is a file that can be handed over (P16.S050)");
  gap("P16.S081", "Subscriptions: an emailed snapshot on a schedule or after a refresh, with the current filters", "no email; a schedule runs a pipeline and the run can raise a webhook");
  ok("P16.S082", "Data-driven alerts: a pipeline finds the days whose Sales are under 100 and, when there are any, stops with a failure that names the threshold — the run fails and raises an alert for the run", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const lowDays = "SELECT order_date, ROUND(SUM(qty * unit_price * (1 - discount)), 2) AS sales FROM data GROUP BY order_date HAVING SUM(qty * unit_price * (1 - discount)) < 100";
    const nodes = [
      node("read", g.read, {}, env),
      node("low", sqlStep(lowDays), {}, env),
      node("any", { operationId: "control.branch", config: { projectId: PROJECT, condition: { kind: "rowCount", op: ">", value: 0 } } }, {}, env),
      node("alert", { operationId: "control.stop", config: { projectId: PROJECT, outcome: "failed", message: "Daily sales fell below 100" } }, {}, env),
    ];
    const revision = await publish(env, { name: "Daily sales watch", nodes, edges: [edge("read", "output", "low", "data"), edge("low", "output", "any", "value"), edge("any", "then", "alert", "after")] });
    const result = await runOk(env, revision.id);
    const days = await rowsOf(env, result.node("low")!.outputsByPort!.output.versionId!);
    expect(days.length).toBeGreaterThan(0);
    expect(days.every((d) => Number(d.sales) < 100)).toBe(true);
    expect(result.run.status, result.why).toBe("failed");
    expect(result.run.failureSummary).toMatch(/Daily sales fell below 100/);
    const alert = runAlertFor(result.run, "Daily sales watch");
    expect(alert?.body ?? "").toMatch(/Daily sales watch|Daily sales fell below 100/);
  }, { level: "L1" });
  gap("P16.S083", "Dynamic per-recipient subscriptions: the East manager receives an East-only PDF", "no recipients or email");
  gap("P16.S084", "Burst distribution: one report per region by a loop", "a sweep runs a pipeline once per value (P15.S063); the results are not sent to anyone");
  gap("P16.S085", "Comments with @mentions on reports (P17)", "no comments on dashboards");
  gap("P16.S086", "Publish to the web (public, anonymous) with admin control", "a model can be deployed as a web page to GitHub Pages or a Hugging Face Space (Deployment); a dashboard cannot be published");

  // ── Stage E — embedding & APIs ─────────────────────────────────────────────────────────────────────────────────
  audited("P16.S100", "A deployed model is a static web page or a web app bundle that can be placed in a portal's iframe; there is no sign-in", [{ file: "lib/deploy/targets/page.ts" }, { file: "lib/deploy/targets/webApp.ts" }], { level: "L1" });
  gap("P16.S101", "Embed for customers with token generation and row-level identity: customer A sees only A's rows", "row-level security is a role filter in the semantic model (P17); there is no token issuing or embedding service");
  gap("P16.S102", "A JavaScript embedding API: set filters, listen to events, export, bookmarks from the parent page", "the chart frames post click events to their own page only");
  gap("P16.S103", "Web components or React components for embedding", "none");
  gap("P16.S104", "REST APIs for content, refresh trigger, export and users", "no server API");
  gap("P16.S105", "A query API over the semantic model (XMLA, DAX execute, semantic layer SQL) so an external app can read [Sales] by region", "the model answers DAX queries inside the app (P07, P08)");
  gap("P16.S106", "A workflow as a REST endpoint with JSON input and output (P15.S127)", "no hosted pipelines");
  gap("P16.S107", "Webhooks on events: refresh complete, content published", "a failed, gated or warned run can post to a webhook (P15.S126); a successful refresh does so only when the 'on done' alert is on");
  gap("P16.S108", "White-labelling and custom theming of an embedded experience", "a dashboard has light and dark themes and chart palettes; there is no embedded experience");
});
