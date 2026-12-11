// The shared part of the browser checks (scripts/qa/*.mjs): a private headless Chromium with the login answered locally, a fresh project in browser storage, the synthetic churn table
// from __tests__/helpers/churnFixture.ts loaded into Data Hub, and a tiny `check` that records PASS / FAIL with what was seen.
//
// Needs: the dev server running (BASE, default http://localhost:3010), playwright-core (QA_TOOLS, default D:/dlway-qa-tools) and a Chromium (QA_CHROMIUM, default the one under
// %LOCALAPPDATA%/ms-playwright/chromium-1243). See the browser-QA notes in the project memory.
import path from "node:path";
import { pathToFileURL } from "node:url";

export const BASE = process.env.BASE ?? "http://localhost:3010";
const QA_TOOLS = process.env.QA_TOOLS ?? "D:/dlway-qa-tools";
export const NL = String.fromCharCode(10);
export const OUT = process.env.QA_OUT ?? path.join(process.env.TEMP ?? ".", "dlway-qa");

const { chromium } = await import(pathToFileURL(path.join(QA_TOOLS, "node_modules", "playwright-core", "index.mjs")).href);
const chromePath = process.env.QA_CHROMIUM ?? path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright", "chromium-1243", "chrome-win64", "chrome.exe");

let browserPromise = null;
export function browser() {
  browserPromise ??= chromium.launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox"] });
  return browserPromise;
}
export async function closeBrowser() {
  if (browserPromise) await (await browserPromise).close();
  browserPromise = null;
}

/** The churn table (and what is true of it) from the repo's own fixture; Node strips the types. */
export async function churn() {
  const fixture = await import(pathToFileURL(path.join(process.cwd(), "__tests__", "helpers", "churnFixture.ts")).href);
  const rows = fixture.churnRows();
  return { rows, csv: fixture.churnCsv(rows), reference: fixture.churnReference(rows), headers: fixture.CHURN_HEADERS };
}

/** One check's own browser context and page: logged in (the server's auth answers are mocked), no folder picker. */
export async function open(name, viewport = { width: 1500, height: 950 }) {
  const context = await (await browser()).newContext({ viewport });
  await context.addCookies([{ name: "dlway_refresh", value: "local-ui-test", domain: new URL(BASE).hostname, path: "/" }]);
  const jwt = "x." + Buffer.from(JSON.stringify({ sub: "qa", email: "qa@example.invalid", name: "QA", plan: "free", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url") + ".x";
  await context.route("**/api/auth/status", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ authenticated: true }) }));
  await context.route("**/api/auth/refresh", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ accessToken: jwt, expiresAt: Date.now() + 3600000 }) }));
  await context.route("**/api/user/me", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ id: "qa", name: "QA", email: "qa@example.invalid", plan: "free" }) }));
  const page = await context.newPage();
  await page.addInitScript(() => {
    // The first-run tour would sit over what the test clicks.
    try { localStorage.setItem('dlway.onboarding.v1', '1'); } catch { /* storage may be unavailable */ }
    window.showDirectoryPicker = async () => {
      throw new DOMException("browser storage", "AbortError");
    };
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message.slice(0, 300)));
  page.on("console", (m) => {
    if (m.type() === "error" && !/WebGPU|WebGL|swiftshader|GPU stall|Failed to load resource|Failed to fetch RSC/i.test(m.text())) errors.push("console: " + m.text().slice(0, 300));
  });
  const results = [];
  const check = (label, ok, detail = "") => {
    results.push({ label, ok: !!ok, detail: String(detail).slice(0, 400) });
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  " + String(detail).slice(0, 240) : ""}`);
    return !!ok;
  };
  const shot = async (label) => {
    try {
      await (await import("node:fs")).promises.mkdir(OUT, { recursive: true });
      await page.screenshot({ path: path.join(OUT, `${name}-${label}.png`) });
    } catch {
      /* a screenshot is a convenience */
    }
  };
  return { page, context, errors, results, check, shot, close: () => context.close() };
}

/** A new empty project, then Data Hub with `csv` uploaded and ready. */
export async function projectWithCsv(page, csv, fileName = "churn.csv") {
  await page.goto(`${BASE}/studio`);
  await page.getByRole("button", { name: "New Project", exact: true }).click();
  await page.getByRole("button", { name: /Empty Project/ }).first().click();
  const dataHub = page.locator('aside button[aria-label^="Data Hub"]');
  await dataHub.waitFor({ timeout: 120000 });
  await dataHub.click();
  await page.mouse.move(820, 420);
  const input = page.locator("input[type=file][accept*='.csv']").first();
  await input.waitFor({ state: "attached", timeout: 30000 });
  await input.setInputFiles({ name: fileName, mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByText("ready", { exact: true }).first().waitFor({ timeout: 120000 });
  await page.waitForTimeout(1500);
}

/** The dataset's profile, then the Transform window on it. */
export async function openTransform(page) {
  await page.mouse.click(430, 214);
  await page.waitForTimeout(2500);
  await page.getByRole("button", { name: "Open in Transform" }).click({ timeout: 30000 });
  await page.getByRole("button", { name: "Suggest cleanup" }).waitFor({ timeout: 120000 });
}

/** The Transform grid and a way to read it. */
export function gridOf(page) {
  // The Transform window has one grid on screen; it is found by role, not by a header, because a header scrolled out of view is not drawn.
  const grid = page.locator("[role=grid][aria-label^=\"Table data\"]:visible").last();
  const headers = async () => grid.getByRole("button", { name: /^Menu for / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label").replace("Menu for ", "")));
  return { grid, headers, steps: page.locator("aside").last() };
}

/** Drag with the mouse in a few steps, the way the dashboard's drop targets want it. */
export async function drag(page, from, to) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  await page.waitForTimeout(150);
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 8 });
  await page.mouse.move(to[0], to[1], { steps: 8 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(900);
}

export async function centre(locator) {
  const b = await locator.boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
}

/** The `const data = [...]` the chart in the first frame was drawn from. */
export async function chartData(page, index = 0) {
  const codes = await page.locator("iframe").evaluateAll((els) => els.map((e) => e.getAttribute("srcdoc") || ""));
  const match = /const data = (\[.*\]);/.exec(codes[index] ?? "");
  return match ? JSON.parse(match[1]) : null;
}
