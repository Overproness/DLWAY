// Local browser smoke test for publishing from Deployment. Hugging Face and GitHub are FAKED here (their addresses are answered by this script), so nothing is
// created in anyone's account and no real credential is used. What this proves is that the browser, under the Studio's own security policy, makes the requests
// the libraries mean to make, in the order they should, to nobody but the two hosts, and that the screen follows what comes back. It cannot prove that the real
// services accept those requests: that is a signed-in pass by a person (see deployment_module_plan.md, "Phase 3 Built").
//
// A person trains one model in the Explorer, deploys it, and on the Publish tab: signs in with Hugging Face (the popup, the code swap, the account), publishes a
// static Space, changes the page and publishes again (the Space then holds exactly the new release), rolls back to the first release, unpublishes; pastes a token
// that can only read and is told so; lets a sign-in run out and is offered a new one; publishes to GitHub Pages with a token from Settings and switches Pages off.
//
//   node scripts/deploy-publish-smoke.mjs
//
// RESEARCH_TEST_URL / RESEARCH_BROWSER_PATH override the Studio URL and the browser; RESEARCH_THEME=dark runs it in the dark theme.
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';

const BASE = new URL(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio/projects');
const theme = process.env.RESEARCH_THEME === 'dark' ? 'dark' : 'light';
const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, colorScheme: theme });
await context.addCookies([{ name: 'dlway_refresh', value: 'local-ui-test', domain: BASE.hostname, path: '/' }]);
await context.addInitScript(mode => {
  window.showDirectoryPicker = async () => { throw new DOMException('Test uses browser storage', 'AbortError'); };
  try { localStorage.setItem('theme', mode); } catch { /* storage may be unavailable */ }
}, theme);
await context.route('**/api/auth/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test' }, authenticated: true, accessToken: 'test.' + Buffer.from(JSON.stringify({ sub: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test', plan: 'free', exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url') + '.mock', expiresAt: Date.now() + 900000 }) }));
await context.route('**/api/user/me', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'local-ui-test', name: 'Local Test', email: 'test@example.invalid', plan: 'free' }) }));

const page = await context.newPage();
const failures = [];
page.on('pageerror', error => {
  if (error.message === 'Canceled' && /monaco-editor/.test(error.stack ?? '')) return;
  failures.push(error.message);
  console.log(`  page error: ${error.message}`);
});
page.on('console', message => { if (message.type() === 'error' && !/WebGPU|webgl|favicon|Failed to load resource|Permissions policy violation/i.test(message.text())) console.log('Browser console: ' + message.text().slice(0, 300)); });

const shot = async name => {
  for (let attempt = 1; ; attempt++) {
    try { return await page.screenshot({ path: `.research-validation/publish-${name}${theme === 'dark' ? '-dark' : ''}.png`, timeout: 30000 }); } catch (error) { if (attempt === 3) throw error; await page.waitForTimeout(1000); }
  }
};
const expectThat = (condition, message) => { if (!condition) throw new Error(message); };
const step = name => console.log(`· ${name}`);
const row = name => page.getByRole('tree', { name: 'Project files' }).locator(`[data-tree-row][data-path="${name}"]`);
const setFileText = (path, text) => page.evaluate(([file, value]) => {
  const model = (window.monaco?.editor?.getModels?.() ?? []).find(m => m.uri.path.replace(/^\//, '') === file);
  if (!model) throw new Error(`No editor model for ${file}`);
  model.setValue(value);
}, [path, text]);

// ── The fake services ───────────────────────────────────────────────────────
const ACCOUNT = 'fakeuser';
const hf = {
  /** What the next token exchange answers with. */
  expiresIn: 28800,
  /** The role of the token whoami describes when it is not a sign-in's. */
  role: 'write',
  spaces: new Map(),
  models: new Map(),
  /** Every request made to huggingface.co, as "METHOD path". */
  log: [],
  /** 403 on delete: a sign-in that may not delete. */
  refuseDelete: false,
  commits: 0,
};
const gh = { repos: new Map(), log: [], pages: new Set(), blobs: new Map(), trees: new Map(), commits: 0, tokens: new Set() };
/** Any request to the Studio's own server that carried a credential of the services: there must be none. */
const leaked = [];

const cors = origin => ({
  'access-control-allow-origin': origin || '*',
  'access-control-allow-headers': 'authorization, content-type, accept, x-github-api-version',
  'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'access-control-expose-headers': 'x-oauth-scopes, link',
  'access-control-max-age': '600',
});
const json = (route, body, status = 200, headers = {}) => route.fulfill({ status, contentType: 'application/json', headers: { ...cors(route.request().headers().origin), ...headers }, body: body === undefined ? '' : JSON.stringify(body) });

await context.route(/^https:\/\/huggingface\.co\//, async route => {
  const request = route.request();
  const url = new URL(request.url());
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(request.headers().origin) });
  hf.log.push(`${request.method()} ${url.pathname}`);
  const authorization = request.headers().authorization ?? '';
  const p = url.pathname;

  // The consent page: Hugging Face would ask; the fake agrees, and sends the browser back with a code and the state it was given.
  if (p === '/oauth/authorize') {
    const back = new URL(url.searchParams.get('redirect_uri'));
    back.searchParams.set('code', 'fake-code');
    back.searchParams.set('state', url.searchParams.get('state'));
    hf.lastAuthorize = Object.fromEntries(url.searchParams);
    return route.fulfill({ status: 302, headers: { location: back.href } });
  }
  if (p === '/.well-known/openid-configuration') return json(route, { authorization_endpoint: 'https://huggingface.co/oauth/authorize', token_endpoint: 'https://huggingface.co/oauth/token', userinfo_endpoint: 'https://huggingface.co/oauth/userinfo' });
  if (p === '/oauth/token') {
    hf.lastTokenBody = request.postData();
    return json(route, { access_token: 'hf_oauth_fake', expires_in: hf.expiresIn, id_token: 'x', scope: 'openid profile contribute-repos', token_type: 'Bearer' });
  }
  if (p === '/oauth/userinfo') return json(route, { sub: '1', preferred_username: ACCOUNT, name: 'Fake User', picture: '' });
  if (p === '/api/whoami-v2') {
    if (!/^Bearer (hf_oauth_fake|hf_pasted_\w+)$/.test(authorization)) return json(route, { error: 'Invalid credentials' }, 401);
    const oauth = authorization.includes('hf_oauth');
    return json(route, { name: ACCOUNT, fullname: 'Fake User', auth: oauth ? { type: 'oauth', expiresAt: new Date(Date.now() + hf.expiresIn * 1000).toISOString() } : { type: 'access_token', accessToken: { role: hf.role } } });
  }
  if (/^Bearer hf_/.test(authorization) === false && p.startsWith('/api/')) return json(route, { error: 'Invalid credentials' }, 401);

  if (p === '/api/repos/create') {
    const body = JSON.parse(request.postData());
    const id = `${body.organization}/${body.name}`;
    const kind = body.type === 'space' ? hf.spaces : hf.models;
    if (kind.has(id)) return json(route, { error: 'You already created this repo' }, 409);
    kind.set(id, { files: new Map(), sdk: body.sdk, visibility: body.visibility, history: [] });
    return json(route, { url: body.type === 'space' ? `https://huggingface.co/spaces/${id}` : `https://huggingface.co/${id}` });
  }
  if (p === '/api/repos/delete' && request.method() === 'DELETE') {
    if (hf.refuseDelete) return json(route, { error: 'Forbidden: this token cannot delete repositories' }, 403);
    const body = JSON.parse(request.postData());
    (body.type === 'space' ? hf.spaces : hf.models).delete(`${body.organization}/${body.name}`);
    return json(route, {});
  }
  const space = /^\/api\/(spaces|models)\/([^/]+\/[^/]+)\/(preupload|commit|tree)\//.exec(p);
  if (space) {
    const record = (space[1] === 'spaces' ? hf.spaces : hf.models).get(space[2]);
    if (!record) return json(route, { error: 'Repository not found' }, 404);
    if (space[3] === 'preupload') {
      const { files } = JSON.parse(request.postData());
      // Everything small and regular: the basic upload, no LFS.
      return json(route, { files: files.map(f => ({ path: f.path, uploadMode: 'regular', shouldIgnore: false })) });
    }
    if (space[3] === 'tree') return json(route, [...record.files.keys()].map(path => ({ type: 'file', path, size: record.files.get(path).length, oid: 'x' })));
    const lines = request.postData().split('\n').map(line => JSON.parse(line));
    const header = lines.find(l => l.key === 'header').value;
    for (const { key, value } of lines) {
      if (key === 'file') record.files.set(value.path, Buffer.from(value.content, value.encoding === 'base64' ? 'base64' : 'utf8'));
      if (key === 'deletedFile') record.files.delete(value.path);
      if (key === 'lfsFile') throw new Error('The fake served no LFS, but a file was sent as one: ' + value.path);
    }
    record.history.push(header.summary);
    hf.commits++;
    return json(route, { success: true, commitOid: `c${hf.commits}`, commitUrl: `https://huggingface.co/${space[2]}/commit/c${hf.commits}` });
  }
  return json(route, { error: `The fake does not know ${request.method()} ${p}` }, 404);
});

await context.route(/^https:\/\/api\.github\.com\//, async route => {
  const request = route.request();
  const url = new URL(request.url());
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(request.headers().origin) });
  const p = url.pathname;
  gh.log.push(`${request.method()} ${p}`);
  const authorization = request.headers().authorization ?? '';
  gh.tokens.add(authorization);
  if (authorization !== 'Bearer ghp_faketoken') return json(route, { message: 'Bad credentials' }, 401);
  if (p === '/user') return json(route, { login: ACCOUNT }, 200, { 'x-oauth-scopes': 'repo' });
  if (p === '/user/repos') {
    const body = JSON.parse(request.postData());
    if (gh.repos.has(body.name)) return json(route, { message: 'name already exists on this account' }, 422);
    gh.repos.set(body.name, { head: 'head0', files: new Map(), commits: [] });
    return json(route, { default_branch: 'main' }, 201);
  }
  const m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(p);
  if (!m) return json(route, { message: 'Not Found' }, 404);
  const repo = gh.repos.get(m[2]);
  if (!repo) return json(route, { message: 'Not Found' }, 404);
  const rest = m[3] ?? '';
  if (rest === '') return json(route, { default_branch: 'main' });
  if (rest === '/git/blobs') { const sha = `blob${gh.blobs.size}`; gh.blobs.set(sha, Buffer.from(JSON.parse(request.postData()).content, 'base64')); return json(route, { sha }, 201); }
  if (rest === '/git/ref/heads/main') return json(route, { object: { sha: repo.head } });
  if (rest === '/git/trees') { const sha = `tree${gh.trees.size}`; gh.trees.set(sha, JSON.parse(request.postData()).tree); return json(route, { sha }, 201); }
  if (rest === '/git/commits') {
    const body = JSON.parse(request.postData());
    gh.commits++;
    const sha = `commit${gh.commits}`;
    repo.commits.push({ sha, tree: body.tree, parents: body.parents, message: body.message });
    return json(route, { sha, html_url: `https://github.com/${m[1]}/${m[2]}/commit/${sha}` }, 201);
  }
  if (rest === '/git/refs/heads/main') {
    const sha = JSON.parse(request.postData()).sha;
    repo.head = sha;
    repo.files = new Map(gh.trees.get(repo.commits.find(c => c.sha === sha).tree).map(t => [t.path, gh.blobs.get(t.sha)]));
    return json(route, { ref: 'refs/heads/main' });
  }
  if (rest === '/pages') {
    if (request.method() === 'POST') {
      if (gh.pages.has(m[2])) return json(route, { message: 'GitHub Pages is already enabled.' }, 409);
      gh.pages.add(m[2]);
      return json(route, { html_url: `https://${ACCOUNT}.github.io/${m[2]}/` }, 201);
    }
    if (request.method() === 'DELETE') { if (!gh.pages.delete(m[2])) return json(route, { message: 'Not Found' }, 404); return route.fulfill({ status: 204, headers: cors(request.headers().origin) }); }
    if (request.method() === 'GET') return gh.pages.has(m[2]) ? json(route, { html_url: `https://${ACCOUNT}.github.io/${m[2]}/` }) : json(route, { message: 'Not Found' }, 404);
  }
  return json(route, { message: `The fake does not know ${request.method()} ${p}` }, 404);
});

// No credential of either service may reach the Studio's own server.
await context.route(url => url.origin === BASE.origin, async route => {
  const headers = route.request().headers();
  const sent = `${route.request().url()} ${headers.authorization ?? ''} ${route.request().postData() ?? ''}`;
  if (/hf_oauth_fake|hf_pasted_|ghp_faketoken/.test(sent)) leaked.push(route.request().url());
  await route.fallback();
});

// ── The model: one small binary classifier, trained in the Explorer ──────────
const TRAIN = `const tf = require('@tensorflow/tfjs');
const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const xs = tf.tensor2d(rows(60, i => [((i * 37) % 100) / 100, ((i * 53) % 100) / 100]));
const bin = tf.tensor2d(rows(60, i => [((i * 37) % 100) / 100 > 0.5 ? 1 : 0]));
const binary = tf.sequential({ layers: [tf.layers.dense({ inputShape: [2], units: 6, activation: 'relu' }), tf.layers.dense({ units: 1, activation: 'sigmoid' })] });
binary.compile({ optimizer: tf.train.adam(0.1), loss: 'binaryCrossentropy' });
await binary.fit(xs, bin, { epochs: 12, verbose: 0 });
await dlway.saveModel(binary, 'publish-model', { input: 'tabular', output: 'classification' }, { featureNames: ['x', 'y'], classNames: ['no', 'yes'] });
console.log('ALL' + ' MODELS SAVED');
`;

const hfCard = () => page.getByRole('group', { name: 'Hugging Face static Space' });
const ghCard = () => page.getByRole('group', { name: 'GitHub Pages' });
const spaceId = `${ACCOUNT}/publish-model`;
const readSpace = (name = spaceId) => hf.spaces.get(name);
const appTitleOf = record => JSON.parse(record.files.get('app.json').toString()).page.title;

try {
  await page.goto(BASE.href);

  step('train a model');
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('dialog').getByRole('button').filter({ hasText: /TensorFlow\.js/ }).first().click();
  await page.waitForURL(/\/studio\/explorer/, { timeout: 60000 });
  await page.getByRole('heading', { name: 'Explorer', exact: true }).waitFor({ timeout: 60000 });
  await page.locator('.monaco-editor:visible').first().waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'New file', exact: true }).first().click();
  await page.getByLabel(/^File name/).fill('publish-model.js');
  await page.keyboard.press('Enter');
  await row('publish-model.js').waitFor();
  await page.waitForTimeout(300);
  await setFileText('publish-model.js', TRAIN);
  await page.keyboard.press('Control+s');
  await page.getByRole('button', { name: /^Runtime for the open file: TF\.js.*, ready$/ }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.getByText(/run complete · node publish-model\.js/).waitFor({ state: 'attached', timeout: 180000 });

  step('deploy it and open Publish');
  await page.getByRole('button', { name: /^Deployment/ }).click();
  await page.mouse.move(820, 420);
  await page.getByRole('button', { name: /^Deploy publish-model/ }).click({ timeout: 120000 });
  await page.getByRole('tab', { name: 'Publish' }).click();
  await page.getByRole('heading', { name: 'Hugging Face static Space' }).waitFor({ timeout: 60000 });
  await shot('before');

  // ── Hugging Face: sign in ────────────────────────────────────────────────
  step('Hugging Face: sign in with the popup');
  const signInButton = page.getByRole('button', { name: 'Sign in with Hugging Face' });
  expectThat(await signInButton.count() === 1, 'Sign in with Hugging Face should be offered. Is NEXT_PUBLIC_HF_OAUTH_CLIENT_ID set for the server this test talks to (restart `next dev` after changing .env.local)?');
  // The publish button waits for a connection.
  expectThat(await page.locator('#space-name').inputValue() === 'publish-model', 'The Space should be named for the page\'s title.');
  const [popup] = await Promise.all([page.waitForEvent('popup'), signInButton.click()]);
  await page.getByText(`Signed in as ${ACCOUNT}`).waitFor({ timeout: 30000 });
  expectThat(hf.lastAuthorize?.client_id && hf.lastAuthorize.response_type === 'code' && hf.lastAuthorize.code_challenge_method === 'S256' && !!hf.lastAuthorize.code_challenge, `The sign-in should be a code flow with PKCE, got ${JSON.stringify(hf.lastAuthorize)}`);
  expectThat(/^openid profile contribute-repos$/.test(hf.lastAuthorize.scope), `Only publishing's scopes should be asked for, got "${hf.lastAuthorize.scope}"`);
  expectThat(!/client_secret/.test(hf.lastAuthorize.client_id + (hf.lastTokenBody ?? '')) && /code_verifier=/.test(hf.lastTokenBody ?? ''), 'The code is swapped with the verifier and no secret.');
  expectThat(/^http:\/\/localhost(:\d+)?\/oauth\/callback\/huggingface$/.test(hf.lastAuthorize.redirect_uri), `The redirect should be the callback page, got ${hf.lastAuthorize.redirect_uri}`);
  await popup.waitForEvent('close', { timeout: 10000 }).catch(() => {});
  expectThat(popup.isClosed(), 'The popup should close itself when the sign-in is done.');
  expectThat(page.url().includes('/studio/') && !page.url().includes('code='), 'The Studio page should be where it was, with no code in its address.');
  await shot('signed-in');

  // ── Hugging Face: publish ────────────────────────────────────────────────
  step('Hugging Face: publish a static Space');
  const publishHf = hfCard().getByRole('button', { name: /^(Publish|Publish new release)$/ });
  await publishHf.waitFor();
  await expectEventually(() => publishHf.isEnabled(), 'Publishing should open once the checks pass.', 120000);
  await publishHf.click();
  await page.locator('a[href*="hf.space"], a[href*="huggingface.co/spaces"]').first().waitFor({ timeout: 90000 });
  const first = readSpace();
  expectThat(!!first, `A Space ${spaceId} should have been created. Requests: ${hf.log.join(' | ')}`);
  expectThat(first.sdk === 'static' && first.visibility === 'public', 'The Space should be a public static Space.');
  for (const file of ['index.html', 'app.json', 'dlway.json', 'README.md', 'model/model.json', 'runtime/dlway-runtime.js']) expectThat(first.files.has(file), `The Space should hold ${file}. It holds ${[...first.files.keys()].join(', ')}`);
  expectThat(/^---\n[\s\S]*sdk: static[\s\S]*---\n/.test(first.files.get('README.md').toString()), 'The Space\'s README should open with the front matter that makes it a static Space.');
  const firstTitle = appTitleOf(first);
  const firstFiles = [...first.files.keys()].sort().join();
  console.log(`  Space holds ${first.files.size} files, title "${firstTitle}"`);
  expectThat(await page.getByRole('heading', { name: 'Releases' }).count() === 1, 'Releases should be listed.');
  await page.getByText('Live', { exact: true }).first().waitFor({ timeout: 10000 });
  await shot('published');

  // Share card: the link, a QR code of it, and the embed code with the address in it.
  step('the share card');
  await page.getByRole('img', { name: /^QR code for https:\/\// }).waitFor({ timeout: 15000 });
  const iframeCode = await page.locator('pre', { hasText: '<iframe' }).first().innerText();
  expectThat(/hf\.space/.test(iframeCode) && !/YOUR-SITE/.test(iframeCode), `The embed code should carry the live address, got ${iframeCode.slice(0, 200)}`);
  const [cardDownload] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Social card' }).click()]);
  expectThat(/social-card\.png$/.test(cardDownload.suggestedFilename()), 'The social card should download as a PNG.');

  // ── Hugging Face: publish again after a change, then roll back ───────────
  step('Hugging Face: a second release replaces the first');
  await page.getByRole('tab', { name: 'App' }).click();
  await page.getByLabel('Title', { exact: true }).fill('Second release');
  await page.getByRole('tab', { name: 'Publish' }).click();
  await expectEventually(() => hfCard().getByRole('button', { name: 'Publish new release' }).isEnabled(), 'The second build should be ready to publish.', 120000);
  await hfCard().getByRole('button', { name: 'Publish new release' }).click();
  await expectEventually(() => readSpace() && appTitleOf(readSpace()) === 'Second release', 'The Space should hold the second release.');
  const second = readSpace();
  expectThat(second.history.length === 2 && /Update/.test(second.history[1]), `The second publish should be an update commit, history: ${second.history.join(' | ')}`);
  console.log(`  after the update the Space holds ${second.files.size} files (first: ${first.files.size})`);
  expectThat(hf.log.filter(l => l === 'POST /api/repos/create').length === 1, 'The Space should have been created once, and updated after.');
  await expectEventually(async () => (await page.getByText('Live', { exact: true }).count()) >= 1, 'A release should be marked Live.');
  const rolls = page.getByRole('button', { name: 'Roll back to this' });
  await expectEventually(async () => (await rolls.count()) === 1, 'The earlier release should offer a roll back.');
  step('Hugging Face: roll back');
  await rolls.click();
  await expectEventually(() => appTitleOf(readSpace()) === firstTitle, 'The roll back should put the first release in the Space again.');
  expectThat([...readSpace().files.keys()].sort().join() === firstFiles, 'The rolled-back Space should hold exactly the first release\'s files.');
  expectThat(hf.log.filter(l => l === 'POST /api/repos/create').length === 1, 'A roll back should not make another Space.');
  await shot('rolled-back');

  // ── Hugging Face: unpublish ──────────────────────────────────────────────
  // ── Hugging Face: the model itself, as a repository ──────────────────────
  step('Hugging Face: publish the model itself as a repository, and delete it');
  const modelCard = page.getByRole('group', { name: 'Hugging Face model repository' });
  await expectEventually(() => modelCard.getByRole('button', { name: 'Publish the model' }).isEnabled(), 'Publishing the model should open once the checks pass.', 120000);
  await modelCard.getByRole('button', { name: 'Publish the model' }).click();
  await modelCard.getByText(/Published at https:\/\/huggingface\.co\/fakeuser\//).waitFor({ timeout: 60000 });
  const repoId = `${ACCOUNT}/second-release`;
  const modelRepo = hf.models.get(repoId);
  expectThat(!!modelRepo, `A model repository ${repoId} should exist. Models: ${[...hf.models.keys()].join(', ')}`);
  for (const path of ['README.md', 'USAGE.md', 'dlway.json', 'model/model.json']) expectThat(modelRepo.files.has(path), `The repository should hold ${path}. It holds ${[...modelRepo.files.keys()].join(', ')}`);
  expectThat(!modelRepo.files.has('index.html') && ![...modelRepo.files.keys()].some(f => f.startsWith('runtime/')), 'A model repository holds the model, not the page or the runtime.');
  const modelReadme = modelRepo.files.get('README.md').toString();
  expectThat(modelReadme.startsWith('---') && /tags:\s+- dlway/.test(modelReadme) && modelReadme.length > 300, `The README should be the model card under the metadata Hugging Face reads, got: ${modelReadme.slice(0, 300)}`);
  expectThat(!!readSpace(), 'Publishing the model should leave the Space as it was.');
  await shot('model-repo');
  await modelCard.getByRole('button', { name: 'Delete the repository' }).click();
  await expectEventually(() => !hf.models.has(repoId), 'The model repository should be deleted.');
  await expectEventually(async () => (await modelCard.getByRole('button', { name: 'Delete the repository' }).count()) === 0, 'The model repository should no longer be recorded.');

  // ── Hugging Face: a Python app on a Space that runs it ───────────────────
  step('Hugging Face: a Gradio Space and a Docker Space for the Python apps, after the paid-plan notice');
  const appCard = page.getByRole('group', { name: 'Hugging Face Space running Python' });
  await appCard.getByText(/creating a Gradio or Docker Space needs a paid plan/).waitFor({ timeout: 10000 });
  await expectEventually(() => appCard.getByRole('button', { name: 'Publish', exact: true }).isEnabled(), 'Publishing a Python app should open once the checks pass and the Python runtime has loaded.', 120000);
  await appCard.getByRole('button', { name: 'Publish', exact: true }).click();
  await appCard.getByText(/Live at https:\/\/fakeuser-second-release-gradio\.hf\.space/).waitFor({ timeout: 60000 });
  const gradioSpace = hf.spaces.get(`${ACCOUNT}/second-release-gradio`);
  expectThat(!!gradioSpace && gradioSpace.sdk === 'gradio', `A Gradio Space should have been made. Spaces: ${[...hf.spaces.keys()].join(', ')}`);
  for (const path of ['app.py', 'dlway_runtime.py', 'dlway_app.py', 'selftest.py', 'requirements.txt', 'README.md', 'model/model.onnx']) expectThat(gradioSpace.files.has(path), `The Gradio Space should hold ${path}. It holds ${[...gradioSpace.files.keys()].join(', ')}`);
  expectThat(!gradioSpace.files.has('index.html'), 'A Python Space holds the app, not the web page.');
  expectThat(/sdk: gradio/.test(gradioSpace.files.get('README.md').toString()) && /app_file: app\.py/.test(gradioSpace.files.get('README.md').toString()), 'The README should say how a Gradio Space runs.');
  // The model was exported to ONNX and held to TensorFlow.js's numbers before this was built, so the Space runs it on ONNX Runtime and installs no TensorFlow.
  expectThat(/gradio==\d/.test(gradioSpace.files.get('requirements.txt').toString()) && /onnxruntime==\d/.test(gradioSpace.files.get('requirements.txt').toString()) && !/tensorflow|tf-keras/.test(gradioSpace.files.get('requirements.txt').toString()), 'The requirements should be pinned, and name ONNX Runtime and no TensorFlow.');
  // Streamlit runs as a Docker Space: another Space, said so before it is made.
  await appCard.getByRole('radio', { name: /Streamlit app/ }).click();
  await appCard.getByText(/This makes a new Space/).waitFor();
  await appCard.getByRole('button', { name: 'Publish', exact: true }).click();
  await appCard.getByText(/Live at https:\/\/fakeuser-second-release-streamlit\.hf\.space/).waitFor({ timeout: 60000 });
  const dockerSpace = hf.spaces.get(`${ACCOUNT}/second-release-streamlit`);
  expectThat(!!dockerSpace && dockerSpace.sdk === 'docker' && dockerSpace.files.has('Dockerfile') && dockerSpace.files.has('streamlit_app.py'), 'A Docker Space with the Streamlit app and its Dockerfile should have been made.');
  expectThat(/app_port: 7860/.test(dockerSpace.files.get('README.md').toString()), 'A Docker Space should say which port it serves on.');
  expectThat(!!hf.spaces.get(`${ACCOUNT}/second-release-gradio`), 'The Gradio Space is left as it was.');
  await shot('python-spaces');
  await appCard.getByRole('button', { name: 'Delete the Space' }).click();
  await expectEventually(() => !hf.spaces.has(`${ACCOUNT}/second-release-streamlit`), 'The Docker Space should be deleted.');
  await expectEventually(async () => (await appCard.getByRole('button', { name: 'Delete the Space' }).count()) === 0, 'The Python Space should no longer be recorded.');

  step('Hugging Face: unpublish; a sign-in that may not delete is sent to the settings page');
  hf.refuseDelete = true;
  await hfCard().getByRole('button', { name: 'Unpublish' }).click();
  await page.getByText(/would not let this sign-in delete the Space/).waitFor({ timeout: 30000 });
  expectThat(await page.getByRole('link', { name: /Open it/ }).getAttribute('href') === `https://huggingface.co/spaces/${spaceId}/settings`, 'The error should link to the Space\'s settings page.');
  expectThat(!!readSpace(), 'A refused delete should leave the Space as it was.');
  expectThat(await page.getByRole('button', { name: 'Unpublish' }).count() === 1, 'It should still be recorded as live.');
  await shot('delete-refused');
  hf.refuseDelete = false;
  await page.getByRole('button', { name: 'Unpublish' }).click();
  await expectEventually(() => !readSpace(), 'The Space should be deleted.');
  await expectEventually(async () => (await page.getByRole('button', { name: 'Unpublish' }).count()) === 0, 'Nothing should be recorded as live.');

  // ── Hugging Face: a token that can only read ─────────────────────────────
  step('Hugging Face: a token that can only read is named as such');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Use a token instead' }).first().click();
  hf.role = 'read';
  await page.getByLabel('Hugging Face token').fill('hf_pasted_read');
  await page.getByRole('button', { name: 'Check and save' }).click();
  await page.getByText(/This token is missing write access/).waitFor({ timeout: 30000 });
  await shot('read-token');
  await page.getByRole('button', { name: 'Remove the token' }).click();
  step('Hugging Face: a token that is not Hugging Face\'s is refused with a reason');
  await page.getByRole('button', { name: 'Use a token instead' }).first().click();
  await page.getByLabel('Hugging Face token').fill('hf_bogus');
  await page.getByRole('button', { name: 'Check and save' }).click();
  await page.getByText(/did not accept|not accept/i).first().waitFor({ timeout: 30000 });

  // ── Hugging Face: a sign-in runs out ─────────────────────────────────────
  step('Hugging Face: a sign-in that runs out says so and offers a new one');
  hf.expiresIn = 8;
  const [popup2] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Sign in with Hugging Face' }).click()]);
  await page.getByText(`Signed in as ${ACCOUNT}`).waitFor({ timeout: 30000 });
  await popup2.waitForEvent('close', { timeout: 10000 }).catch(() => {});
  await page.getByText('Your sign-in expired').waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: 'Sign in again' }).waitFor();
  await shot('expired');
  hf.expiresIn = 28800;
  const [popup3] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Sign in again' }).click()]);
  await page.getByText(`Signed in as ${ACCOUNT}`).waitFor({ timeout: 30000 });
  await popup3.waitForEvent('close', { timeout: 10000 }).catch(() => {});

  // ── GitHub Pages ─────────────────────────────────────────────────────────
  step('GitHub Pages: no token → asks for one; with a token it publishes');
  await page.getByRole('heading', { name: 'GitHub Pages' }).waitFor();
  await page.getByText('Token not set').first().waitFor();
  expectThat(await ghCard().getByRole('button', { name: 'Publish', exact: true }).isDisabled(), 'GitHub publishing should wait for a token.');
  await page.evaluate(() => {
    localStorage.setItem('studio:github', JSON.stringify({ username: 'fakeuser', token: 'ghp_faketoken', authorName: '', authorEmail: '', remoteUrl: '', corsProxy: '' }));
    window.dispatchEvent(new CustomEvent('studio:githubChanged'));
  });
  await expectEventually(async () => (await page.getByText('Token not set').count()) === 0, 'The token set in Settings should be noticed.', 10000);
  await page.locator('#repo-name').fill('publish-model-pages');
  await expectEventually(() => ghCard().getByRole('button', { name: 'Publish', exact: true }).isEnabled(), 'GitHub publishing should open with a token.', 60000);
  await ghCard().getByRole('button', { name: 'Publish', exact: true }).click();
  await page.locator('a[href*="github.io"]').first().waitFor({ timeout: 60000 });
  const repo = gh.repos.get('publish-model-pages');
  expectThat(!!repo && repo.files.has('index.html') && repo.files.has('.nojekyll') && repo.files.has('model/model.json'), `The repository should hold the site and .nojekyll: ${repo && [...repo.files.keys()].join(', ')}`);
  expectThat(gh.pages.has('publish-model-pages'), 'GitHub Pages should have been switched on.');
  expectThat(repo.commits.length === 1 && repo.commits[0].parents[0] === 'head0', 'One commit on top of the repository\'s first.');
  expectThat(gh.tokens.size === 1, 'Every GitHub request should carry the one token.');
  await shot('github');

  step('GitHub Pages: switch it off');
  await page.getByRole('button', { name: 'Switch Pages off' }).click();
  await expectEventually(() => !gh.pages.has('publish-model-pages'), 'Pages should be switched off.');
  await expectEventually(async () => (await page.getByRole('button', { name: 'Switch Pages off' }).count()) === 0, 'GitHub should no longer be recorded as live.');

  step('GitHub, then Streamlit Community Cloud: the app is pushed, and the rest is said step by step');
  const streamlitCard = page.getByRole('group', { name: 'GitHub, then Streamlit Community Cloud' });
  await expectEventually(() => streamlitCard.getByRole('button', { name: 'Push to GitHub' }).isEnabled(), 'Pushing the Streamlit app should open with a token and a build.', 120000);
  await streamlitCard.getByRole('button', { name: 'Push to GitHub' }).click();
  await streamlitCard.getByText(/Paste GitHub URL/).waitFor({ timeout: 60000 });
  const streamlitRepo = gh.repos.get('second-release-streamlit');
  expectThat(!!streamlitRepo && streamlitRepo.files.has('streamlit_app.py') && streamlitRepo.files.has('requirements.txt') && streamlitRepo.files.has('dlway_runtime.py'), `The repository should hold the Streamlit app. It holds ${streamlitRepo && [...streamlitRepo.files.keys()].join(', ')}`);
  expectThat(!streamlitRepo.files.has('.nojekyll') && !gh.pages.has('second-release-streamlit'), 'A Python app is not a Pages site.');
  expectThat((await streamlitCard.innerText()).includes('https://github.com/fakeuser/second-release-streamlit/blob/main/streamlit_app.py'), 'The page should give the URL to paste into Streamlit.');
  expectThat(await streamlitCard.getByRole('link', { name: /share\.streamlit\.io/ }).getAttribute('href') === 'https://share.streamlit.io/', "The page should link to Streamlit's own deploy page.");
  await shot('streamlit-cloud');

  // ── The rules of the whole thing ─────────────────────────────────────────
  step('no credential reached the Studio\'s own server');
  expectThat(leaked.length === 0, `A credential of Hugging Face or GitHub reached the Studio's own server: ${leaked.join(', ')}`);
  console.log(`  Hugging Face requests: ${hf.log.length}; GitHub requests: ${gh.log.length}`);

  console.log('Publishing: sign in with a popup (code + PKCE, right scopes, no secret, popup closes, no code left in the address) → static Space created and filled → share card (link, QR, embed with the address, social card) → a second release replaces the first and keeps exactly its files → rollback → a refused delete points to the settings page, nothing is lost → a read-only token and a bogus token are named → a sign-in that runs out says so and offers another → GitHub Pages: a repository with the site and .nojekyll, Pages on, then off → no credential reached the Studio\'s server.');
  console.log('Page errors: ' + JSON.stringify(failures));
  if (failures.length) throw new Error(failures.join('\n'));
} catch (error) {
  console.log((await page.locator('body').innerText().catch(() => '')).slice(-3500));
  console.log('Hugging Face log: ' + hf.log.join(' | '));
  console.log('GitHub log: ' + gh.log.join(' | '));
  await shot('failure').catch(() => {});
  throw error;
} finally {
  await browser.close();
}

/** Waits for something the fake services will have done, a moment after the page says it is done. */
async function expectEventually(check, message, timeout = 60000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (await check()) return;
    await page.waitForTimeout(250);
  }
  throw new Error(message);
}
