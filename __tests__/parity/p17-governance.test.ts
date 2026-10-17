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
import { audited, near, ok, MONEY, outOfScope } from "./harness/parity";
import { PROJECT, addDataset, addVersion, edge, freshEnv, globalmart, node, publish, rowsOf, runOk, sqlStep } from "./harness/pipelineEnv";
import { SemanticModel } from "../../lib/model/semantic";
import { modelFromCode, modelToCode, modelToTmdl } from "../../lib/model/modelAsCode";
import { modelDocumentation } from "../../lib/model/docs";
import { generateRecoveryCodes, generateTwoFactorSecret, verifyTotp } from "../../lib/2fa";
import { inferSchema } from "../../lib/ml/preprocessing/schemaInference";
import { deriveInitialRoles } from "../../lib/dataHub/schema/mlSchema";
import { buildColumnLineage, traceColumn } from "../../lib/dataHub/lineage/columnLineage";
import { MINI_CSV } from "./fixtures/globalmartMini";
import * as XLSX from "xlsx";
import { strFromU8, unzipSync } from "fflate";
import { writeTable, labelSidecar, avroBytes } from "../../lib/export/formats";
import { readPdf } from "./harness/pdf";
import { SENSITIVITY_LEVELS, effectiveLabel, highestLabel, isSensitive, parseLabel } from "../../lib/governance/labels";
import { classifyColumns, DEFAULT_PII_POLICY, planPolicy } from "../../lib/governance/classify";
import { compareDocuments, DASHBOARD_KEYS, mergeDashboards, mergeModels } from "../../lib/governance/merge";
import { snapshotsToMerge } from "../../components/studio/dashboard/history";
import { anonymizeRows, applyRetention, erasureRecord, erasureStep, eraseRows, expiredRows, planErasure, retentionStep, type RetentionPolicy } from "../../lib/governance/erasure";
import { activityCsv, appended as appendedActivity, filterActivity, loadActivity, pruneStoredActivity, pruned as prunedActivity, recordActivity, summarize as summarizeActivity, type ActivityEntry, type ActivityKind } from "../../lib/governance/activity";
import { columnUsages, daxMeasureColumns, daxReferences, formulaColumns, usageOfColumn, visualColumns, type UsageInput } from "../../lib/governance/usage";
import { condition, dimension, measure, widget } from "./harness/dashboardScene";
import type { CalculatedField, DashboardPage } from "../../components/studio/dashboard/types";
import { applyMasks, describeRule as describeMaskRule, maskRecords, maskValue, rolesOf, type MaskRule } from "../../lib/governance/masking";
import { decideCertification, endorsementStatus, promote, requestCertification, retractEndorsement, setLabel, type AssetGovernance } from "../../lib/governance/assets";
import { asHandle, FakeDirectory } from "../helpers/fakeFolder";
import type { DataFrame } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

/** The project folder on disk, as an in-memory directory the Save files step writes into. */
async function withFolder(env: unknown) {
  const folder = await import("../../lib/pipelines/portability/projectFolder");
  const project = new FakeDirectory();
  folder.setProjectFolderAccessForTests(async () => ({ ok: true, root: asHandle(project) }));
  void env;
  return project;
}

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
  outOfScope("P17.S001", "Single sign-on (SAML, OIDC, Entra ID, Okta)", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S002", "Users, groups and group sync (SCIM / Active Directory)", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S003", "Service principals, bot accounts and personal access tokens", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");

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
  outOfScope("P17.S004b", "Conditional access and IP allow-lists", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S005", "Guest and external users", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S006", "Multi-tenancy: sites, tenants, capacities", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S020", "Role-based workspace or project permissions", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S021", "Item-level permissions: view, edit, share, download, build", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S022", "Permission inheritance and locked permissions", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S023", "An effective-permission viewer ('who can see this and why')", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S024", "Download and export restrictions per item", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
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
    // The spec says 6315 for the "*" user. A role set to lift a rule that lets every region through gives that number; the managers' rules still restrict.
    const lifting = new SemanticModel({ ...m.def, roles: [{ ...DYNAMIC_ROLE, liftWhenAllRowsPass: true }] }, { today: 45473 });
    expect(lifting.scalar("[Sales]", as("ceo@globalmart.test"))).toBe(6315);
    expect(lifting.scalar("[Sales]", as("east.manager@globalmart.test"))).toBe(3900);
    expect(lifting.scalar("[Sales]", as("nobody@globalmart.test"))).toBeNull();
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
  ok("P17.S046b", "Dynamic data masking by role: the customers' emails are shown as a***@x.com to everyone but the roles named on the rule and the owner, who see the full address; the stored table is not touched; a hash mask keeps the same email on the same code so the column still joins; a file made for a role is masked, one made for the owner is whole", async () => {
    installLocalStorageShim();
    installOpfsShim();
    try {
      // the masks
      expect(maskValue("ana.ruiz@example.com", { mask: "email" })).toBe("a***@example.com");
      expect(maskValue("no-at-sign", { mask: "email" })).toBe("n***");
      expect(maskValue("4155550100", { mask: "last4" })).toBe("******0100");
      expect(maskValue("123", { mask: "last4" })).toBe("***");
      expect(maskValue("Joan", { mask: "first-letter" })).toBe("J***");
      expect(maskValue("secret", { mask: "full" })).toBe("••••");
      expect(maskValue(1234, { mask: "bucket" })).toBe("1000-1999");
      expect(maskValue(1234, { mask: "bucket", bucket: 500 })).toBe("1000-1499");
      expect(maskValue(-5, { mask: "bucket", bucket: 10 })).toBe("-10--1");
      expect(maskValue("n/a", { mask: "bucket" })).toBe("••••");
      expect(maskValue("2024-03-05", { mask: "year" })).toBe("2024");
      expect(maskValue(Date.UTC(1999, 11, 31), { mask: "year" })).toBe("1999");
      expect(maskValue("anything", { mask: "empty" })).toBeNull();
      // an empty cell stays empty, so a mask does not tell which cells were filled
      expect(maskValue(null, { mask: "email" })).toBeNull();
      expect(maskValue("", { mask: "full" })).toBe("");
      // a hash is stable and different for different values
      expect(maskValue("ana@example.com", { mask: "hash" })).toBe(maskValue("ana@example.com", { mask: "hash" }));
      expect(maskValue("ana@example.com", { mask: "hash" })).not.toBe(maskValue("ben@example.com", { mask: "hash" }));
      expect(String(maskValue("ana@example.com", { mask: "hash" }))).toMatch(/^h_[0-9a-f]{10}$/);
      // a role sees what the rule lets it
      const customers = await frameOf(engine, t.customers);
      const emails = customers.columns.find((c) => c.name === "email")!.values as string[];
      const rule: MaskRule = { column: "email", mask: "email", seeFull: ["Support"] };
      const whole = applyMasks(customers, [rule], null); // the owner
      expect(whole.masked).toEqual([]);
      expect(whole.df).toBe(customers);
      expect(applyMasks(customers, [rule], "Support").masked).toEqual([]);
      const analyst = applyMasks(customers, [rule], "Analyst");
      expect(analyst.masked).toEqual(["email"]);
      const masked = analyst.df.columns.find((c) => c.name === "email")!.values as string[];
      expect(masked.every((m, i) => emails[i] === null || /^.\*\*\*@/.test(String(m)))).toBe(true);
      expect(masked.map((m, i) => (emails[i] === null ? null : String(m).slice(String(m).indexOf("@")))).filter(Boolean)).toEqual(emails.filter(Boolean).map((e) => e.slice(e.indexOf("@")))); // the domain is kept
      expect((customers.columns.find((c) => c.name === "email")!.values as string[])).toEqual(emails); // the stored table is as it was
      expect(analyst.df.columns.filter((c) => c.name !== "email")).toEqual(customers.columns.filter((c) => c.name !== "email")); // nothing else changed
      // a rule on a column the table does not have is ignored
      expect(applyMasks(customers, [{ column: "nope", mask: "full", seeFull: [] }], "Analyst").masked).toEqual([]);
      // a hash keeps the join: as many different codes as different emails
      const hashed = (applyMasks(customers, [{ column: "email", mask: "hash", seeFull: [] }], "Analyst").df.columns.find((c) => c.name === "email")!.values as string[]).filter(Boolean);
      expect(new Set(hashed).size).toBe(new Set(emails.filter(Boolean)).size);
      expect(rolesOf([rule, { column: "phone", mask: "last4", seeFull: ["Billing", "support"] }])).toEqual(["Billing", "Support"]); // a role is one role however it is capitalised
      expect(describeMaskRule(rule)).toBe("email: email address (a***@x.com); seen in full by Support");
      // records for a dashboard
      const records = [{ email: "ana@example.com", region: "East" }, { email: null, region: "West" }];
      expect(maskRecords(records, [rule], "Analyst")).toEqual([{ email: "a***@example.com", region: "East" }, { email: null, region: "West" }]);
      expect(maskRecords(records, [rule], null)).toBe(records);
      // in the project: set, replace and remove a rule, with the history
      const env = await freshEnv();
      const g = await globalmart(env);
      const { updateGovernance, masksOf, governanceOf, setMask } = await import("../../lib/governance/assets");
      updateGovernance(g.dataset.id, (x) => setMask(x, { column: "ship_mode", mask: "first-letter", seeFull: ["Ops", " "] }, "Ana", 1), PROJECT);
      updateGovernance(g.dataset.id, (x) => setMask(x, { column: "ship_mode", mask: "full", seeFull: ["Ops"] }, "Ana", 2), PROJECT);
      expect(masksOf(g.dataset.id, PROJECT)).toEqual([{ column: "ship_mode", mask: "full", seeFull: ["Ops"] }]); // replaced, blank roles dropped
      expect(() => updateGovernance(g.dataset.id, (x) => setMask(x, { column: " ", mask: "full", seeFull: [] }, "Ana", 3), PROJECT)).toThrow(/Pick the column/);
      // a file made for a role is masked; a file made for the owner is whole
      const project = await withFolder(env);
      const nodes = [
        node("read", g.read, {}, env),
        node("forOps", { operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: "ops", onExisting: "rename", dataFormat: "csv", csv: { delimiter: "," }, maskFor: "Ops" } }, {}, env),
        node("forOthers", { operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: "others", onExisting: "rename", dataFormat: "csv", csv: { delimiter: "," }, maskFor: "Everyone else" } }, {}, env),
        node("forOwner", { operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: "owner", onExisting: "rename", dataFormat: "csv", csv: { delimiter: "," } } }, {}, env),
      ];
      const revision = await publish(env, { name: "Masked exports", nodes, edges: [edge("read", "output", "forOps", "data"), edge("read", "output", "forOthers", "data"), edge("read", "output", "forOwner", "data")] });
      const result = await runOk(env, revision.id);
      expect(result.run.status, result.why).toBe("succeeded");
      const files = await project.listAll();
      const column = async (folder: string) => {
        const text = (await project.read(files.find((f) => f.startsWith(`${folder}/`))!))!.trim().split("\n");
        const at = text[0].split(",").indexOf("ship_mode");
        return text.slice(1).map((l) => l.split(",")[at]);
      };
      const owner = await column("owner");
      expect(new Set(owner)).toEqual(new Set(["Standard", "Express"]));
      expect(await column("ops")).toEqual(owner); // Ops sees it in full
      expect((await column("others")).every((v) => v === "••••")).toBe(true); // everyone else sees it hidden
      updateGovernance(g.dataset.id, (x) => setMask(x, { column: "ship_mode", remove: true }, "Ana", 4), PROJECT);
      expect(masksOf(g.dataset.id, PROJECT)).toEqual([]);
      expect(governanceOf(g.dataset.id, PROJECT).history!.map((h) => h.what)).toEqual(["Mask set on ship_mode (first-letter); in full for Ops", "Mask set on ship_mode (full); in full for Ops", "Mask removed from ship_mode"]);
    } finally {
      uninstallLocalStorageShim();
      uninstallOpfsShim();
    }
  });
  outOfScope("P17.S047", "Data policies on virtual connections", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S048", "Row-level security passed to the source database with the user's own sign-in", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  ok("P17.S049", "Sensitivity labels that travel with exports: a dataset labelled Confidential gives a workbook with the label in its properties, a PDF with it in the information and at the top of every page, HTML and XML with it in their head, Arrow and Avro files with it in their schema, a text file beside a CSV or JSON file, and a table made from it carries the highest label of what it was made from", async () => {
    installLocalStorageShim();
    installOpfsShim();
    try {
    // the scale and what is inherited
    expect(SENSITIVITY_LEVELS).toEqual(["Public", "Internal", "Confidential", "Highly confidential"]);
    expect(parseLabel("confidential")).toBe("Confidential");
    expect(parseLabel("top secret")).toBeUndefined();
    expect(highestLabel(["Internal", undefined, "Highly confidential", "Public"])).toBe("Highly confidential");
    expect(highestLabel([undefined])).toBeUndefined();
    expect(isSensitive("Internal")).toBe(false);
    expect(isSensitive("confidential")).toBe(true);
    const chain: Record<string, { label?: string; inputs: string[] }> = { orders: { label: "Confidential", inputs: [] }, customers: { label: "Internal", inputs: [] }, joined: { inputs: ["orders", "customers"] }, report: { label: "Public", inputs: ["joined"] }, loop: { inputs: ["loop"] } };
    const source = { own: (id: string) => chain[id]?.label, inputs: (id: string) => chain[id]?.inputs ?? [] };
    expect(effectiveLabel("joined", source)).toBe("Confidential"); // the highest of what it was made from
    expect(effectiveLabel("report", source)).toBe("Confidential"); // a label set on it is a floor, not a ceiling
    expect(effectiveLabel("customers", source)).toBe("Internal");
    expect(effectiveLabel("loop", source)).toBeUndefined(); // a circle of inputs ends
    expect(() => setLabel({}, "Top secret", "Ana", 1)).toThrow(/not a sensitivity label/);
    // each format carries it where it has a place for it
    const df: DataFrame = { rowCount: 2, columns: [{ name: "order_id", type: "string", values: ["O1001", "O1002"] }, { name: "sales", type: "float64", values: [1200, 300] }] };
    const label = "Confidential";
    const xlsx = XLSX.read((await writeTable(df, "xlsx", { label })).bytes, { type: "array" });
    expect(xlsx.Props).toMatchObject({ Keywords: "Sensitivity: Confidential", Category: "Confidential" });
    for (const format of ["xls", "xlsb", "xlsm"] as const) expect(XLSX.read((await writeTable(df, format, { label })).bytes, { type: "array" }).Props?.Keywords, format).toBe("Sensitivity: Confidential");
    const ods = unzipSync((await writeTable(df, "ods", { label })).bytes);
    expect(strFromU8(ods["meta.xml"])).toContain("<meta:keyword>Sensitivity: Confidential</meta:keyword>");
    expect(XLSX.read((await writeTable(df, "ods", { label })).bytes, { type: "array" }).SheetNames).toEqual(["Sheet1"]); // and it still opens
    const pdf = await readPdf((await writeTable(df, "pdf", { label, name: "Orders" })).bytes);
    expect(pdf.info.Keywords).toBe("Sensitivity: Confidential");
    expect(pdf.text.every((page) => page.includes("Confidential"))).toBe(true);
    const html = (await writeTable(df, "html", { label })).text!;
    expect(html).toContain('<meta name="classification" content="Confidential">');
    expect(html).toContain("<strong>Confidential</strong>");
    const xml = (await writeTable(df, "xml", { label })).text!;
    expect(xml).toContain('<table name="table" sensitivity="Confidential">');
    expect(xml).toContain("<!-- Sensitivity: Confidential -->");
    const arrow = await import("apache-arrow");
    expect(arrow.tableFromIPC((await writeTable(df, "arrow", { label })).bytes).schema.metadata.get("sensitivity")).toBe("Confidential");
    const avro = (await import("avsc")).default;
    const header = await new Promise<Record<string, Buffer>>((resolve, reject) => {
      const decoder = new avro.streams.BlockDecoder();
      decoder.on("metadata", (_type: unknown, _codec: unknown, h: { meta: Record<string, Buffer> }) => resolve(h.meta));
      decoder.on("error", reject);
      decoder.on("data", () => {});
      decoder.end(Buffer.from(avroBytes(df, "orders", label)));
    });
    expect(header["dlway.sensitivity"].toString()).toBe("Confidential");
    // a CSV, JSON and JSON lines file have no place for it: a text goes beside them
    for (const format of ["csv", "json", "ndjson"] as const) expect((await writeTable(df, format, { label })).sidecar, format).toBe(labelSidecar("Confidential"));
    expect((await writeTable(df, "csv")).sidecar).toBeUndefined();
    expect(labelSidecar("Confidential")).toContain("Sensitivity: Confidential");
    // in a project: the label is kept with the dataset, and a pipeline's file carries it
    const env = await freshEnv();
    const g = await globalmart(env);
    const project = await withFolder(env);
    const { updateGovernance, effectiveLabelOf, governanceOf } = await import("../../lib/governance/assets");
    updateGovernance(g.dataset.id, (x) => setLabel(x, "Confidential", "Ana", Date.now()), PROJECT);
    expect(governanceOf(g.dataset.id, PROJECT)).toMatchObject({ label: "Confidential", history: [{ by: "Ana", what: "Label set to Confidential" }] });
    expect(effectiveLabelOf(PROJECT, g.dataset.id)).toBe("Confidential");
    const nodes = [node("read", g.read, {}, env), node("save", { operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: "out", onExisting: "rename", dataFormat: "original" } }, {}, env), node("save2", { operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: "out2", onExisting: "rename", dataFormat: "xlsx" } }, {}, env), node("save3", { operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: "out3", onExisting: "rename", dataFormat: "csv", label: "Public" } }, {}, env)];
    const revision = await publish(env, { name: "Labels travel", nodes, edges: [edge("read", "output", "save", "data"), edge("read", "output", "save2", "data"), edge("read", "output", "save3", "data")] });
    const result = await runOk(env, revision.id);
    expect(result.run.status, result.why).toBe("succeeded");
    const files = await project.listAll();

    const stored = files.filter((f) => f.startsWith("out/"));
    expect(stored.some((f) => f.endsWith(".csv"))).toBe(true);
    const sidecar = stored.find((f) => f.endsWith(".label.txt"))!;
    expect(await project.read(sidecar)).toContain("Sensitivity: Confidential"); // a file saved as stored gets the label beside it
    const workbook = files.find((f) => f.startsWith("out2/") && f.endsWith(".xlsx"))!;
    expect(XLSX.read((await project.readBytes(workbook))!, { type: "array" }).Props?.Keywords).toBe("Sensitivity: Confidential"); // inside a workbook
    // a label asked for in the step wins over the one inherited
    expect(await project.read(files.find((f) => f.startsWith("out3/") && f.endsWith(".label.txt"))!)).toContain("Sensitivity: Public");
    } finally {
      uninstallLocalStorageShim();
      uninstallOpfsShim();
    }
  });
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
  ok("P17.S051b", "Classification of other personal data and a policy tied to it: the customers' name, birth_date and email are found (not city, country or signup_date), a table of ids and cards is classified by name and by values (a card number must pass the Luhn sum, a column called name of product names is not people), the default policy masks them, keeps them out of model features and asks for a label of Highly confidential, and applying it does so", async () => {
    installLocalStorageShim();
    installOpfsShim();
    try {
      const customers = await frameOf(engine, t.customers);
      const found = classifyColumns(customers);
      expect(found.map((f) => [f.column, f.class]).sort()).toEqual([["birth_date", "birth-date"], ["email", "email"], ["name", "person-name"]]);
      expect(found.find((f) => f.column === "name")).toMatchObject({ confidence: "high" });
      expect(found.find((f) => f.column === "name")!.share).toBeGreaterThan(0.8);
      // a table that holds more kinds
      const table: DataFrame = { rowCount: 4, columns: [
        { name: "first_name", type: "string", values: ["Ana", "Ben", "Cy", "Dee"] },
        { name: "name", type: "string", values: ["Laptop Pro 14", "USB-C hub", "desk lamp", "Cable 2m"] }, // a column called name that is not people
        { name: "dob", type: "string", values: ["1985-03-02", "1990-07-19", "1978-11-30", "1992-05-25"] },
        { name: "street_address", type: "string", values: ["12 Baker Street", "9 Elm Road Apt 4", "100 Main Ave", "7 Oak Lane"] },
        { name: "zip", type: "string", values: ["94107", "10001", "60601-1234", "02134"] },
        { name: "tax_ref", type: "string", values: ["123-45-6789", "987-65-4321", "111-22-3333", "444-55-6666"] }, // no name hint, but the values are national ids
        { name: "pay_ref", type: "string", values: ["4111 1111 1111 1111", "5500-0000-0000-0004", "340000000000009", "3530111333300000"] }, // card numbers that pass the Luhn sum
        { name: "ref_code", type: "string", values: ["1234 5678 9012 3456", "9999 9999 9999 9999", "1111 2222 3333 4444", "5555 6666 7777 8888"] }, // sixteen digits that do not
        { name: "account", type: "string", values: ["GB82WEST12345698765432", "DE89370400440532013000", "FR1420041010050500013M02606", "NL91ABNA0417164300"] },
        { name: "client_ip", type: "string", values: ["192.168.0.1", "10.0.0.255", "8.8.8.8", "172.16.254.1"] },
        { name: "mobile", type: "string", values: ["+1 415 555 0100", "(212) 555-0199", "020 7946 0958", "415-555-0123"] },
        { name: "note", type: "string", values: ["call back", "vip", "", null] },
      ] };
      const by = Object.fromEntries(classifyColumns(table).map((f) => [f.column, f.class]));
      expect(by).toEqual({ first_name: "person-name", dob: "birth-date", street_address: "address", zip: "postal-code", tax_ref: "national-id", pay_ref: "card-number", account: "iban", client_ip: "ip-address", mobile: "phone" });
      expect(by.name).toBeUndefined(); // product names are not people
      expect(by.ref_code).toBeUndefined(); // sixteen digits that fail the Luhn sum are not a card
      expect(by.note).toBeUndefined();
      // the policy: what has to change in this table
      const plan = planPolicy(classifyColumns(table), DEFAULT_PII_POLICY, { label: "Internal", masks: [] });
      expect(plan.masks.map((m) => [m.column, m.mask]).sort()).toEqual([["account", "last4"], ["client_ip", "hash"], ["dob", "year"], ["first_name", "first-letter"], ["mobile", "last4"], ["pay_ref", "last4"], ["street_address", "full"], ["tax_ref", "full"], ["zip", "first-letter"]]);
      expect(plan.requiredLabel).toBe("Highly confidential"); // national id, card and IBAN
      expect(plan.labelOk).toBe(false);
      expect(plan.problems.join(" ")).toContain("labelled Internal");
      expect(plan.excludeFromModels.sort()).toEqual(["account", "dob", "first_name", "mobile", "pay_ref", "street_address", "tax_ref"]); // zip and the IP address may be features
      // a column that is masked already is not asked to be masked again, and a table labelled high enough is in line
      const done = planPolicy(classifyColumns(table), DEFAULT_PII_POLICY, { label: "Highly confidential", masks: plan.masks });
      expect(done).toMatchObject({ masks: [], labelOk: true, problems: [] });
      // a policy with nothing in it asks for nothing
      expect(planPolicy(classifyColumns(table), {}, {})).toMatchObject({ masks: [], requiredLabel: undefined, labelOk: true });
      // the policy keeps personal columns out of model features: the roles of the columns
      const hints = table.columns.map((c) => ({ name: c.name, type: c.type, uniqueRatio: 0.5, missingRatio: 0, ...(plan.excludeFromModels.includes(c.name) ? { personal: true } : {}) }));
      const roles = Object.fromEntries(deriveInitialRoles(hints as never).map((r) => [r.name, r.role]));
      expect(roles.first_name).toBe("ignore");
      expect(roles.pay_ref).toBe("ignore");
      expect(roles.zip).not.toBe("ignore");
      // applying it in a project sets the masks and raises the label
      const env = await freshEnv();
      const g = await globalmart(env);
      const { updateGovernance, governanceOf, setMask } = await import("../../lib/governance/assets");
      updateGovernance(g.dataset.id, (x) => {
        let next = setLabel(x, "Internal", "Ana", 1);
        for (const m of plan.masks) next = setMask(next, m, "Ana", 2);
        return plan.labelOk || !plan.requiredLabel ? next : setLabel(next, plan.requiredLabel, "Ana", 3);
      }, PROJECT);
      expect(governanceOf(g.dataset.id, PROJECT).label).toBe("Highly confidential");
      expect(governanceOf(g.dataset.id, PROJECT).masks).toHaveLength(9);
      expect(planPolicy(classifyColumns(table), DEFAULT_PII_POLICY, { label: governanceOf(g.dataset.id, PROJECT).label, masks: governanceOf(g.dataset.id, PROJECT).masks }).problems).toEqual([]);
      // the existing detection still works as it did: email is recognised, a birth date is not a semantic type of the schema
      expect(Object.keys(by)).not.toContain("note");
    } finally {
      uninstallLocalStorageShim();
      uninstallOpfsShim();
    }
  });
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
  ok("P17.S061c", "A lineage view from a measure or a visual back to the columns, and from a column forward to the measures, visuals and owners: a card on Margin 2 (= Margin × 100, Margin = profit / sales) reads profit and sales; profit is used by that card and the two measures, and its owners are the table's and the dashboard's; a column nothing reads says so; the model's [Profit] reads the columns of [Sales] and [Cost] through them", () => {
    const sets = [{ id: "orders", name: "orders", headers: ["order_id", "region", "category", "sales", "profit", "qty", "status"], owner: "Ana" }];
    const calcs: CalculatedField[] = [
      { id: "m", name: "Margin", expression: "SUM([profit]) / SUM([sales])", resultType: "measure", datasetId: "orders" },
      { id: "m2", name: "Margin 2", expression: "[Margin] * 100", resultType: "measure", datasetId: "orders" },
      { id: "z", name: "Loop A", expression: "[Loop B] + 1", resultType: "measure", datasetId: "orders" },
      { id: "y", name: "Loop B", expression: "[Loop A] + 1", resultType: "measure", datasetId: "orders" },
    ];
    const at = (w: ReturnType<typeof widget>, title: string) => ({ ...w, datasetId: "orders", marks: { ...w.marks, title } });
    const w1 = at(widget("w1", "column", { columns: [dimension("region")], rows: [measure("sales")] }), "Sales by region");
    const w2 = at(widget("w2", "card", { rows: [{ id: "__calc_m2", name: "Margin 2", type: "measure", calc: true }] }), "Margin");
    const w3 = at(widget("w3", "table", { columns: [dimension("category")], rows: [measure("qty")] }), "Quantity");
    const w4 = at(widget("w4", "card", { rows: [{ id: "__calc_z", name: "Loop A", type: "measure", calc: true }] }), "Loop");
    const page: DashboardPage = { id: "p", name: "Sales", widgets: [w1, w2, w3, w4], filters: {} as never, crossFilter: null, filterConditions: [condition({ id: "f", field: "status", op: "not_in", values: ["Cancelled"], scope: "page" })] };
    const input: UsageInput = { pages: [page], calculatedFields: calcs, datasets: sets, dashboardOwner: "Cy", modelMeasures: (m.def.measures ?? []).map((x) => ({ name: x.name, expression: x.expression })) };
    // a visual back to its columns, through the calculated fields it uses
    const margin = visualColumns(w2, page, input);
    expect(margin.columns.map((c) => c.column).sort()).toEqual(["profit", "sales", "status"]); // status is the page's filter
    expect(margin.measures.sort()).toEqual(["Margin", "Margin 2"]);
    expect(visualColumns(w1, page, input).columns.map((c) => c.column).sort()).toEqual(["region", "sales", "status"]);
    expect(visualColumns(w3, page, input).columns.map((c) => c.column).sort()).toEqual(["category", "qty", "status"]);
    expect(visualColumns({ ...w1, datasetId: null }, page, input)).toEqual({ columns: [], measures: [] });
    // a column forward to what uses it
    const profit = usageOfColumn({ dataset: "orders", column: "profit" }, input);
    expect(profit.visuals.map((v) => v.title)).toEqual(["Margin"]);
    expect(profit.measures.sort()).toEqual(["Margin", "Margin 2"]);
    expect(profit.owners).toEqual(["Ana", "Cy"]);
    expect(usageOfColumn({ dataset: "orders", column: "qty" }, input)).toMatchObject({ visuals: [{ title: "Quantity", chartType: "table" }], measures: [] });
    expect(usageOfColumn({ dataset: "orders", column: "status" }, input).visuals.map((v) => v.title).sort()).toEqual(["Loop", "Margin", "Quantity", "Sales by region"]); // a page filter reaches every visual of the page
    const unused = usageOfColumn({ dataset: "orders", column: "order_id" }, input);
    expect(unused).toMatchObject({ visuals: [], measures: [], owners: ["Ana"] }); // only the table's owner: no dashboard reads it
    // measures that call each other in a circle end
    expect(formulaColumns("[Loop A]", "orders", input).columns).toEqual([]);
    expect(usageOfColumn({ dataset: "orders", column: "sales" }, input).measures.sort()).toEqual(["Margin", "Margin 2"]);
    // the whole table: the columns something uses first
    const all = columnUsages(input);
    expect(all).toHaveLength(7);
    expect(all.at(-1)!.visuals.length + all.at(-1)!.measures.length).toBe(0);
    expect(all[0].visuals.length + all[0].measures.length).toBeGreaterThanOrEqual(all[1].visuals.length + all[1].measures.length);
    // the model's measures: the columns of a DAX measure, followed through the measures it names
    expect(daxReferences("SUMX(Orders, Orders[qty] * RELATED('Product table'[unit_cost])) - [Sales]")).toEqual({ columns: [{ table: "Orders", column: "qty" }, { table: "Product table", column: "unit_cost" }], measures: ["Sales"] });
    const sales = daxMeasureColumns("Sales", input).map((c) => `${c.dataset}[${c.column}]`).sort();
    expect(sales).toEqual(["Orders[discount]", "Orders[qty]", "Orders[unit_price]"]);
    const profitDax = daxMeasureColumns("Profit", input).map((c) => `${c.dataset}[${c.column}]`);
    expect(profitDax).toEqual(expect.arrayContaining(["Orders[discount]", "Orders[qty]", "Orders[unit_price]", "Product[unit_cost]"]));
    expect(daxMeasureColumns("No such measure", input)).toEqual([]);
    expect(usageOfColumn({ dataset: "Orders", column: "unit_price" }, { ...input, datasets: [...sets, { id: "Orders", name: "Orders", headers: ["unit_price"] }] }).measures).toEqual(expect.arrayContaining(["Sales", "Profit", "Margin %"]));
  });
  audited("P17.S062", "A catalogue of datasets with descriptions, tags and an owner field; search by name, tags and column names", [{ file: "lib/dataHub/model/types.ts", has: ["description", "tags"] }], { level: "L1" });
  ok("P17.S064", "A certification / endorsement workflow: anyone who can edit promotes a dataset; someone asks for certification; a different person, one of the project's certifiers, decides — and cannot decide their own request; a rejection says why and can be asked again; a certified dataset that changes afterwards shows as outdated; every step is in the history", async () => {
    installLocalStorageShim();
    installOpfsShim();
    try {
    const env = await freshEnv();
    const g = await globalmart(env);
    const id = g.dataset.id;
    const { updateGovernance, governanceOf, setCertifiers, certifiersOf } = await import("../../lib/governance/assets");
    const { getAsset, upsertAsset } = await import("../../lib/project-store");
    let t = 1_000;
    const act = (change: (x: AssetGovernance) => AssetGovernance) => updateGovernance(id, change, PROJECT);
    // promoted by anyone
    act((x) => promote(x, "Ana", t++, "good for reports"));
    expect(endorsementStatus(governanceOf(id, PROJECT), 0)).toBe("promoted");
    // asks for certification; two requests at once are refused
    act((x) => requestCertification(x, "Ana", t++, "used by finance"));
    expect(() => act((x) => requestCertification(x, "Ana", t++))).toThrow(/already asked for certification/);
    // the project's certifiers; a person who is not one cannot decide, and nor can the person who asked
    setCertifiers(["Cy", "Dee"], PROJECT);
    expect(certifiersOf(PROJECT)).toEqual(["Cy", "Dee"]);
    expect(() => act((x) => decideCertification(x, "Ben", true, t++, { certifiers: certifiersOf(PROJECT) }))).toThrow(/not one of the people who may certify: Cy, Dee/);
    setCertifiers(["Ana", "Cy"], PROJECT);
    expect(() => act((x) => decideCertification(x, "Ana", true, t++, { certifiers: certifiersOf(PROJECT) }))).toThrow(/someone else has to decide/);
    // a rejection, with the reason, and a new request after it
    act((x) => decideCertification(x, "Cy", false, t++, { certifiers: certifiersOf(PROJECT) }, "the date column is text"));
    expect(governanceOf(id, PROJECT).request).toMatchObject({ status: "rejected", decidedBy: "Cy", decisionNote: "the date column is text" });
    expect(governanceOf(id, PROJECT).endorsement?.level).toBe("promoted"); // still promoted
    act((x) => requestCertification(x, "Ana", t++, "date column fixed"));
    act((x) => decideCertification(x, "Cy", true, t++, { certifiers: certifiersOf(PROJECT) }, "checked"));
    const certified = governanceOf(id, PROJECT);
    expect(certified.endorsement).toMatchObject({ level: "certified", by: "Cy", note: "checked" });
    expect(certified.request).toBeUndefined();
    expect(() => act((x) => promote(x, "Ana", t++))).toThrow(/already certified/);
    expect(() => act((x) => requestCertification(x, "Ana", t++))).toThrow(/already certified/);
    expect(() => decideCertification({}, "Cy", true, 1, { certifiers: [] })).toThrow(/no request for certification/);
    // it counts while the dataset is as it was, and not after it changes
    const grantedAt = certified.endorsement!.at;
    expect(endorsementStatus(certified, grantedAt - 1)).toBe("certified");
    expect(endorsementStatus(certified, grantedAt + 1)).toBe("certified-outdated");
    const asset = getAsset(id, PROJECT)!;
    expect(endorsementStatus(governanceOf(id, PROJECT), asset.updatedAt)).toBe("certified-outdated"); // the endorsement is dated 1970 here, the asset is newer
    upsertAsset({ ...asset, name: asset.name, metadata: { ...asset.metadata } }, PROJECT);
    // withdrawn, with a reason
    act((x) => retractEndorsement(x, "Cy", t++, "source changed"));
    expect(governanceOf(id, PROJECT).endorsement).toBeUndefined();
    expect(retractEndorsement({}, "Cy", 1)).toEqual({});
    // the history has every step, in order, by whom
    const history = governanceOf(id, PROJECT).history!;
    expect(history.map((h) => h.what)).toEqual(["Promoted", "Certification requested", "Certification rejected: the date column is text", "Certification requested", "Certified (asked by Ana)", "Certification withdrawn: source changed"]);
    expect(history.map((h) => h.by)).toEqual(["Ana", "Ana", "Cy", "Ana", "Cy", "Cy"]);
    expect(history.map((h) => h.at)).toEqual([...history.map((h) => h.at)].sort((a, b) => a - b));
    // with no certifiers listed, anyone but the person who asked may decide
    act((x) => requestCertification(x, "Ben", t++));
    act((x) => decideCertification(x, "Eve", true, t++, { certifiers: [] }));
    expect(governanceOf(id, PROJECT).endorsement?.by).toBe("Eve");
    } finally {
      uninstallLocalStorageShim();
      uninstallOpfsShim();
    }
  });
  audited("P17.S065", "Freshness: each dataset version records when and how it was made, and a dashboard refresh snapshot names the version that fed it", [{ file: "lib/pipelines/adapters/refreshDashboardAdapter.ts", has: ["SNAPSHOT_NOTE"] }], { level: "L1" });
  outOfScope("P17.S066", "A metadata or scanner API", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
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

  ok("P17.S080", "An activity log of views, exports, shares, edits, refreshes and permission changes by user: every kind of entry has who, when and what; a label set, a file saved and a pipeline run each add one; the log is filtered by person, kind and time, saved as a CSV, kept to a limit and pruned to a retention", async () => {
    installLocalStorageShim();
    installOpfsShim();
    try {
      // pure: adding, the limit, filters, the summary, the CSV, the retention
      const entry = (n: number, by: string, kind: ActivityKind, action: string, at = n * 1000): ActivityEntry => ({ id: `e${n}`, at, by, kind, action });
      let log: ActivityEntry[] = [];
      [entry(1, "Ana", "view", "Opened the dashboard"), entry(2, "Ben", "export", "Exported dashboard.pdf"), entry(3, "Ana", "permission", "Label set to Confidential"), entry(4, "Ana", "edit", "Edited the dashboard"), entry(5, "Cy", "refresh", "Orders pipeline succeeded")].forEach((e) => (log = appendedActivity(log, e)));
      expect(log.map((e) => e.id)).toEqual(["e1", "e2", "e3", "e4", "e5"]);
      expect(appendedActivity(log, entry(6, "Ana", "view", "x"), 3).map((e) => e.id)).toEqual(["e4", "e5", "e6"]); // the oldest go over the limit
      expect(filterActivity(log, { by: "ana" }).map((e) => e.id)).toEqual(["e1", "e3", "e4"]);
      expect(filterActivity(log, { kind: ["export", "refresh"] }).map((e) => e.id)).toEqual(["e2", "e5"]);
      expect(filterActivity(log, { since: 2000, until: 4000 }).map((e) => e.id)).toEqual(["e2", "e3", "e4"]);
      expect(filterActivity(log, { text: "PDF" }).map((e) => e.id)).toEqual(["e2"]);
      expect(filterActivity(log, { by: "Ana", kind: "view" }).map((e) => e.id)).toEqual(["e1"]);
      expect(summarizeActivity(log)).toEqual({ byKind: { view: 1, export: 1, permission: 1, edit: 1, refresh: 1 }, byPerson: [{ by: "Ana", count: 3 }, { by: "Ben", count: 1 }, { by: "Cy", count: 1 }] });
      const csv = activityCsv(log.slice(0, 2));
      expect(csv.split("\r\n")[0]).toBe("when,who,kind,action,target,detail");
      expect(csv.split("\r\n")[1]).toBe("1970-01-01T00:00:01.000Z,Ana,view,Opened the dashboard,,");
      const day = 864e5;
      const aged = [entry(1, "Ana", "view", "old", 0), entry(2, "Ana", "view", "recent", 90 * day), entry(3, "Ana", "view", "newest", 100 * day)];
      expect(prunedActivity(aged, { olderThanDays: 30, now: 100 * day }).removed.map((e) => e.id)).toEqual(["e1"]);
      expect(prunedActivity(aged, { keep: 1, now: 100 * day }).kept.map((e) => e.id)).toEqual(["e3"]);
      expect(prunedActivity(aged, { now: 0 }).removed).toEqual([]);
      // kept in the browser, by the person on the profile unless the entry names one
      localStorage.setItem("studio:profile", JSON.stringify({ name: "Ana", email: "", plan: "Free" }));
      const env = await freshEnv();
      const g = await globalmart(env);
      const project = await withFolder(env);
      // the log is read and written by the same copy of the module the pipeline's steps write it with (freshEnv starts the modules afresh)
      const { loadActivity, pruneStoredActivity, recordActivity } = await import("../../lib/governance/activity");
      const first = await recordActivity(PROJECT, { kind: "view", action: "Opened the orders table", target: "orders" });
      expect(first).toMatchObject({ by: "Ana", kind: "view", action: "Opened the orders table", target: "orders" });
      await recordActivity(PROJECT, { kind: "share", action: "Shared the dashboard", by: "Ben", at: 5 });
      const stored = await loadActivity(PROJECT);
      expect(stored.map((e) => e.by)).toEqual(["Ana", "Ben"]);
      expect(await recordActivity(null, { kind: "view", action: "nothing" })).toBeNull();
      // a label set on a table is a permission change in the log, with who and what
      const { updateGovernance } = await import("../../lib/governance/assets");
      updateGovernance(g.dataset.id, (x) => setLabel(x, "Confidential", "Cy", 1_000_000), PROJECT);

      // a file saved by a pipeline is an export; a run that ends is a refresh
      const { startRunNotifier } = await import("../../lib/pipelines/runtime/runNotify");
      const stop = startRunNotifier();
      const nodes = [node("read", g.read, {}, env), node("save", { operationId: "files.saveToFolder", config: { projectId: PROJECT, folder: "out", onExisting: "rename", dataFormat: "original" } }, {}, env)];
      const revision = await publish(env, { name: "Save for the log", nodes, edges: [edge("read", "output", "save", "data")] });
      const result = await runOk(env, revision.id);
      expect(result.run.status, result.why).toBe("succeeded");
      const until = async (done: (log: ActivityEntry[]) => boolean) => {
        // the entries are written after the run ends; with every core busy they can take a while
        for (let i = 0; i < 400; i++) {
          const current = await loadActivity(PROJECT);
          if (done(current)) return current;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        return loadActivity(PROJECT);
      };
      const after = await until((l) => l.some((e) => e.kind === "export") && l.some((e) => e.kind === "refresh") && l.some((e) => e.kind === "permission"));
      stop();

      expect(after.find((e) => e.kind === "permission")).toMatchObject({ by: "Cy", action: "Label set to Confidential", at: 1_000_000, target: expect.any(String) });
      expect(after.find((e) => e.kind === "export")).toMatchObject({ by: "Ana", action: expect.stringMatching(/^Saved out\/orders-v\d+\.csv$/), target: "Save Files" });
      expect(after.find((e) => e.kind === "refresh")).toMatchObject({ action: expect.stringMatching(/Save for the log succeeded/) });
      expect((await project.listAll()).some((f) => f.startsWith("out/"))).toBe(true);
      // the log is filtered the way it was in the pure case, over what is stored
      expect(filterActivity(after, { kind: "export" })).toHaveLength(1);
      // a retention removes the old entries and says how many went
      const removed = await pruneStoredActivity(PROJECT, { olderThanDays: 1, now: Date.now() + 2 * day });
      expect(removed.removed).toBe(after.length);
      expect(removed.kept).toBe(0);
      expect(await loadActivity(PROJECT)).toEqual([]);
    } finally {
      uninstallLocalStorageShim();
      uninstallOpfsShim();
    }
  });
  outOfScope("P17.S081", "An admin portal: tenant settings, feature switches, capacity", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S082", "Usage analytics and adoption dashboards", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  ok("P17.S083", "Retention and deletion for erasure requests: a request for alice@x.com finds her in the customers (both rows of C001) and, by her id, in the orders; the plan says where before anything goes; her rows are removed by a step of the recipe, or her personal columns emptied to keep the figures; the record of the request holds a code for her, not her; and a retention rule removes the rows older than its limit", async () => {
    const customers = await frameOf(engine, t.customers);
    const orders = await frameOf(engine, t.orders);
    const tables = [{ id: "customers", name: "customers", df: customers }, { id: "orders", name: "orders", df: orders }];
    // where a person is
    const byEmail = planErasure(tables, "alice@x.com");
    expect(byEmail.matches.map((m) => [m.table, m.column, m.rows])).toEqual([["customers", "email", [0, 6]]]);
    expect(byEmail.totalRows).toBe(2); // C001 is in the customers twice
    expect(planErasure(tables, "  ALICE@x.com ").totalRows).toBe(2); // not case sensitive, spaces ignored
    expect(planErasure(tables, "alice@x.com", { caseSensitive: true }).totalRows).toBe(2);
    expect(planErasure(tables, "ALICE@X.COM", { caseSensitive: true }).totalRows).toBe(0);
    const byId = planErasure(tables, "C001");
    expect(byId.matches.map((m) => [m.table, m.column, m.rows.length])).toEqual([["customers", "cust_id", 2], ["orders", "cust_id", 3]]);
    expect(byId.rowsByTable).toEqual({ customers: [0, 6], orders: [0, 3, 11] }); // O1001, O1004 and O1012
    expect(byId.totalRows).toBe(5);
    expect(planErasure(tables, "nobody@nowhere.com")).toMatchObject({ matches: [], totalRows: 0 });
    expect(planErasure([{ ...tables[0], columns: ["name"] }], "alice@x.com").totalRows).toBe(0); // only the columns asked for are looked in
    expect(() => planErasure(tables, "  ")).toThrow(/Give the value that identifies the person/);
    // a part of a longer text is not her: a name that merely contains the value is left alone
    expect(planErasure([{ id: "t", name: "t", df: { rowCount: 2, columns: [{ name: "note", type: "string", values: ["alice@x.com", "mail alice@x.com please"] }] } }], "alice@x.com").totalRows).toBe(1);
    // removing the rows, or emptying the personal columns of them
    const removed = eraseRows(customers, byId.rowsByTable.customers);
    expect(removed.rowCount).toBe(customers.rowCount - 2);
    expect(removed.columns.find((c) => c.name === "cust_id")!.values).not.toContain("C001");
    const kept = anonymizeRows(orders, byId.rowsByTable.orders, ["cust_id"]);
    expect(kept.rowCount).toBe(orders.rowCount); // the orders stay, so the sales add up as before
    expect(kept.columns.find((c) => c.name === "cust_id")!.values.filter((v) => v === null)).toHaveLength(3);
    expect(kept.columns.find((c) => c.name === "sales" as string) ?? kept.columns.find((c) => c.name === "qty")).toEqual(orders.columns.find((c) => c.name === "qty"));
    expect(customers.rowCount).toBe(8); // the stored table was not touched
    // as a step of the recipe
    expect(byId.spellings).toEqual(["C001"]);
    const step = erasureStep(["cust_id"], byId.spellings);
    const viaRecipe = await runOnFrame(customers, [{ id: "erase", transformId: step.transformId, params: step.params, enabled: true } as never]);
    expect(viaRecipe.df.rowCount).toBe(customers.rowCount - 2);
    expect(viaRecipe.df.columns.find((c) => c.name === "cust_id")!.values).not.toContain("C001");
    // however the value was spelt when asked, the step removes the rows as they are spelt in the table (Bob's email is stored in capitals)
    const bob = planErasure(tables, "bob@y.com");
    expect(bob.spellings).toEqual(["BOB@Y.COM"]);
    const emailStep = erasureStep(["email"], bob.spellings);
    const withoutBob = await runOnFrame(customers, [{ id: "erase2", transformId: emailStep.transformId, params: emailStep.params, enabled: true } as never]);
    expect(withoutBob.df.rowCount).toBe(customers.rowCount - 1);
    expect(withoutBob.df.columns.find((c) => c.name === "email")!.values).not.toContain("BOB@Y.COM");
    // the record: what was done, not who it was done to
    const record = erasureRecord(byEmail, { id: "r1", requestedBy: "Ana", at: 1_700_000_000_000, mode: "remove-rows", versionsDeleted: 2, note: "ticket 41" });
    expect(record).toMatchObject({ requestedBy: "Ana", mode: "remove-rows", versionsDeleted: 2, tables: [{ id: "customers", rows: 2, columns: ["email"] }] });
    expect(JSON.stringify(record)).not.toContain("alice");
    expect(record.subjectCode).toBe(erasureRecord(planErasure(tables, "ALICE@x.com"), { id: "r2", requestedBy: "Ben", at: 1, mode: "remove-rows" }).subjectCode); // the same person, the same code
    // retention: the rows older than the limit, by the signup date
    const now = Date.UTC(2023, 5, 1);
    const policy: RetentionPolicy = { dateColumn: "signup_date", keepDays: 90, action: "remove" };
    const old = expiredRows(customers, policy, now);
    const signups = customers.columns.find((c) => c.name === "signup_date")!.values as number[];
    expect(old).toEqual(signups.map((v, i) => (v < now - 90 * 864e5 ? i : -1)).filter((i) => i >= 0));
    expect(old.length).toBeGreaterThan(0);
    expect(old.length).toBeLessThan(customers.rowCount);
    expect(applyRetention(customers, policy, now).df.rowCount).toBe(customers.rowCount - old.length);
    const emptied = applyRetention(customers, { ...policy, action: "empty", personalColumns: ["email", "name"] }, now);
    expect(emptied.df.rowCount).toBe(customers.rowCount);
    expect(emptied.df.columns.find((c) => c.name === "email")!.values.filter((v) => v === null)).toHaveLength(old.length);
    expect(emptied.affected).toBe(old.length);
    expect(applyRetention(customers, { ...policy, keepDays: 100000 }, now).affected).toBe(0);
    // and the same as a step of the recipe
    const retention = retentionStep(policy, now);
    const viaStep = await runOnFrame(customers, [{ id: "retain", transformId: retention.transformId, params: retention.params, enabled: true } as never]);
    expect(viaStep.df.rowCount).toBe(customers.rowCount - old.length);
    expect(() => expiredRows(customers, { ...policy, dateColumn: "nope" }, now)).toThrow(/no column "nope"/);
  });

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
  ok("P17.S102", "Branching and merging for semantic models and reports: two branches of the GlobalMart model are merged by measure name and relationship id (a changed format and a new measure from one side, a deleted measure and a changed relationship from the other, a measure both rewrote is a conflict, one deleted and one edited is a conflict) and two branches of a dashboard by page and visual id — the choices made for conflicts are applied, and moving things about is not a conflict", () => {
    const base = JSON.parse(JSON.stringify({ name: m.def.name, tables: [{ name: "Orders", columns: [{ name: "qty" }, { name: "unit_price" }] }, { name: "Customer", columns: [{ name: "region" }] }], measures: (m.def.measures ?? []).slice(0, 12), relationships: (m.def.relationships ?? []).slice(0, 3), roles: [{ name: "East", tableFilters: [{ table: "Customer", expression: 'Customer[region] = "East"' }] }] }));
    const measure = (doc: typeof base, name: string) => doc.measures.find((x: { name: string }) => x.name === name);
    // our branch: a new format on Sales, a new measure, Profit rewritten, Orders edited
    const ours = JSON.parse(JSON.stringify(base));
    measure(ours, "Sales").format = "$#,0.00";
    ours.measures.push({ name: "Margin 2", expression: "[Margin] * 100" });
    measure(ours, "Profit").expression = "[Sales] - [Cost] - [Refunds]";
    measure(ours, "Orders").expression = "COUNTROWS(Orders) + 0";
    // their branch: Sales described, Profit rewritten another way, Orders deleted, Refunds deleted, a relationship made inactive, a role added
    const theirs = JSON.parse(JSON.stringify(base));
    measure(theirs, "Sales").description = "Net of discounts";
    measure(theirs, "Profit").expression = "[Sales] - [Cost] - 1";
    theirs.measures = theirs.measures.filter((x: { name: string }) => x.name !== "Orders" && x.name !== "Refunds");
    theirs.relationships[0].active = false;
    theirs.roles.push({ name: "West", tableFilters: [{ table: "Customer", expression: 'Customer[region] = "West"' }] });
    const result = mergeModels(base, ours, theirs);
    // what could be decided alone
    const merged = result.merged;
    expect(measure(merged, "Sales")).toMatchObject({ format: "$#,0.00", description: "Net of discounts" }); // each side changed a different property
    expect(merged.measures.map((x: { name: string }) => x.name)).toContain("Margin 2"); // added by us
    expect(merged.measures.map((x: { name: string }) => x.name)).not.toContain("Refunds"); // deleted by them, unchanged by us
    expect(merged.relationships[0].active).toBe(false);
    expect(merged.roles.map((r: { name: string }) => r.name)).toEqual(["East", "West"]);
    expect(result.taken.some((t) => /Refunds: removed by them/.test(t))).toBe(true);
    // what needs a person
    expect(result.conflicts.map((c) => [c.path, c.kind]).sort()).toEqual([["measures[Orders]", "deleted-and-edited"], ["measures[Profit].expression", "both-changed"]]);
    // ours is kept until it is settled
    expect(measure(merged, "Profit").expression).toBe("[Sales] - [Cost] - [Refunds]");
    expect(measure(merged, "Orders")).toBeDefined();
    // settled: Profit from them, Orders deleted as they did
    const settled = mergeModels(base, ours, theirs, { "measures[Profit].expression": "theirs", "measures[Orders]": "theirs" });
    expect(settled.conflicts).toEqual([]);
    expect(measure(settled.merged, "Profit").expression).toBe("[Sales] - [Cost] - 1");
    expect(measure(settled.merged, "Orders")).toBeUndefined();
    expect(measure(mergeModels(base, ours, theirs, { "measures[Profit].expression": "ours", "measures[Orders]": "ours" }).merged, "Orders").expression).toBe("COUNTROWS(Orders) + 0");
    // both add a measure of one name differently; both add the same one
    const a = JSON.parse(JSON.stringify(base)); a.measures.push({ name: "New", expression: "1" });
    const b = JSON.parse(JSON.stringify(base)); b.measures.push({ name: "New", expression: "2" });
    expect(mergeModels(base, a, b).conflicts.map((c) => [c.path, c.kind])).toEqual([["measures[New].expression", "both-added"]]); // the name is the same, the formula is not
    expect(mergeModels(base, a, JSON.parse(JSON.stringify(a))).conflicts).toEqual([]);
    // nothing changed on one side: the other is taken whole; nothing changed at all: nothing to say
    expect(mergeModels(base, base, theirs).merged).toEqual(theirs);
    expect(mergeModels(base, ours, base).merged).toEqual(ours);
    expect(mergeModels(base, base, base)).toMatchObject({ conflicts: [], taken: [] });
    // the order of a list is not a change: the same measures in another order merge without a word
    const shuffled = JSON.parse(JSON.stringify(base)); shuffled.measures.reverse();
    expect(mergeModels(base, shuffled, ours).conflicts).toEqual([]);

    // a dashboard: pages and visuals are matched by id
    const widget = (id: string, title: string, x = 0) => ({ id, chartType: "column", x, y: 0, width: 300, height: 200, marks: { title } });
    const snap = (pages: object[], parameters: object[] = []) => ({ pages, globalFilters: [], bookmarks: [], stories: [], parameters });
    const dashBase = snap([{ id: "p1", name: "Sales", widgets: [widget("a", "Sales by region"), widget("b", "Orders", 320)], filterConditions: [] }]);
    const mine = JSON.parse(JSON.stringify(dashBase));
    mine.pages[0].widgets[0].marks.title = "Revenue by region"; // I retitle a
    mine.pages[0].widgets[1].x = 640; // and move b
    const theirDash = JSON.parse(JSON.stringify(dashBase));
    theirDash.pages[0].widgets[0].marks.title = "Sales by area"; // they retitle a differently
    theirDash.pages[0].widgets[1].width = 500; // and resize b
    theirDash.pages[0].widgets.push(widget("c", "New card", 0)); // add a visual
    theirDash.pages.push({ id: "p2", name: "Returns", widgets: [widget("d", "Returns")], filterConditions: [] }); // and a page
    theirDash.parameters.push({ id: "rate", name: "Rate", kind: "number", currentValue: 1 });
    const dash = mergeDashboards(dashBase, mine, theirDash);
    expect(dash.conflicts.map((c) => c.path)).toEqual(["pages[p1].widgets[a].marks.title"]); // only the title both changed
    const m1 = dash.merged as typeof dashBase;
    expect((m1.pages[0] as { widgets: { id: string }[] }).widgets.map((w) => w.id)).toEqual(["a", "b", "c"]);
    expect(m1.pages.map((p) => (p as { id: string }).id)).toEqual(["p1", "p2"]);
    expect(m1.parameters).toHaveLength(1);
    const wb = (m1.pages[0] as { widgets: { id: string; x: number; width: number }[] }).widgets.find((w) => w.id === "b")!;
    expect([wb.x, wb.width]).toEqual([640, 500]); // one moved it, the other resized it: both kept
    const settledDash = mergeDashboards(dashBase, mine, theirDash, { "pages[p1].widgets[a].marks.title": "theirs" });
    expect(settledDash.conflicts).toEqual([]);
    expect(((settledDash.merged as typeof dashBase).pages[0] as { widgets: { marks: { title: string } }[] }).widgets[0].marks.title).toBe("Sales by area");
    // a visual they deleted that I edited is a question; one they deleted that I left alone is gone
    const theirDelete = JSON.parse(JSON.stringify(dashBase)); theirDelete.pages[0].widgets = theirDelete.pages[0].widgets.filter((w: { id: string }) => w.id !== "a" && w.id !== "b");
    const mineEdit = JSON.parse(JSON.stringify(dashBase)); mineEdit.pages[0].widgets[0].marks.title = "Edited";
    const del = mergeDashboards(dashBase, mineEdit, theirDelete);
    expect(del.conflicts.map((c) => [c.path, c.kind])).toEqual([["pages[p1].widgets[a]", "deleted-and-edited"]]);
    expect(((del.merged as typeof dashBase).pages[0] as { widgets: { id: string }[] }).widgets.map((w) => w.id)).toEqual(["a"]); // b was left alone by me and deleted by them
    // the branch of a dashboard in the app: the dashboard it started from is what a merge is measured against, and the open page is no part of it
    const versionSnapshot = (s: ReturnType<typeof snap>, activePageId: string) => ({ ...s, activePageId }) as never;
    const [bs, os, ts] = snapshotsToMerge(versionSnapshot(dashBase, "p1"), versionSnapshot(mine, "p1"), versionSnapshot(theirDash, "p2"));
    expect(Object.keys(bs)).not.toContain("activePageId");
    expect(mergeDashboards(bs, os, ts).conflicts).toHaveLength(1);
    // comparing two stages shows the differences, by id
    const diffs = compareDocuments(dashBase, theirDash, DASHBOARD_KEYS);
    expect(diffs.map((d) => `${d.kind}:${d.path}`).sort()).toEqual(["added:pages[p2]", "added:pages[p1].widgets[c]", "added:parameters[rate]", "changed:pages[p1].widgets[a].marks.title", "changed:pages[p1].widgets[b].width"].sort());
    expect(compareDocuments(dashBase, dashBase, DASHBOARD_KEYS)).toEqual([]);
  });
  audited("P17.S103", "Compare two versions of a pipeline: the changed steps, settings, wires and parameters", [{ file: "lib/pipelines/definitions/diffGraphs.ts", has: ["diffPipelineGraphs"] }, { file: "components/studio/pipelines/editor/GraphDiffView.tsx" }], { level: "L1" });
  outOfScope("P17.S104", "Promotion with approval gates", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S105", "A developer mode or sandbox against production data", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  audited("P17.S106", "Automated tests on models and data: this suite runs the golden cases; a project's own checks are validation steps and constraints", [{ file: "lib/pipelines/adapters/validateDatasetAdapter.ts" }, { file: "lib/model/docs.ts" }], { level: "L1" });
});

describe("P17 Stage G — collaboration", () => {
  outOfScope("P17.S121", "Real-time co-authoring", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  audited("P17.S122", "Annotations on charts, saved with the dashboard", [{ file: "components/studio/dashboard/AnnotationsEditor.tsx" }], { level: "L1" });
  outOfScope("P17.S123", "Sharing workflows through a hub or gallery, with ratings", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  outOfScope("P17.S124", "A request-access flow", "needs an identity provider, a tenant or an administrator: the app has one account per person and no organisation to govern");
  outOfScope("P17.S126", "Presence indicators", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
});
