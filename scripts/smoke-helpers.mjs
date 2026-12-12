// What the browser smoke tests share: the browser and its context, the signed-out (or signed-in) mock, the shot / expectThat helpers, and the
// few workarounds every test needed — kept here once so a fix lands in every test and the workarounds stop rotting copy by copy.
//
// It also tells a failure of the page from a failure of the dev server. The tests run against `next dev`, and anyone editing a file while one
// runs makes the server recompile, and a file saved half-written fails to compile ("Unterminated template"). Such a run used to end as a timeout
// at a different step each time and look like a flaky test. Now a run that fails while the dev server reported a compile error, or rebuilt, says
// so, and a compile error exits with EXIT_DEV_SERVER (75), which scripts/run-smokes.mjs treats as "wait and run again".
//
//   const smoke = await openSmoke({ prefix: 'fine-tune' });
//   const { page, shot, expectThat } = smoke;
//   await smoke.run(async () => { await smoke.goto(); await smoke.newEmptyProject(); … });

import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

export const EXIT_DEV_SERVER = 75;
export const STUDIO_URL = process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects';

/** Text a compile failure leaves in the page or its console (Turbopack / webpack / SWC). */
const COMPILE_ERROR = /Build Error|Failed to compile|Parsing ecmascript source code failed|Unterminated template|Module not found|Unexpected token|Expected .* but found/;

export const expectThat = (condition, message) => { if (!condition) throw new Error(message); };

/**
 * Open the browser the way every smoke test does: Edge (or RESEARCH_BROWSER_PATH), the theme from RESEARCH_THEME, a refresh cookie, no folder
 * picker (so the project lives in the browser), and the auth endpoints answered here. `signedIn` answers them as a signed-in user.
 * `routes(page)` adds the test's own stubs (the Hub, for example); `clipboard` grants the clipboard to the page; `gpu` lets the page use the
 * graphics card through WebGPU (a desktop browser does by default; a headless one has to be told).
 *
 * With DLWAY_EMAIL and DLWAY_PASSWORD in the environment, nothing about signing in is mocked: `goto()` signs in through the real login form (the
 * Studio page checks the refresh token on the server, which a mocked cookie does not pass). The credentials are read from the environment only.
 */
export async function openSmoke({ prefix, signedIn = false, clipboard = false, gpu = false, routes } = {}) {
  const theme = process.env.RESEARCH_THEME === 'dark' ? 'dark' : 'light';
  const suffix = theme === 'dark' ? '-dark' : '';
  const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: gpu ? ['--enable-unsafe-webgpu', '--enable-webgpu-developer-features'] : [] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: theme });
  const realSignIn = !!(process.env.DLWAY_EMAIL && process.env.DLWAY_PASSWORD);
  if (!realSignIn) await context.addCookies([{ name: 'dlway_refresh', value: 'local-ui-test', domain: 'localhost', path: '/' }]);
  if (clipboard) await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(STUDIO_URL).origin });
  // Everything below is set on the context, not the page, so a second tab (see dropFromDisk) is the same Studio the first one is.
  await context.addInitScript(mode => {
    // The first-run tour would sit over what the test clicks.
    try { localStorage.setItem('dlway.onboarding.v1', '1'); } catch { /* storage may be unavailable */ }
    window.showDirectoryPicker = async () => { throw new DOMException('Test uses browser storage', 'AbortError'); };
    // "Browse files" opens the browser's own picker where there is one, which a test cannot answer; without it the page uses its file input.
    window.showOpenFilePicker = undefined;
    try { localStorage.setItem('theme', mode); } catch { /* storage may be unavailable */ }
  }, theme);
  const user = { id: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test' };
  // The app reads the plan and the expiry out of the access token, so the signed-in one is a real-looking token with both.
  const accessToken = () => 'test.' + Buffer.from(JSON.stringify({ sub: user.id, email: user.email, name: user.name, plan: 'free', exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url') + '.mock';
  if (!realSignIn) await context.route('**/api/auth/**', route => route.fulfill(signedIn
    ? { status: 200, contentType: 'application/json', body: JSON.stringify({ user, authenticated: true, accessToken: accessToken(), expiresAt: Date.now() + 900000 }) }
    : { status: 401, contentType: 'application/json', body: JSON.stringify({ authenticated: false, error: 'signed out' }) }));
  if (!realSignIn) await context.route('**/api/user/me', route => route.fulfill(signedIn
    ? { status: 200, contentType: 'application/json', body: JSON.stringify({ ...user, plan: 'free' }) }
    : { status: 401, contentType: 'application/json', body: '{}' }));
  const page = await context.newPage();
  if (routes) await routes(page);

  const failures = [];
  const consoleErrors = [];
  const devServer = { builds: 0, errors: [], frames: {} };
  page.on('pageerror', error => failures.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error' || /401|Unauthorized|Failed to load resource/.test(message.text())) return;
    consoleErrors.push(message.text());
    console.log('Browser console: ' + message.text().slice(0, 300));
  });
  // `next dev` tells the page when it rebuilds: {"type":"building"}, then {"type":"built","errors":[…]}.
  page.on('websocket', socket => {
    if (!/\/_next\/hmr/.test(socket.url())) return;
    socket.on('framereceived', ({ payload }) => {
      let frame;
      try { frame = JSON.parse(String(payload)); } catch { return; }
      devServer.frames[frame.type] = (devServer.frames[frame.type] ?? 0) + 1;
      if (frame.type === 'building') devServer.builds++;
      if ((frame.type === 'built' || frame.type === 'sync') && Array.isArray(frame.errors) && frame.errors.length) devServer.errors = frame.errors.map(error => (typeof error === 'string' ? error : error.message ?? JSON.stringify(error)));
    });
  });

  const shot = name => page.screenshot({ path: `.research-validation/${prefix}-${name}${suffix}.png` });

  /** Whether a compile error is on screen or was reported: the evidence that the dev server, not the page, failed. */
  async function devServerProblem() {
    if (devServer.errors.length) return devServer.errors[0];
    const seen = [...failures, ...consoleErrors].find(text => COMPILE_ERROR.test(text));
    if (seen) return seen;
    const overlay = await page.locator('nextjs-portal').getByText(COMPILE_ERROR).first().textContent({ timeout: 1500 }).catch(() => null);
    return overlay;
  }

  const smoke = {
    browser, context, page, theme, failures, shot, expectThat, devServer,

    /** Open the Studio at its Projects screen. */
    goto: async () => {
      await page.goto(STUDIO_URL);
      if (!realSignIn) return;
      await page.waitForTimeout(2000);
      if (!/\/login/.test(page.url())) return;
      await page.locator('#email').click();
      await page.keyboard.type(process.env.DLWAY_EMAIL);
      await page.locator('#password').click();
      await page.keyboard.type(process.env.DLWAY_PASSWORD);
      await page.keyboard.press('Enter');
      await page.waitForURL(url => !/\/login/.test(url.toString()), { timeout: 120000 });
      await page.goto(STUDIO_URL);
    },

    /**
     * The sidebar stays expanded over the page while something in it has focus, and a click on the page then lands on the sidebar. Take focus
     * off whatever has it and the pointer to the middle of the page before clicking something near the left edge.
     */
    settle: async (x = 900, y = 600) => {
      await page.evaluate(() => document.activeElement && document.activeElement.blur());
      await page.mouse.move(x, y);
    },

    /** From the Projects screen: a new project that starts empty, opened on the Model Builder's button (the Studio is ready then). */
    newEmptyProject: async () => {
      await page.getByRole('button', { name: 'New Project', exact: true }).click();
      await page.getByRole('dialog').getByRole('button').filter({ hasText: /empty|blank/i }).first().click();
      await page.getByRole('button', { name: 'Model Builder', exact: true }).waitFor({ timeout: 60000 });
    },

    /**
     * Drop files or folders from disk onto the page, as a person drags them from their file manager: the browser's own drag and drop, sent
     * through the DevTools protocol, so the page sees real File objects and a folder's structure, and nothing a test made up.
     *
     * The browser goes on treating that tab's pointer as dragging afterwards and swallows every click in it, so the drop is made in a second
     * tab on the same page and project: `ready(tab)` waits for the screen to take the drop, `done(tab)` for the import to finish, then the tab
     * is closed and the page under test is reloaded, which finds what the import stored.
     */
    dropFromDisk: async (paths, { ready, done, x = 760, y = 420 } = {}) => {
      const tab = await context.newPage();
      try {
        await tab.goto(page.url());
        await ready?.(tab);
        const cdp = await context.newCDPSession(tab);
        const data = { items: [], files: paths, dragOperationsMask: 1 };
        for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x, y, data });
        await done?.(tab);
      } finally {
        await tab.close().catch(() => {});
      }
      await page.reload();
    },

    /**
     * The first visible match of a text. The same line is often in the DOM twice (a log's line and the status line, a screen that stays mounted
     * while hidden), and getByText on its own then fails as a strict-mode violation or finds the hidden one.
     */
    visibleText: text => page.getByText(text).locator('visible=true').first(),

    /**
     * Run the test's steps; on failure keep a screenshot, say what failed and whether the dev server is the likelier culprit.
     * `dumpPage` also prints the end of the page's text, which shows what the screen said when a step timed out.
     */
    run: async (steps, { dumpPage = false } = {}) => {
      try {
        await steps();
      } catch (error) {
        await shot('failure').catch(() => {});
        if (dumpPage) console.log((await page.locator('body').innerText().catch(() => '')).slice(-5000));
        console.error(error);
        const problem = await devServerProblem().catch(() => null);
        if (problem) {
          console.error(`\nThe dev server could not compile the app while this ran, so this failure is not the page's: ${String(problem).split('\n')[0].slice(0, 200)}\nSomeone is likely editing a file. Run again once it compiles (scripts/run-smokes.mjs does that).`);
          process.exitCode = EXIT_DEV_SERVER;
        } else {
          if (devServer.builds > 1) console.error(`\nNote: the dev server rebuilt ${devServer.builds} times during this run (a first visit to a screen compiles it; a saved file rebuilds it). If the failure looks unrelated to the step, run again. Messages from it: ${JSON.stringify(devServer.frames)}.`);
          process.exitCode = 1;
        }
      } finally {
        if (process.env.SMOKE_DEBUG) console.log('Dev server messages: ' + JSON.stringify(devServer.frames));
        await browser.close();
      }
    },
  };
  return smoke;
}
