// Local browser smoke test: signing in with Hugging Face from the Data Hub's Add data wizard. Hugging Face is FAKED (see scripts/deploy-publish-smoke.mjs for the
// same fake in full); nothing is sent to the real service.
//
// One connection serves the whole Studio, so a sign-in made here is what the wizard's searches use, and signing out in the wizard returns it to public datasets.
//
//   node scripts/datahub-hf-signin-smoke.mjs
import { openSmoke } from './smoke-helpers.mjs';

const ACCOUNT = 'fakeuser';
const cors = origin => ({ 'access-control-allow-origin': origin || '*', 'access-control-allow-headers': 'authorization, content-type, accept', 'access-control-allow-methods': 'GET, POST, OPTIONS' });
const seen = [];
const smoke = await openSmoke({ prefix: 'datahub-hf-signin', signedIn: true });
const { page, expectThat } = smoke;
const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: cors(route.request().headers().origin), body: JSON.stringify(body) });
await smoke.context.route(/^https:\/\/huggingface\.co\//, async route => {
  const request = route.request();
  const url = new URL(request.url());
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(request.headers().origin) });
  const authorization = request.headers().authorization ?? '';
  if (url.pathname === '/oauth/authorize') {
    const back = new URL(url.searchParams.get('redirect_uri'));
    back.searchParams.set('code', 'fake-code');
    back.searchParams.set('state', url.searchParams.get('state'));
    return route.fulfill({ status: 302, headers: { location: back.href } });
  }
  if (url.pathname === '/.well-known/openid-configuration') return json(route, { authorization_endpoint: 'https://huggingface.co/oauth/authorize', token_endpoint: 'https://huggingface.co/oauth/token', userinfo_endpoint: 'https://huggingface.co/oauth/userinfo' });
  if (url.pathname === '/oauth/token') return json(route, { access_token: 'hf_oauth_fake', expires_in: 28800, id_token: 'x', scope: 'openid profile contribute-repos', token_type: 'Bearer' });
  if (url.pathname === '/oauth/userinfo') return json(route, { sub: '1', preferred_username: ACCOUNT, name: 'Fake User', picture: '' });
  if (url.pathname === '/api/whoami-v2') return authorization === 'Bearer hf_oauth_fake' ? json(route, { name: ACCOUNT, auth: { type: 'oauth' } }) : json(route, { error: 'no' }, 401);
  if (url.pathname === '/api/datasets') {
    seen.push(authorization);
    return json(route, [{ id: 'fake-org/sentiment', downloads: 1200, likes: 5, private: false, gated: false, lastModified: '2026-09-01T00:00:00Z', tags: [] }]);
  }
  return json(route, { error: `The fake does not know ${url.pathname}` }, 404);
});

await smoke.run(async () => {
  await smoke.goto();
  await smoke.newEmptyProject();
  await page.getByRole('button', { name: 'Data Hub', exact: true }).click({ timeout: 60000 });
  await page.getByRole('button', { name: /Add data/ }).first().click({ timeout: 60000 });
  await page.getByRole('button', { name: /^HF\s*Hugging Face/ }).click();
  await page.getByRole('heading', { name: 'Add from Hugging Face' }).waitFor({ timeout: 30000 });

  console.log('· the wizard starts with public datasets only and offers the sign-in');
  await page.getByRole('button', { name: /no token/ }).click();
  expectThat(await page.getByRole('button', { name: 'Sign in with Hugging Face' }).count() === 1, 'The sign-in should be offered next to the token (is NEXT_PUBLIC_HF_OAUTH_CLIENT_ID set for this server?).');
  await page.getByLabel('Search Hugging Face datasets').or(page.locator('#hf-search')).fill('sentiment');
  await page.keyboard.press('Enter');
  await page.getByText('fake-org/sentiment').waitFor({ timeout: 30000 });
  expectThat(seen[0] === '', `Before signing in the search should carry no credential, got "${seen[0]}"`);

  console.log('· sign in: the popup, and the wizard follows it');
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Sign in with Hugging Face' }).click()]);
  await page.getByText(new RegExp(`signed in as\\s*@${ACCOUNT}`)).first().waitFor({ timeout: 30000 });
  await popup.waitForEvent('close', { timeout: 10000 }).catch(() => {});
  await page.getByText(`@${ACCOUNT}`).first().waitFor();
  await smoke.shot('signed-in');

  console.log('· the next search carries the sign-in');
  await page.locator('#hf-search').fill('sentiment again');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.body.innerText.includes('fake-org/sentiment'));
  await expectEventually(() => seen.length >= 2 && seen.at(-1) === 'Bearer hf_oauth_fake', `The search after signing in should send the sign-in's token, got ${JSON.stringify(seen)}`);

  console.log('· sign out returns to public datasets');
  // The panel that opened for the sign-in may still be open: the chip toggles it.
  if (await page.getByRole('button', { name: 'Sign out' }).count() === 0) await page.getByRole('button', { name: /signed in as/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: /no token/ }).waitFor({ timeout: 10000 });
  await smoke.shot('signed-out');
  console.log('Data Hub: public search with no credential → sign in through the popup → the wizard shows the account → the next search sends the sign-in → sign out.');
  console.log('Page errors: ' + JSON.stringify(smoke.failures));
  if (smoke.failures.length) throw new Error(smoke.failures.join('\n'));

  async function expectEventually(check, message, timeout = 20000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      if (await check()) return;
      await page.waitForTimeout(250);
    }
    throw new Error(message);
  }
}, { dumpPage: true });
