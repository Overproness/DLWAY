// @vitest-environment jsdom
import "fake-indexeddb/auto";
// P13 — pieces of the dashboard mounted for real in a DOM (jsdom), the way a person meets them: the list of the viewer’s own bookmarks, which lives in a popover, and the question box. Kept apart from p13-dashboards.test.ts, which runs in plain Node.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ok } from "./harness/parity";
import { dimension, slicer } from "./harness/dashboardScene";
import { BookmarksPanel } from "../../components/studio/dashboard/BookmarksPanel";
import { bookmarkOfPage } from "../../components/studio/dashboard/interactions";
import { captureViewerState, loadViewerState, saveViewerState } from "../../components/studio/dashboard/viewerState";
import { QaBox, type QaHost } from "../../components/studio/dashboard/qa/QaBox";
import { askRecords, type QaOutcome } from "../../components/studio/dashboard/qa/session";
import { schemaFromRecords } from "../../components/studio/dashboard/qa/schema";
import { suggestQuestions } from "../../components/studio/dashboard/qa/suggest";
import { CanvasWidget } from "../../components/studio/dashboard/CanvasWidget";
import { OBJECT_WIDGET_TYPES } from "../../components/studio/dashboard/shelfConfig";
import { CHART_REGISTRY } from "../../components/studio/chart-registry";
import { DEFAULT_MARKS, createShelfState, type DashboardWidget } from "../../components/studio/dashboard/types";
import { CommentsPanel } from "../../components/studio/collab/CommentsPanel";
import { addThread, commentsAsCsv, commentsAsText, emptyComments, inbox, loadComments, markSeen, saveComments, setResolved, type CommentStore } from "../../lib/collab/comments";
import { ensureProject, getAsset, setActiveProjectId, upsertAsset } from "../../lib/project-store";
import { GovernancePopover } from "../../components/studio/governance/GovernancePopover";
import { NotificationCenter } from "../../components/studio/governance/NotificationCenter";
import { added as addedNotification, forMe, governanceNotifications, loadNotifications, markedRead, mentionNotifications, notify, unreadFor } from "../../lib/governance/notifications";
import { AssetWarningsBanner, warningsForAssets } from "../../components/studio/governance/AssetWarningsBanner";
import { addWarning, clearWarning, decideCertification, effectiveLabelOf, governanceOf, requestCertification, setCertifiers, setLabel, updateGovernance } from "../../lib/governance/assets";
import { printTable } from "../../lib/export/printTable";
import { readPdf } from "./harness/pdf";
import { saveProfile } from "../../lib/account-store";
import { WritebackTable, type WritebackHost } from "../../components/studio/dashboard/WritebackTable";
import { ScorecardTable, type ScorecardHost } from "../../components/studio/dashboard/ScorecardTable";
import { scorecard, type Goal } from "../../components/studio/dashboard/goals";

describe("P13 — pieces mounted in a DOM", () => {
  ok("P13.S068", "Personal bookmarks and custom views: a bookmark marked as the viewer's own is kept with their state in the browser, not in the dashboard, comes back with it, and is listed with a mark that says so", async () => {
    const page = { id: "p1", widgets: [slicer("s", dimension("region"), ["East"])], filterConditions: [], crossFilter: null };
    const mine = bookmarkOfPage("b1", "My East view", page, null, { personal: true, group: "Mine" });
    const shared = bookmarkOfPage("b2", "Everyone's view", page, null);
    expect(mine).toMatchObject({ personal: true, group: "Mine", sliceSelections: { s: ["East"] } });
    expect(shared.personal).toBeUndefined();
    const state = captureViewerState([], [], [], { chartTypes: {}, bookmarks: [mine] });
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    saveViewerState("proj", state, storage);
    expect(loadViewerState("proj", storage)!.bookmarks).toEqual([mine]);
    expect(JSON.stringify(shared)).not.toContain("personal");
    // the list shows both, the personal one with its mark
    // opened for real: the list shows both, the personal one with its mark, and a bookmark can be taken as one
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => { root.render(createElement(BookmarksPanel, { bookmarks: [shared, mine], onApply: () => {}, onCapture: () => {}, onDelete: () => {} })); });
    await act(async () => { host.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    const text = document.body.textContent ?? "";
    expect(text).toContain("My East view");
    expect(text).toContain("Everyone’s view".replace("’", "'"));
    expect(document.body.querySelectorAll('[aria-label="Yours only"]')).toHaveLength(1); // only the personal one carries the mark
    expect(text).toContain("Mine only");
    await act(async () => { root.unmount(); });
    host.remove();
  });

  ok("P13.S066", "A Q&A box on the dashboard: a box placed on the page asks the data in words — questions to try as chips, the answer with each number linked to the query that made it, how the words were read, the SQL, the words it did not know with the field they are close to, a visual added to the page — and it says so where AI is switched off", async () => {
    const records = [
      { region: "East", category: "Tech", sales: 100 }, { region: "East", category: "Home", sales: 200 }, { region: "West", category: "Tech", sales: 50 },
    ];
    const schema = schemaFromRecords(records, [{ id: "region", name: "region", type: "dimension" }, { id: "category", name: "category", type: "dimension" }, { id: "sales", name: "sales", type: "measure" }], { tableName: "orders" });
    const added: QaOutcome[] = [];
    const host: QaHost = { ask: (q) => askRecords(q, schema, records, { now: new Date(Date.UTC(2024, 6, 15)) }), suggestions: suggestQuestions(schema), onAddVisual: (o) => added.push(o) };
    expect(CHART_REGISTRY.some((c) => c.key === "qa")).toBe(true);
    expect(OBJECT_WIDGET_TYPES.has("qa")).toBe(true);
    // on the page: the canvas draws the box for a widget of that type
    const qaWidget = { id: "q", chartType: "qa", shelves: createShelfState(), marks: { ...DEFAULT_MARKS }, datasetId: "d1", x: 0, y: 0, width: 400, height: 300 } as DashboardWidget;
    const markup = renderToStaticMarkup(createElement(CanvasWidget, { widget: qaWidget, selected: false, onSelect: () => {}, onRemove: () => {}, onResizeStop: () => {}, onDragStop: () => {}, chartData: [], measureKeys: [], hasConfig: true, qaHost: () => host }));
    expect(markup).toContain('aria-label="Ask a question"');
    expect(markup).toContain("sales by region");
    // asked for real
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const root = createRoot(mount);
    await act(async () => { root.render(createElement(QaBox, { host })); });
    const type = async (value: string) => {
      const input = mount.querySelector('input[aria-label="Ask a question"]') as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => { mount.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    };
    expect(Array.from(mount.querySelectorAll('[aria-label="Questions to try"] button')).map((b) => b.textContent)).toEqual(host.suggestions);
    await type("total sales by region");
    expect(mount.querySelector('[data-qa="answer"]')!.textContent).toBe("Sales by region: East 300; West 50.");
    const cites = mount.querySelectorAll("[data-cite]");
    expect(Array.from(cites).map((c) => c.textContent)).toEqual(["300", "50"]);
    await act(async () => { (cites[0] as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(mount.querySelector('[data-qa="citation"]')!.textContent).toContain("300 is sales for East");
    expect(mount.querySelector('[data-qa="citation"] pre')!.textContent).toBe("SELECT region, SUM(sales) AS sales\nFROM orders\nGROUP BY region");
    expect(mount.querySelector('[data-qa="sql"]')!.textContent).toBe("SELECT region, SUM(sales) AS sales\nFROM orders\nGROUP BY region");
    expect(mount.textContent).toContain("How I read it");
    expect(mount.textContent).toContain("by region");
    // a word it does not know is named with the field it is close to
    await type("sales by regoin");
    expect(mount.textContent).toContain("I did not know: regoin.");
    expect(mount.textContent).toContain("Did you mean region?");
    // a question it cannot read says why
    await type("hello there");
    expect(mount.querySelector('[role="status"]')!.textContent).toContain("could not tell what to calculate");
    // the answer becomes a visual of the page
    await type("sales by category");
    const add = Array.from(mount.querySelectorAll("button")).find((b) => b.textContent?.includes("Add to page"))!;
    await act(async () => { add.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(added).toHaveLength(1);
    expect(added[0].query!.groupBy).toEqual(["category"]);
    await act(async () => { root.unmount(); });
    // switched off: the box says so and asks nothing
    const off = renderToStaticMarkup(createElement(QaBox, { host: { ...host, disabledReason: "The question box and the other assistants that work from rules are turned off for this workspace. They can be turned on in Settings." } }));
    expect(off).toContain("turned off for this workspace");
    expect(off).not.toContain("Ask a question");
    mount.remove();
  });

  ok("P16.S061b", "The scorecard on the dashboard page: each goal is a row with its value against the target, a progress bar, a status chip (the words as well as the colour) and its last check-in, the parts sit under their goal, a check-in is made in the row and handed to the goals with the value, note and status typed, a refusal is shown, and a goal is added from the foot with its target, direction and the column it comes from", async () => {
    expect(CHART_REGISTRY.some((c) => c.key === "scorecard")).toBe(true);
    expect(OBJECT_WIDGET_TYPES.has("scorecard")).toBe(true);
    const day = (m: number, d: number) => Date.UTC(2024, m - 1, d);
    const goals: Goal[] = [
      { id: "g1", name: "Customer health", target: 100, checkIns: [] },
      { id: "g2", name: "NPS", target: 60, start: 0, parentId: "g1", owner: "Ben", unit: "pts", checkIns: [{ id: "c1", at: day(6, 1), by: "Ben", value: 30, note: "Survey wave 2" }] },
      { id: "g3", name: "Revenue", target: 1000, start: 0, startsAt: day(1, 1), dueAt: day(12, 31), checkIns: [{ id: "c2", at: day(6, 1), by: "Ana", value: 200 }, { id: "c3", at: day(6, 20), by: "Ana", value: 560 }] },
    ];
    const calls: { checkIn: unknown[]; goals: unknown[] } = { checkIn: [], goals: [] };
    const host: ScorecardHost = {
      rows: scorecard(goals, { now: day(7, 1) }),
      fields: ["sales", "orders"],
      datasetId: "d1",
      checkIn: async (goalId, input) => { calls.checkIn.push([goalId, input]); return input.value === "bad" ? { ok: false, message: "“bad” is not a number." } : { ok: true, message: "Checked in." }; },
      addGoal: async (draft) => { calls.goals.push(draft); return { ok: true, message: `Added “${draft.name}”.` }; },
    };
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const root = createRoot(mount);
    await act(async () => { root.render(createElement(ScorecardTable, { host })); });
    const rowOf = (name: string) => mount.querySelector(`tr[data-goal="${name}"]`)! as HTMLElement;
    expect(Array.from(mount.querySelectorAll("tr[data-goal]")).map((r) => r.getAttribute("data-goal"))).toEqual(["Customer health", "NPS", "Revenue"]);
    expect(rowOf("NPS").textContent).toContain("30 pts / 60 pts");
    expect(rowOf("NPS").textContent).toContain("Ben · 2024-06-01 · Survey wave 2");
    expect(rowOf("NPS").querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("50");
    expect(rowOf("NPS").querySelector("[data-status]")!.textContent).toBe("At risk"); // the status is a word, not only a colour
    expect(rowOf("Revenue").querySelector("[data-status]")!.textContent).toBe("On track");
    expect((rowOf("NPS").querySelector("td") as HTMLElement).style.paddingLeft).toBe("20px"); // under its goal
    expect(rowOf("Customer health").querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("50"); // the goal takes its parts' progress
    expect(rowOf("Revenue").querySelector('[aria-label="Went up"]')).not.toBeNull(); // 200 → 560
    const type = async (el: Element, value: string) => {
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); });
    };
    const click = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); };
    const button = (text: string) => Array.from(mount.querySelectorAll("button")).find((b) => b.textContent?.includes(text))! as HTMLButtonElement;
    // a check-in in the row
    await click(mount.querySelector('button[aria-label="Check in on NPS"]')!);
    await type(mount.querySelector('input[aria-label="Value"]')!, "bad");
    await click(button("Save check-in"));
    expect(mount.querySelector('[role="status"]')!.textContent).toBe("“bad” is not a number.");
    await type(mount.querySelector('input[aria-label="Value"]')!, "45");
    await type(mount.querySelector('input[aria-label="Note"]')!, "Wave 3");
    await type(mount.querySelector('select[aria-label="Status"]')!, "atRisk");
    await click(button("Save check-in"));
    expect(calls.checkIn[1]).toEqual(["g2", { value: "45", note: "Wave 3", status: "atRisk" }]);
    expect(mount.querySelector('input[aria-label="Value"]')).toBeNull(); // the form closes when it is saved
    // a goal added from the foot, coming from a column of the data
    await click(button("Add goal"));
    await type(mount.querySelector('input[aria-label="Goal name"]')!, "Sales");
    await type(mount.querySelector('input[aria-label="Target"]')!, "5000");
    await type(mount.querySelector('select[aria-label="Value from"]')!, "sales");
    await click(mount.querySelector('input[type="checkbox"]')!);
    await click(Array.from(mount.querySelectorAll("button")).filter((b) => b.textContent === "Add goal").pop()!);
    expect(calls.goals).toEqual([{ name: "Sales", target: 5000, owner: undefined, start: undefined, dueAt: undefined, direction: "lower", measure: { datasetId: "d1", field: "sales", agg: "sum" } }]);
    await act(async () => { root.unmount(); });
    mount.remove();
  });

  ok("P16.S010b", "The write-back table on the dashboard page: the editable columns are boxes and the others plain text, what is typed is held until Save, Save hands the typed values (with the row they belong to) to the dataset write, Discard puts the table back, a viewer who may not save sees why and cannot type, and a column the object isn't set up for shows how to set it up", async () => {
    expect(CHART_REGISTRY.some((c) => c.key === "writeback")).toBe(true);
    expect(OBJECT_WIDGET_TYPES.has("writeback")).toBe(true);
    const saved: { edits: unknown; newRows: unknown }[] = [];
    const host: WritebackHost = {
      columns: [{ name: "region", key: true, editable: false }, { name: "target", key: false, editable: true }],
      rows: [{ region: "West", target: 100 }, { region: "East", target: 200 }],
      allowNewRows: true,
      save: async (edits, newRows) => { saved.push({ edits, newRows }); return { ok: true, message: "Saved as v2: 1 cell changed." }; },
    };
    // on the page: the canvas draws the table for a widget of that type
    const widget = { id: "w", chartType: "writeback", shelves: createShelfState(), marks: { ...DEFAULT_MARKS, writebackKeys: ["region"], writebackColumns: ["target"] }, datasetId: "d1", x: 0, y: 0, width: 400, height: 300 } as DashboardWidget;
    const markup = renderToStaticMarkup(createElement(CanvasWidget, { widget, selected: false, onSelect: () => {}, onRemove: () => {}, onResizeStop: () => {}, onDragStop: () => {}, chartData: [], measureKeys: [], hasConfig: true, writebackHost: () => host }));
    expect(markup).toContain('data-object="writeback"');
    expect(markup).toContain('aria-label="target of West"');
    expect(markup).not.toContain('aria-label="region of West"'); // the key is plain text
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const root = createRoot(mount);
    await act(async () => { root.render(createElement(WritebackTable, { host, keyColumns: ["region"] })); });
    const type = async (label: string, value: string) => {
      const input = mount.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const button = (text: string) => Array.from(mount.querySelectorAll("button")).find((b) => b.textContent?.includes(text))! as HTMLButtonElement;
    const click = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); };
    expect(button("Save").disabled).toBe(true); // nothing typed yet
    await type("target of West", "150");
    expect(button("Save (1)").disabled).toBe(false);
    await click(button("Discard"));
    expect((mount.querySelector('input[aria-label="target of West"]') as HTMLInputElement).value).toBe("100");
    await type("target of East", "250");
    await click(button("Save"));
    expect(saved).toEqual([{ edits: [{ key: { region: "East" }, column: "target", value: "250" }], newRows: [] }]);
    expect(mount.querySelector('[role="status"]')!.textContent).toBe("Saved as v2: 1 cell changed.");
    expect(button("Save").disabled).toBe(true); // what was saved is no longer pending
    // a row is added in boxes of its own
    await click(button("Add row"));
    await type("region of new row 1", "North");
    await type("target of new row 1", "50");
    await click(button("Save"));
    expect(saved[1]).toEqual({ edits: [], newRows: [{ region: "North", target: "50" }] });
    await act(async () => { root.unmount(); });
    // a viewer who may not save sees why and cannot type
    const blocked = document.createElement("div");
    document.body.appendChild(blocked);
    const rootB = createRoot(blocked);
    await act(async () => { rootB.render(createElement(WritebackTable, { host: { ...host, disabledReason: "You are not on the list of people who can save changes here." }, keyColumns: ["region"] })); });
    expect((blocked.querySelector('input[aria-label="target of West"]') as HTMLInputElement).disabled).toBe(true);
    expect(blocked.querySelector('[role="status"]')!.textContent).toContain("not on the list");
    await act(async () => { rootB.unmount(); });
    // not set up yet
    expect(renderToStaticMarkup(createElement(WritebackTable, { host: { ...host, columns: [] }, keyColumns: [] }))).toContain("Choose the table");
    mount.remove();
    blocked.remove();
  });
});

describe("P17 — comments mounted in a DOM", () => {
  const typeInto = async (el: HTMLTextAreaElement | HTMLInputElement, value: string) => {
    await act(async () => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const click = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); };

  ok("P17.S120", "Comments and @mentions on a dashboard, with threads: Ana comments on a visual and on the page, mentioning Ben; the comment is kept with the project, shows on the visual, is in Ben's inbox until he reads it, can be replied to and resolved, and a mistyped @name is said", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
    ensureProject("comments-proj", "Comments");
    setActiveProjectId("comments-proj");
    saveProfile({ name: "Ana", email: "", plan: "Free" });
    saveComments({ ...emptyComments(), people: ["Ben"] }, "comments-proj");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => { root.render(createElement(CommentsPanel, { pageId: "p1", pageName: "Sales", widget: { id: "w1", label: "Sales by region" } })); });
    await click(host.querySelector("button")!);
    // a comment on the visual that mentions Ben; the first box is the visual's
    const boxes = () => Array.from(document.body.querySelectorAll('textarea[aria-label="New comment"]')) as HTMLTextAreaElement[];
    expect(boxes()).toHaveLength(2);
    await typeInto(boxes()[0], "East looks low, @Ben can you check? And @Zed too");
    expect(document.body.textContent).toContain("Nobody in the project is called @Zed");
    await click(Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent === "Comment")!);
    let stored = loadComments("comments-proj");
    expect(stored.threads).toHaveLength(1);
    expect(stored.threads[0]).toMatchObject({ style: "thread", target: { kind: "visual", page: "p1", widget: "w1" }, messages: [{ author: "Ana", mentions: ["Ben"] }] });
    expect(document.body.textContent).toContain("East looks low");
    // a reply, then resolve
    await typeInto(document.body.querySelector('input[aria-label="Reply"]') as HTMLInputElement, "On it");
    await click(Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent === "Reply")!);
    expect(loadComments("comments-proj").threads[0].messages.map((m) => m.text)).toEqual(["East looks low, @Ben can you check? And @Zed too", "On it"]);
    await click(Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent === "Resolve")!);
    stored = loadComments("comments-proj");
    expect(stored.threads[0]).toMatchObject({ resolvedBy: "Ana" });
    expect(document.body.textContent).toContain("Resolved by Ana");
    // Ben's inbox: the comment mentions him until he has read it
    expect(inbox(stored, "Ben")).toHaveLength(1);
    expect(inbox(stored, "Ana")).toHaveLength(0); // not her own
    expect(inbox(markSeen(stored, "Ben", Date.now() + 1000), "Ben")).toHaveLength(0);
    // the project keeps them: a fresh read of the project gives the same document
    expect(JSON.parse(JSON.stringify(stored))).toEqual(stored);
    await act(async () => { root.unmount(); });
    host.remove();
    setActiveProjectId(null);
  });

  ok("P16.S085", "Comments with @mentions on reports: the comments of a report go out with it as text and as a CSV table (where, kind, author, when, status, text, who is mentioned), resolved ones marked, and a note is marked as a note", () => {
    let n = 0;
    const newId = () => `c${++n}`;
    let store: CommentStore = { ...emptyComments(), people: ["Ben"] };
    store = addThread(store, { target: { kind: "page", page: "Sales" }, author: "Ana", text: "Q2 \"final\" numbers, @Ben\nplease review" }, Date.UTC(2024, 5, 1), newId);
    store = addThread(store, { target: { kind: "visual", page: "Sales", widget: "w1" }, author: "Ben", text: "Looks right" }, Date.UTC(2024, 5, 2), newId);
    store = setResolved(store, store.threads[1].id, "Ana", Date.UTC(2024, 5, 3));
    store = addThread(store, { target: { kind: "cell", dataset: "orders", column: "sales", row: "O1005" }, author: "Ana", text: "Laptop order", style: "note" }, Date.UTC(2024, 5, 4), newId);
    const csv = commentsAsCsv(store, (t) => (t.kind === "page" ? `page ${t.page}` : t.kind === "visual" ? `visual ${t.widget}` : t.kind === "cell" ? `${t.dataset}.${t.column}[${t.row}]` : t.kind));
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("where,kind,author,when,status,text,mentions");
    expect(lines).toHaveLength(4); // the header and three comments: the line break inside a text is inside quotes, not a new row
    expect(csv).toContain('page Sales,thread,Ana,2024-06-01T00:00:00.000Z,open,"Q2 ""final"" numbers, @Ben\nplease review",Ben');
    expect(csv).toContain("visual w1,thread,Ben,2024-06-02T00:00:00.000Z,resolved,Looks right,");
    expect(csv).toContain("orders.sales[O1005],note,Ana,2024-06-04T00:00:00.000Z,note,Laptop order,");
    const text = commentsAsText(store);
    expect(text.split("\n")).toHaveLength(3);
    expect(text).toContain("page Sales | Ana |");
    expect(text).toContain("| resolved | Looks right");
  });
});

describe("P17 — governance mounted in a DOM", () => {
  const press = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); };
  const buttonNamed = (text: string) => Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent === text || b.getAttribute("aria-label") === text);
  const choose = async (el: HTMLSelectElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  const setup = () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
    ensureProject("gov-proj", "Governance");
    setActiveProjectId("gov-proj");
    upsertAsset({ id: "orders", type: "dataSource", name: "orders", module: "dataHub", status: "ready", metadata: {} }, "gov-proj");
    upsertAsset({ id: "customers", type: "dataSource", name: "customers", module: "dataHub", status: "ready", metadata: {} }, "gov-proj");
    const host = document.createElement("div");
    document.body.appendChild(host);
    return { host, root: createRoot(host) };
  };

  ok("P14.S066", "Sensitivity labels (P17): a label is set on a table from its governance menu, shows as a chip next to it, is the label the table is printed under on every page, and a table made from it carries it", async () => {
    const { host, root } = setup();
    saveProfile({ name: "Ana", email: "", plan: "Free" });
    await act(async () => { root.render(createElement(GovernancePopover, { assetId: "orders", name: "orders" })); });
    expect(host.textContent).not.toContain("Confidential");
    await press(host.querySelector("button")!);
    await choose(document.body.querySelector('select[aria-label="Sensitivity label"]') as HTMLSelectElement, "Confidential");
    expect(governanceOf("orders", "gov-proj")).toMatchObject({ label: "Confidential" });
    expect(host.textContent).toContain("Confidential".slice(0, 1)); // the chip on the button
    expect(document.body.querySelector('[data-testid="governance-chips"]')).not.toBeNull();
    // printed under that label on every page
    const rows = Array.from({ length: 80 }, (_, i) => [`O${i}`, i]);
    const label = effectiveLabelOf("gov-proj", "orders");
    const pdf = await readPdf(printTable([{ name: "order_id" }, { name: "n", type: "float64" }], rows, { label, title: "orders" }).bytes);
    expect(pdf.pages).toBeGreaterThan(1);
    expect(pdf.text.every((p) => p.includes("Confidential"))).toBe(true);
    // a table made from it (its input) carries the label; one made from nothing labelled does not
    upsertAsset({ id: "orders-clean", type: "datasetVersion", name: "orders clean", module: "dataHub", status: "ready", metadata: {}, inputs: ["orders"] } as never, "gov-proj");
    expect(effectiveLabelOf("gov-proj", "orders-clean")).toBe("Confidential");
    expect(effectiveLabelOf("gov-proj", "customers")).toBeUndefined();
    // a label that is not on the scale is refused
    expect(() => updateGovernance("orders", (g) => setLabel(g, "Secret", "Ana", 1), "gov-proj")).toThrow(/not a sensitivity label/);
    // taken off again
    await choose(document.body.querySelector('select[aria-label="Sensitivity label"]') as HTMLSelectElement, "");
    expect(governanceOf("orders", "gov-proj").label).toBeUndefined();
    await act(async () => { root.unmount(); });
    host.remove();
    setActiveProjectId(null);
  });

  ok("P16.S056", "Content endorsement: Ana promotes a table and asks for it to be certified; Cy, a certifier, certifies it; the chip says Certified; when the table changes afterwards it says Certified (outdated); the owner can withdraw it", async () => {
    const { host, root } = setup();
    setCertifiers(["Cy"], "gov-proj");
    saveProfile({ name: "Ana", email: "", plan: "Free" });
    await act(async () => { root.render(createElement(GovernancePopover, { assetId: "customers", name: "customers" })); });
    await press(host.querySelector("button")!);
    await press(buttonNamed("Promote")!);
    expect(governanceOf("customers", "gov-proj").endorsement).toMatchObject({ level: "promoted", by: "Ana" });
    expect(document.body.textContent).toContain("Endorsement: promoted");
    await press(buttonNamed("Ask for certification")!);
    expect(governanceOf("customers", "gov-proj").request).toMatchObject({ status: "pending", by: "Ana" });
    expect(buttonNamed("Certify")).toBeUndefined(); // she cannot certify her own request
    // Cy opens the same menu
    saveProfile({ name: "Cy", email: "", plan: "Free" });
    await act(async () => { root.render(createElement(GovernancePopover, { assetId: "orders", name: "elsewhere" })); });
    await act(async () => { root.render(createElement(GovernancePopover, { assetId: "customers", name: "customers" })); });
    expect(buttonNamed("Certify")).toBeDefined();
    await press(buttonNamed("Certify")!);
    expect(governanceOf("customers", "gov-proj").endorsement).toMatchObject({ level: "certified", by: "Cy" });
    expect(document.body.textContent).toContain("Endorsement: certified");
    expect(host.textContent).toContain("Certified");
    // changed after it was certified
    const asset = getAsset("customers", "gov-proj")!;
    await new Promise((resolve) => setTimeout(resolve, 5));
    upsertAsset({ ...asset, metadata: { ...asset.metadata, rows: 11 } }, "gov-proj");
    await act(async () => { root.render(createElement(GovernancePopover, { assetId: "customers", name: "customers" })); });
    expect(host.textContent).toContain("Certified (outdated)");
    expect(document.body.textContent).toContain("Ask for certification again");
    await press(buttonNamed("Withdraw")!);
    expect(governanceOf("customers", "gov-proj").endorsement).toBeUndefined();
    await act(async () => { root.unmount(); });
    host.remove();
    setActiveProjectId(null);
  });

  ok("P17.S063", "Data-quality warnings on assets (stale, deprecated, sensitive) that show on the dashboards using them: the owner's \"deprecated\" note, the stale mark lineage puts on what was made from a changed source, and a sensitive label are listed above a dashboard that reads the table, naming it; a dashboard that does not read it shows none; a warning can be cleared", async () => {
    const { host, root } = setup();
    upsertAsset({ id: "orders", type: "dataSource", name: "orders", module: "dataHub", status: "ready", metadata: {} }, "gov-proj");
    let n = 0;
    updateGovernance("orders", (g) => addWarning(g, { kind: "deprecated", note: "use orders_v2 instead", by: "Ana", at: 1, id: `w${++n}` }), "gov-proj");
    upsertAsset({ id: "customers", type: "dataSource", name: "customers", module: "dataHub", status: "stale", metadata: {} }, "gov-proj");
    updateGovernance("customers", (g) => setLabel(g, "Highly confidential", "Ana", 2), "gov-proj");
    expect(() => updateGovernance("orders", (g) => addWarning(g, { kind: "custom", note: "  ", by: "Ana", at: 3, id: "x" }), "gov-proj")).toThrow(/few words saying why/);
    await act(async () => { root.render(createElement(AssetWarningsBanner, { assetIds: ["orders", "customers"] })); });
    const text = () => host.querySelector('[data-testid="asset-warnings"]')?.textContent ?? "";
    expect(text()).toContain("orders is deprecated: use orders_v2 instead (Ana)");
    expect(text()).toContain("customers is stale: Something this was made from has changed");
    expect(text()).toContain("customers is sensitive: Labelled Highly confidential");
    // the warnings of the tables a dashboard reads only
    expect(warningsForAssets("gov-proj", ["orders"]).map((w) => w.kind)).toEqual(["deprecated"]);
    expect(warningsForAssets("gov-proj", ["nothing-here"])).toEqual([]);
    await act(async () => { root.render(createElement(AssetWarningsBanner, { assetIds: [] })); });
    expect(host.querySelector('[data-testid="asset-warnings"]')).toBeNull();
    // cleared by the owner
    const id = governanceOf("orders", "gov-proj").warnings![0].id;
    updateGovernance("orders", (g) => clearWarning(g, id, "Ana", 4), "gov-proj");
    expect(warningsForAssets("gov-proj", ["orders"])).toEqual([]);
    expect(governanceOf("orders", "gov-proj").history!.map((h) => h.what).filter((w) => /^Warning/.test(w))).toEqual(["Warning set (deprecated): use orders_v2 instead", "Warning cleared"]);
    // and dismissed on the page
    await act(async () => { root.render(createElement(AssetWarningsBanner, { assetIds: ["customers"] })); });
    expect(text()).toContain("customers");
    await press(buttonNamed("Dismiss")!);
    expect(host.querySelector('[data-testid="asset-warnings"]')).toBeNull();
    await act(async () => { root.unmount(); });
    host.remove();
    setActiveProjectId(null);
  });
});

describe("P17 — the notifications centre mounted in a DOM", () => {
  ok("P17.S125", "A notifications centre: a mention, a certification waiting for a certifier, its decision and a warning on something you own are listed for the person they are for, with the count of unread in the bell; the same event is listed once; reading one or all clears the count; and the list is there when the bell is opened", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
    let n = 0;
    const newId = () => `n${++n}`;
    // pure: producers
    const people = { ...emptyComments(), people: ["Ben", "Cy"] };
    const before = people;
    const after = addThread(people, { target: { kind: "page", page: "Sales" }, author: "Ana", text: "Numbers look off, @Ben and @Ana and @Cy" }, 1000, (() => { let i = 0; return () => `c${++i}`; })());
    const mentions = mentionNotifications(before, after, () => "Sales", 2000, newId);
    expect(mentions.map((m) => m.to)).toEqual(["Ben", "Cy"]); // not the author herself
    expect(mentions[0]).toMatchObject({ kind: "mention", title: "Ana mentioned you", body: expect.stringContaining("Numbers look off") });
    expect(mentionNotifications(after, after, () => "Sales", 3000, newId)).toEqual([]); // nothing new, nothing to say
    const request = requestCertification({}, "Ana", 5000, "for finance");
    const certification = governanceNotifications({}, request, { id: "orders", name: "orders" }, ["Ana", "Cy"], 5000, newId);
    expect(certification).toHaveLength(1);
    expect(certification[0]).toMatchObject({ kind: "certification", to: "Cy", attention: true, title: "Certification waiting" }); // the certifiers other than the person who asked
    const decided = decideCertification(request, "Cy", false, 6000, { certifiers: ["Ana", "Cy"] }, "not ready");
    expect(governanceNotifications(request, decided, { id: "orders", name: "orders" }, ["Cy"], 6000, newId)).toEqual([expect.objectContaining({ to: "Ana", title: "Certification rejected", body: expect.stringContaining("not ready") })]);
    const warned = addWarning({ owner: "Dee" }, { kind: "deprecated", note: "use v2", by: "Ana", at: 7000, id: "w1" });
    expect(governanceNotifications({ owner: "Dee" }, warned, { id: "orders", name: "orders" }, [], 7000, newId)).toEqual([expect.objectContaining({ to: "Dee", kind: "warning", body: expect.stringContaining("use v2") })]);
    expect(governanceNotifications({ owner: "Ana" }, addWarning({ owner: "Ana" }, { kind: "custom", note: "mine", by: "Ana", at: 1, id: "w2" }), { id: "o", name: "o" }, [], 1, newId)).toEqual([]); // a warning you set on your own is not news to you
    // pure: who sees what, and reading
    const list = [...mentions, ...certification, { id: "all", at: 1, kind: "run" as const, title: "Pipeline failed", body: "Orders", attention: true }];
    expect(forMe(list, "Ben").map((x) => x.title)).toEqual(["Ana mentioned you", "Pipeline failed"]); // newest first
    expect(unreadFor(list, "Ben")).toHaveLength(2); // the mention, and the failed run that is for everyone
    expect(unreadFor(list, "Cy")).toHaveLength(3);
    expect(unreadFor(list, "Dee")).toHaveLength(1);
    const read = markedRead(list, "Ben", 9000, mentions[0].id);
    expect(unreadFor(read, "Ben").map((x) => x.id)).toEqual(["all"]);
    expect(unreadFor(read, "Cy")).toHaveLength(3); // reading is each person's own
    expect(unreadFor(markedRead(list, "Ben", 9000), "Ben")).toEqual([]);
    expect(addedNotification(list, { ...mentions[0], id: "again" })).toHaveLength(list.length); // the same event is listed once
    expect(addedNotification(list, { id: "x", at: 1, kind: "other", title: "t", body: "b" }, 3)).toHaveLength(3); // the oldest go over the limit
    // kept for the project, and the bell on the screen
    ensureProject("notify-proj", "Notifications");
    setActiveProjectId("notify-proj");
    saveProfile({ name: "Ben", email: "", plan: "Free" });
    await notify("notify-proj", [...mentions, ...certification, { kind: "run", title: "Pipeline failed", body: "Orders: a step failed", attention: true, key: "run:r1:failed" }]);
    await notify("notify-proj", [{ kind: "run", title: "Pipeline failed", body: "Orders: a step failed", attention: true, key: "run:r1:failed" }]); // the same run again
    expect((await loadNotifications("notify-proj")).filter((x) => x.kind === "run")).toHaveLength(1);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const settle = async () => { for (let i = 0; i < 20; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); }); };
    await act(async () => { root.render(createElement(NotificationCenter)); });
    await settle();
    const bell = () => host.querySelector("button")!;
    expect(bell().getAttribute("aria-label")).toBe("Notifications, 2 unread"); // Ben: the mention and the run for everyone
    await act(async () => { bell().dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await settle();
    const text = document.body.textContent ?? "";
    expect(text).toContain("Ana mentioned you");
    expect(text).toContain("Pipeline failed");
    expect(text).not.toContain("Certification waiting"); // that one is for Cy
    await act(async () => { Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent === "Mark all read")!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await settle();
    expect(bell().getAttribute("aria-label")).toBe("Notifications");
    expect(unreadFor(await loadNotifications("notify-proj"), "Cy")).toHaveLength(3); // Cy has not read anything
    // a change made in the project reaches the person: asking for certification raises one for the certifier
    const { setCertifiers: setCerts } = await import("../../lib/governance/assets");
    upsertAsset({ id: "orders", type: "dataSource", name: "orders", module: "dataHub", status: "ready", metadata: {} }, "notify-proj");
    setCerts(["Cy"], "notify-proj");
    updateGovernance("orders", (g) => requestCertification(g, "Ana", Date.now(), "please"), "notify-proj");
    for (let i = 0; i < 50 && !(await loadNotifications("notify-proj")).some((x) => x.title === "Certification waiting" && x.body.includes("please")); i++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await loadNotifications("notify-proj")).some((x) => x.title === "Certification waiting" && x.to === "Cy" && x.body.includes("please"))).toBe(true);
    await act(async () => { root.unmount(); });
    host.remove();
    setActiveProjectId(null);
  });
});
