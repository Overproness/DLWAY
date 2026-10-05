// Run only in a disposable, already-open QA project with a completed Research run.
// Uses existing measured results and credentials; makes no paid provider calls.
import fs from 'node:fs/promises';
import path from 'node:path';

export default async function researchCdpRegression(page, { artifactDir, shot }) {
  const project = process.env.RESEARCH_QA_PROJECT;
  if (!project) throw new Error('Set RESEARCH_QA_PROJECT to the exact name of the disposable open QA project.');
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  if (!(await page.getByText(project, { exact: true }).first().isVisible())) throw new Error('The requested QA project is not open.');
  const research = page.locator('main[aria-label="Research"]');
  const stage = name => page.getByRole('navigation', { name: 'Research stages' }).getByRole('button', { name, exact: true });
  const idle = async () => page.getByRole('button', { name: 'Cancel', exact: true }).waitFor({ state: 'detached' });
  // The most recently changed session opens by default. RESEARCH_QA_SESSION picks another one: a
  // pattern over its menu entry (title, state, source count), e.g. "Acceptance.*Results ready".
  if (process.env.RESEARCH_QA_SESSION) {
    await page.getByRole('button', { name: /^Research session:/ }).click();
    await page.getByRole('menuitem').filter({ hasText: new RegExp(process.env.RESEARCH_QA_SESSION) }).first().click();
  }
  await stage('Sources').click();
  await page.getByRole('button', { name: 'Provider settings', exact: true }).click();
  await page.getByRole('heading', { name: 'Copilot Provider', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await stage('Results').click();
  const figure = research.getByRole('switch', { name: /^Include / }).first();
  if (await figure.count()) {
    const included = await figure.isChecked();
    await figure.click();
    await figure.and(page.locator(`[aria-checked="${!included}"]`)).waitFor();
    await idle();
    try {
      // The change made this session the most recent one, so it is the one that reopens.
      await page.reload();
      await page.getByRole('button', { name: 'Research', exact: true }).click();
      await stage('Results').click();
      if (await figure.isChecked() === included) throw new Error('Figure inclusion did not persist through reload.');
    } finally {
      if (await figure.isChecked() !== included) {
        await figure.click();
        await figure.and(page.locator(`[aria-checked="${included}"]`)).waitFor();
        await idle();
      }
    }
  }
  const completed = page.getByRole('navigation', { name: 'Runs' }).getByRole('button', { name: /Completed$/ });
  const card = page.getByRole('article', { name: /^Run run-/ });
  for (let index = 0; ; index++) {
    if (index >= await completed.count()) throw new Error('This session has no completed run that was produced in this project.');
    await completed.nth(index).click();
    await card.getByText('Completed', { exact: true }).waitFor();
    // A run restored from an archive keeps the Dashboard page named after the run it was exported as.
    if (!(await card.getByText('imported', { exact: true }).count())) break;
  }
  const manifestPath = path.join(artifactDir, 'measured-run.json');
  const downloading = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Export run', exact: true }).click();
  await (await downloading).saveAs(manifestPath);
  const run = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (run.status !== 'completed' || !run.predictions.length || run.checks.some(check => !check.passed)) throw new Error('The exported run lacks complete evaluated results.');
  await stage('Generate & run').click();
  await page.getByLabel('Import completed run.json', { exact: true }).setInputFiles(manifestPath);
  await page.getByRole('alert').filter({ hasText: /Completed runs are immutable|different specification/ }).waitFor();
  await page.getByRole('button', { name: 'Open Code', exact: true }).click();
  await page.locator('.monaco-editor:visible').first().waitFor();
  // Reload before first opening Builder: it must restore a graph published earlier.
  await page.reload();
  await page.getByRole('button', { name: 'Model Builder', exact: true }).click();
  await page.getByText(/Pinned Research architecture · source code is authoritative/).waitFor();
  await page.locator('.react-flow__node').first().waitFor();
  if (!(await page.getByRole('button', { name: 'Generate Code', exact: true }).isDisabled())) throw new Error('Pinned Builder generation should be disabled.');
  await shot('pinned-builder');
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await stage('Results').click();
  await page.getByRole('button', { name: 'Open Dashboard', exact: true }).click();
  const tab = page.getByTitle('Double-click to rename · right-click to set as a drill-through target', { exact: true }).filter({ hasText: run.id.slice(-8) });
  await tab.click();
  const charts = page.locator('iframe[title="D3 Visualization"]');
  await charts.first().waitFor();
  for (const iframe of await charts.all()) {
    const frame = await iframe.elementHandle().then(element => element.contentFrame());
    await frame.locator('#chart g').first().waitFor();
    if ((await frame.locator('body').innerText()).includes('Error:')) throw new Error('A measured chart failed to render.');
  }
  const png = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export PNG', exact: true }).click();
  await (await png).saveAs(path.join(artifactDir, 'dashboard.png'));
  await shot('dashboard');
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await stage('Results').click();
  console.log('Shared settings navigation, persisted inclusion, run-import guards, Code, late Builder restoration, measured charts and PNG export passed.');
  console.log('Measured run: ' + run.id);
}
