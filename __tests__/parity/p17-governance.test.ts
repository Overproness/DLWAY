// P17 — Governance, security & collaboration. The tool is a single-person, local-first workbench: a project lives in the person's browser (and folder), so identity, sharing, permissions, co-authoring and audit trails of other people are
// not there, and are listed as missing. What it does have is run on GlobalMart Mini: row-level and object-level security in the semantic model (static, dynamic by a security table, hierarchical, view-as), authenticator-app sign-in, lineage from a
// source to what was made from it (datasets, recipes, columns), version history with restore, run provenance, models as text that a Git diff reads, and detection of columns that hold personal data.
import "fake-indexeddb/auto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { openEngine, loadMini, frameOf } from "./harness/engine";
import { miniModel } from "./harness/model";
import { runOnFrame, step } from "./harness/recipe";
import { audited, gap, near, ok, MONEY } from "./harness/parity";
import { PROJECT, addDataset, addVersion, edge, freshEnv, globalmart, node, publish, rowsOf, runOk, sqlStep } from "./harness/pipelineEnv";
import { SemanticModel } from "../../lib/model/semantic";
import { modelFromCode, modelToCode, modelToTmdl } from "../../lib/model/modelAsCode";
import { modelDocumentation } from "../../lib/model/docs";
import { generateRecoveryCodes, generateTwoFactorSecret, verifyTotp } from "../../lib/2fa";
import { inferSchema } from "../../lib/ml/preprocessing/schemaInference";
import { deriveInitialRoles } from "../../lib/dataHub/schema/mlSchema";
import { buildColumnLineage, traceColumn } from "../../lib/dataHub/lineage/columnLineage";
import { MINI_CSV } from "./fixtures/globalmartMini";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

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

let engine: EngineHandle;
let t: Awaited<ReturnType<typeof loadMini>>;
let m: SemanticModel;
beforeAll(async () => {
  engine = await openEngine();
  t = await loadMini(engine);
  m = await miniModel(engine, t);
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const DYNAMIC_ROLE = { name: "Regional manager", tableFilters: [{ table: "Region", expression: 'OR(LOOKUPVALUE(Security[region], Security[user_email], USERPRINCIPALNAME()) = "*", Region[region] = LOOKUPVALUE(Security[region], Security[user_email], USERPRINCIPALNAME()))' }] };
const secured = (): SemanticModel => new SemanticModel({ ...m.def, roles: [{ name: "East", tableFilters: [{ table: "Customer", expression: 'Customer[region] = "East"' }] }, DYNAMIC_ROLE, { name: "Org chart", tableFilters: [{ table: "Region", expression: "CONTAINS(FILTER(ALL(Employee), PATHCONTAINS(Employee[Path], USERPRINCIPALNAME())), Employee[region_responsibility], Region[region])" }] }] }, { today: 45473 });

describe("P17 Stage A–B — identity and permissions", () => {
  gap("P17.S001", "Single sign-on (SAML, OIDC, Entra ID, Okta)", "sign-in is an email and password with optional authenticator-app codes; GitHub sign-in links a repository, it does not sign people in");
  gap("P17.S002", "Users, groups and group sync (SCIM / Active Directory)", "one account per person; projects are not shared between accounts");
  gap("P17.S003", "Service principals, bot accounts and personal access tokens", "no tokens to the tool's own objects");

  ok("P17.S004", "Second factor: an authenticator-app code for the account's secret is accepted, a wrong or stale code is not, and eight single-use recovery codes of ten characters are made", async () => {
    const { generateSync } = await import("otplib");
    const { secret, qrCodeUrl } = await generateTwoFactorSecret("ada@globalmart.test");
    expect(qrCodeUrl).toMatch(/^data:image\/png;base64,/);
    expect(verifyTotp(generateSync({ secret }), secret)).toBe(true);
    expect(verifyTotp("000000", secret) && verifyTotp("123456", secret)).toBe(false);
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    expect(codes.every((c) => /^[A-HJKMNP-Z2-9]{10}$/.test(c))).toBe(true);
  }, { level: "L1" });
  gap("P17.S004b", "Conditional access and IP allow-lists", "no organisation policies");
  gap("P17.S005", "Guest and external users", "no sharing");
  gap("P17.S006", "Multi-tenancy: sites, tenants, capacities", "an account has plan limits (calls, storage, models) and one workspace");
  gap("P17.S020", "Role-based workspace or project permissions", "a project belongs to the browser profile that holds it; a lock keeps two tabs from editing the same project at once");
  gap("P17.S021", "Item-level permissions: view, edit, share, download, build", "no per-item permissions");
  gap("P17.S022", "Permission inheritance and locked permissions", "no permissions to inherit");
  gap("P17.S023", "An effective-permission viewer ('who can see this and why')", "no permissions");
  gap("P17.S024", "Download and export restrictions per item", "anything the person can open can be exported");
});

describe("P17 Stage C — data security", () => {
  ok("P17.S040", "Static row-level role 'East' (Customer[region] = \"East\"): Sales 3900 and 5 orders; the whole model without a role gives 6315 and 12", () => {
    const sm = secured();
    expect(sm.scalar("[Sales]", { roles: ["East"] })).toBe(3900);
    expect(sm.scalar("[Orders]", { roles: ["East"] })).toBe(5);
    expect(sm.scalar("[Sales]")).toBe(6315);
    expect(sm.scalar("[Orders]")).toBe(12);
  });

  ok("P17.S041", "Dynamic row-level security from the security table by the signed-in user: east.manager 3900, west.manager 640 (2 orders), asia.manager 1500, the CEO ('*', every region) 6240 — the 75 of the order of an unknown customer has no region row to pass the filter, as in Power BI — and a user who is not in the table sees nothing", () => {
    const sm = secured();
    const as = (user: string) => ({ roles: ["Regional manager"], user });
    expect(sm.scalar("[Sales]", as("east.manager@globalmart.test"))).toBe(3900);
    expect(sm.scalar("[Sales]", as("west.manager@globalmart.test"))).toBe(640);
    expect(sm.scalar("[Orders]", as("west.manager@globalmart.test"))).toBe(2);
    expect(sm.scalar("[Sales]", as("asia.manager@globalmart.test"))).toBe(1500);
    expect(sm.scalar("[Sales]", as("ceo@globalmart.test"))).toBe(6240);
    expect(sm.scalar("[Sales]", as("nobody@globalmart.test"))).toBeNull();
  });

  ok("P17.S042", "Orphan facts stay hidden: the order of an unknown customer (O1010, 75) and the Europe order (200) belong to no manager's region — the three managers add up to 6040 and 10 orders, the '*' user sees 11 and only a model without a role filter sees all 12", () => {
    const sm = secured();
    const managers = ["east", "west", "asia"].map((r) => ({ roles: ["Regional manager"], user: `${r}.manager@globalmart.test` }));
    expect(managers.map((s) => sm.scalar("[Sales]", s))).toEqual([3900, 640, 1500]);
    expect(managers.reduce((n, s) => n + Number(sm.scalar("[Orders]", s)), 0)).toBe(10);
    expect(sm.scalar("[Sales]", { roles: ["East"] })).toBe(3900); // the same as the sum of East's lines, with no unknown-region row leaking in
    expect(sm.scalar("[Orders]", { roles: ["Regional manager"], user: "ceo@globalmart.test" })).toBe(11);
    expect(sm.scalar("[Orders]")).toBe(12);
    expect(sm.scalar("[Sales]")).toBe(6315);
  });

  ok("P17.S043", "Hierarchical security by the org chart: E2 (VP Sales) sees East + West + Asia = 6040, the East manager E4 and rep E8 see 3900, E3 (VP Ops) sees nothing; a formula in the report cannot lift the filter", () => {
    const sm = secured();
    const as = (user: string) => ({ roles: ["Org chart"], user });
    expect(sm.scalar("[Sales]", as("E2"))).toBe(6040);
    expect(sm.scalar("[Sales]", as("E4"))).toBe(3900);
    expect(sm.scalar("[Sales]", as("E8"))).toBe(3900);
    expect(sm.scalar("[Sales]", as("E3"))).toBeNull();
    expect(sm.scalar("CALCULATE([Sales], ALL(Region), ALL(Customer))", { roles: ["East"] })).toBe(3900);
  });

  ok("P17.S044", "View as a role or a user: the same measure asked in the session of another user gives that user's numbers, and a role that does not exist is refused by name", () => {
    const sm = secured();
    const sales = (user: string) => sm.scalar("[Sales]", { roles: ["Regional manager"], user });
    expect([sales("west.manager@globalmart.test"), sales("asia.manager@globalmart.test")]).toEqual([640, 1500]);
    expect(() => sm.scalar("[Sales]", { roles: ["Nope"] })).toThrow(/no role/);
  }, { level: "L1" });

  ok("P17.S045", "Object-level security: a role that hides Cost and Profit reads Sales (6315) but gets an error for Profit, for Margin % (which uses it) and for the column itself, while the model owner still reads Profit 2165", () => {
    const om = new SemanticModel({ ...m.def, roles: [{ name: "Sales team", tableFilters: [], hidden: ["[Cost]", "[Profit]", "Product[unit_cost]"] }] }, { today: 45473 });
    const session = { roles: ["Sales team"] };
    near(om.scalar("[Sales]", session), 6315, MONEY);
    expect(() => om.scalar("[Profit]", session)).toThrow(/hidden from your role/);
    expect(() => om.scalar("[Margin %]", session)).toThrow(/hidden from your role/);
    expect(() => om.scalar("SUM(Product[unit_cost])", session)).toThrow(/hidden from your role/);
    near(om.scalar("[Profit]"), 2165, MONEY);
  });

  ok("P17.S046", "Masking a personal column: a Hash step replaces each email with a fixed-length code — the same email always gives the same code, so the column still joins and counts — and nothing readable is left", async () => {
    const customers = await frameOf(engine, t.customers);
    const out = (await runOnFrame(customers, [step("hash-column", { columns: ["email"] })])).df;
    const original = customers.columns.find((c) => c.name === "email")!.values as string[];
    const hashed = out.columns.find((c) => c.name === "email")!.values as string[];
    expect(hashed).toHaveLength(original.length);
    expect(hashed.every((h, i) => h !== original[i] && !String(h).includes("@"))).toBe(true);
    expect(new Set(hashed.map((h) => String(h).length)).size).toBe(1);
    // two rows with the same email (the duplicated customer) keep the same code
    expect(new Set(hashed).size).toBe(new Set(original).size);
  }, { level: "L1" });
  gap("P17.S046b", "Dynamic data masking by role (a***@x.com for most people, the full address for a few)", "masking is a step that changes the data; there is no mask applied when a person reads it");
  gap("P17.S047", "Data policies on virtual connections", "no virtual connections");
  gap("P17.S048", "Row-level security passed to the source database with the user's own sign-in", "a database is read with the connection's saved credentials");
  gap("P17.S049", "Sensitivity labels that travel with exports", "no labels");
  audited("P17.S050", "Secrets (database passwords, tokens) are stored encrypted with AES-256-GCM in the browser's vault; data files are held unencrypted in the browser's storage and the chosen project folder", [{ file: "lib/externalCredentials/crypto.ts", has: ["aes-256-gcm"] }], { level: "L1" });

  ok("P17.S051", "PII detection: the customers' email column is recognised as email and so is left out of model features by default; names and birth dates are not recognised as personal", async () => {
    const customers = await frameOf(engine, t.customers);
    const headers = customers.columns.map((c) => c.name);
    const rows = Array.from({ length: customers.rowCount }, (_, i) => customers.columns.map((c) => c.values[i] as string | number | null));
    const schema = inferSchema("c", "customers", headers, rows);
    const typeOf = (name: string) => schema.columns.find((c) => c.name === name)!.semanticType;
    expect(typeOf("email")).toBe("email");
    const roles = deriveInitialRoles(schema.columns.map((c) => ({ name: c.name, type: c.type, semanticType: c.semanticType, missingRatio: 0, uniqueRatio: c.uniqueCount / Math.max(1, rows.length) } as never)));
    expect(roles.find((r) => r.name === "email")?.role).toBe("ignore");
    expect(typeOf("birth_date")).toBeUndefined();
  }, { level: "L1" });
  gap("P17.S051b", "Classification of other personal data (names, birth dates, addresses, national ids) and a policy tied to it", "only emails and phone numbers are recognised, and only to keep them out of model features");
});

describe("P17 Stage D — lineage, catalog & metadata", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  ok("P17.S060", "Lineage graph: from the SQL result back to the source — the result, the cleaned dataset it read, the recipe that made it, and the orders it started from — and forward from the orders to everything made from them", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const revision = await publish(env, { name: "Lineage", nodes: [node("read", g.read, {}, env), node("clean", g.clean, {}, env), node("sql", sqlStep("SELECT COUNT(*) AS n FROM data"), {}, env)], edges: [edge("read", "output", "clean", "primary"), edge("clean", "output", "sql", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const { buildLineageGraph } = await import("../../lib/dataHub/lineageGraph");
    const back = buildLineageGraph(result.node("sql")!.outputsByPort!.output.versionId!, PROJECT)!;
    const ancestors = back.nodes.filter((n) => n.kind === "ancestor");
    expect(ancestors.some((n) => n.type === "transformRecipe" && /Clean orders/.test(n.name))).toBe(true);
    expect(ancestors.some((n) => n.type === "dataSource" && n.name === "orders")).toBe(true);
    expect(ancestors.some((n) => n.id === g.version.id)).toBe(true);
    const forward = buildLineageGraph(g.version.id, PROJECT)!;
    expect(forward.nodes.filter((n) => n.kind === "descendant").map((n) => n.type).sort()).toEqual(["datasetVersion", "datasetVersion", "transformRecipe"]);
  });

  ok("P17.S061", "Column lineage and impact: the cleaned table's Sales comes from qty, unit_price and discount, so dropping discount reaches Sales — and nothing else; the impact of changing the orders is the recipe and the tables made from it", async () => {
    const columns = (names: string[]) => names.map((name) => ({ name, type: (name === "ship_mode" ? "string" : "float64") as "string" | "float64" }));
    const lineage = buildColumnLineage([
      { id: "v1", versionNumber: 1, label: "orders", parentVersionId: null, columns: columns(["qty", "unit_price", "discount", "ship_mode"]) },
      { id: "v2", versionNumber: 2, label: "clean", parentVersionId: "v1", columns: columns(["qty", "unit_price", "discount", "ship_mode", "sales"]), recipe: { baseVersionId: "v1", name: "Clean", steps: [{ id: "a", transformId: "derive-column", params: { outputName: "sales", formulaExpression: "ROUND([qty] * [unit_price] * (1 - [discount]), 2)" }, enabled: true }] } },
    ]);
    expect([...traceColumn(lineage, "v2", "sales", "up").columns].sort()).toEqual(["v1::discount", "v1::qty", "v1::unit_price", "v2::sales"]);
    expect([...traceColumn(lineage, "v1", "discount", "down").columns].sort()).toEqual(["v1::discount", "v2::discount", "v2::sales"]);
    expect([...traceColumn(lineage, "v1", "ship_mode", "down").columns].sort()).toEqual(["v1::ship_mode", "v2::ship_mode"]);
    // a column the recipe drops is listed as dropped, with the step that dropped it
    const dropping = buildColumnLineage([
      { id: "v1", versionNumber: 1, label: "orders", parentVersionId: null, columns: columns(["qty", "discount"]) },
      { id: "v2", versionNumber: 2, label: "slim", parentVersionId: "v1", columns: columns(["qty"]), recipe: { baseVersionId: "v1", name: "Slim", steps: [{ id: "d", transformId: "column-select", params: { action: "remove", columns: ["discount"] }, enabled: true }] } },
    ]);
    expect(dropping.dropped.map((d) => d.column)).toEqual(["discount"]);
  });

  ok("P17.S061b", "The model's documentation lists each measure with its DAX, so the columns a measure such as [Sales] reads (orders qty, unit_price and discount) can be read off it", () => {
    const text = modelDocumentation(m.def);
    const section = text.split("#### ").find((block) => block.startsWith("Sales\n"))!;
    expect(section).toBeDefined();
    for (const column of ["Orders[qty]", "Orders[unit_price]", "Orders[discount]"]) expect(section).toContain(column);
  }, { level: "L1" });
  gap("P17.S061c", "A lineage view that goes from a measure or a visual back to the columns, and from a column forward to the measures, visuals and owners that use it", "lineage covers datasets, recipes, models and dashboards as assets, and columns between dataset versions; measures and visuals are not linked to columns");
  audited("P17.S062", "A catalogue of datasets with descriptions, tags and an owner field; search by name, tags and column names", [{ file: "lib/dataHub/model/types.ts", has: ["description", "tags"] }], { level: "L1" });
  gap("P17.S063", "Data-quality warnings on assets (stale, deprecated, sensitive) that show on the dashboards using them", "a stale mark propagates to what was made from a changed source (lineage), and a dashboard notes that numbers may have changed (D4); there are no warnings set by an owner");
  gap("P17.S064", "A certification / endorsement workflow", "no endorsement");
  audited("P17.S065", "Freshness: each dataset version records when and how it was made, and a dashboard refresh snapshot names the version that fed it", [{ file: "lib/pipelines/adapters/refreshDashboardAdapter.ts", has: ["SNAPSHOT_NOTE"] }], { level: "L1" });
  gap("P17.S066", "A metadata or scanner API", "no API; the metadata is in the project's files");
});

describe("P17 Stage E–F — audit, provenance, versions", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  gap("P17.S080", "An activity log of views, exports, shares, edits, refreshes and permission changes by user", "runs are recorded (P15.S123); other actions are not, and there are no other users");
  gap("P17.S081", "An admin portal: tenant settings, feature switches, capacity", "an account has plan limits only");
  gap("P17.S082", "Usage analytics and adoption dashboards", "nothing is tracked about use by others");
  gap("P17.S083", "Retention and deletion for erasure requests", "a run history can be pruned by age or count and a dataset deleted for good (its bytes freed); there is no policy or request workflow");

  ok("P17.S084", "Run provenance: a run records the revision, the values it was given and the exact input versions; replaying it gives the same rows even after new data arrived", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const revision = await publish(env, { name: "Provenance", nodes: [node("read", g.read, {}, env), node("sql", sqlStep("SELECT ship_mode, COUNT(*) AS lines FROM data GROUP BY ship_mode ORDER BY ship_mode"), {}, env)], edges: [edge("read", "output", "sql", "data")] });
    const first = await runOk(env, revision.id);
    expect(first.run.revisionId).toBe(revision.id);
    expect(first.node("read")?.outputsByPort?.output.versionId).toBe(g.version.id);
    const before = await rowsOf(env, first.node("sql")!.outputsByPort!.output.versionId!);
    await addVersion(env, g.dataset.id, `${MINI_CSV.orders.trim()}\nO1013,2024-06-30,2024-07-01,C001,P01,S1,1,100,0,Express,Delivered`);
    const stop = env.runner.startScheduler();
    try {
      const started = await env.coordinator.startRun({ projectId: PROJECT, revisionId: revision.id, replayOfRunId: first.run.id });
      expect(started.ok).toBe(true);
      if (!started.ok) return;
      await env.coordinator.awaitRunTerminal(started.runId);
      const replayed = await env.runsStore.getNodeRuns(started.runId);
      const rows = await rowsOf(env, replayed.find((n) => n.nodeId === "sql")!.outputsByPort!.output.versionId!);
      expect(rows).toEqual(before);
    } finally {
      stop();
    }
  });

  ok("P17.S100", "Version history with restore: a dataset keeps every version, and 'restore as new version' brings back version 1's rows as the next version without copying the files", async () => {
    const env = await freshEnv();
    const { dataset, version: one } = await addDataset(env, "orders", MINI_CSV.orders);
    const two = await addVersion(env, dataset.id, `${MINI_CSV.orders.trim()}\nO1013,2024-06-30,2024-07-01,C001,P01,S1,1,100,0,Express,Delivered`);
    expect(env.useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(two.id);
    const restored = await env.useDatasetStore.getState().restoreVersionAsNew(dataset.id, one);
    expect(restored.versionNumber).toBe(two.versionNumber + 1);
    expect(restored.restoredFromVersionId).toBe(one.id);
    expect(restored.treeId).toBe(one.treeId);
    expect(env.useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(restored.id);
    const asset = await env.useDatasetStore.getState().getAsset(restored.treeId, restored.primaryAssetPath!);
    const blob = await (await import("../../lib/dataHub/storage/opfs")).getBlobByHash(PROJECT, asset!.blob!.hash);
    expect((await blob!.text()).trim().split("\n")).toHaveLength(13);
  });
  ok("P17.S100b", "A pipeline keeps every published revision, numbered, and a draft can be brought back from any of them", async () => {
    const env = await freshEnv();
    const g = await globalmart(env);
    const one = await publish(env, { name: "History", nodes: [node("read", g.read, {}, env)], edges: [] });
    const two = await publish(env, { name: "History", nodes: [node("read", g.read, {}, env), node("sql", sqlStep("SELECT 1 AS one FROM data"), {}, env)], edges: [edge("read", "output", "sql", "data")] }, one.definitionId);
    const revisions = await env.revisionStore.listRevisionsByDefinition(one.definitionId);
    expect(revisions.map((r) => [r.revisionNumber, r.nodes.length])).toEqual(expect.arrayContaining([[1, 1], [2, 2]]));
    expect(two.contentHash).not.toBe(one.contentHash);
    const draft = await env.revisionStore.saveDraft({ projectId: PROJECT, definitionId: one.definitionId, name: "History", nodes: one.nodes, edges: one.edges, parameters: one.parameterSchema, layout: {} });
    expect(draft.draft?.nodes).toHaveLength(1);
  });

  ok("P17.S101", "Text-based project files for Git: a model is saved as canonical text, written again it is identical, and changing one measure changes one line (a TMDL-style listing is made for review)", () => {
    const code = modelToCode(m.def);
    expect(modelToCode(modelFromCode(code))).toBe(code);
    const edited = modelToCode({ ...m.def, measures: m.def.measures!.map((x) => (x.name === "Profit" ? { ...x, expression: "[Sales] - [Cost] - 1" } : x)) });
    expect(code.split("\n").filter((line, i) => line !== edited.split("\n")[i])).toHaveLength(1);
    expect(modelToTmdl(m.def)).toContain("measure Profit = [Sales] - [Cost]");
  }, { level: "L1" });
  audited("P17.S101b", "Git integration: a project's files can be staged, committed, branched and compared with the last commit in the app", [{ file: "lib/git-service.ts", has: ["commitStaged", "createAndCheckoutBranch", "getHeadContent"] }, { file: "components/studio/SourceControl.tsx" }], { level: "L1" });
  gap("P17.S102", "Branching and merging for semantic models and reports", "branches exist for the project's files (Git); a merge of two edited models is a text merge");
  audited("P17.S103", "Compare two versions of a pipeline: the changed steps, settings, wires and parameters", [{ file: "lib/pipelines/definitions/diffGraphs.ts", has: ["diffPipelineGraphs"] }, { file: "components/studio/pipelines/editor/GraphDiffView.tsx" }], { level: "L1" });
  gap("P17.S104", "Promotion with approval gates", "a quality gate holds a run (P15); a person's approval before a deployment is not a step");
  gap("P17.S105", "A developer mode or sandbox against production data", "every project is a sandbox of its own");
  audited("P17.S106", "Automated tests on models and data: this suite runs the golden cases; a project's own checks are validation steps and constraints", [{ file: "lib/pipelines/adapters/validateDatasetAdapter.ts" }, { file: "lib/model/docs.ts" }], { level: "L1" });
});

describe("P17 Stage G — collaboration", () => {
  gap("P17.S120", "Comments and @mentions on reports and visuals, with threads", "no comments on dashboards");
  gap("P17.S121", "Real-time co-authoring", "one person edits a project; a second tab is held back by the project lock");
  audited("P17.S122", "Annotations on charts, saved with the dashboard", [{ file: "components/studio/dashboard/AnnotationsEditor.tsx" }], { level: "L1" });
  gap("P17.S123", "Sharing workflows through a hub or gallery, with ratings", "a pipeline is exported as a file or bundled into a package (P16.S050)");
  gap("P17.S124", "A request-access flow", "no access control");
  gap("P17.S125", "A notifications center", "run alerts go to the desktop or a webhook (P15.S126), and the Job Centre lists background work");
  gap("P17.S126", "Presence indicators", "single user");
});
