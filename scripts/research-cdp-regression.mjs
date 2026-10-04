// Run only in a disposable, already-open QA project with a completed Research run.
// Uses existing measured results and credentials; makes no paid provider calls.
import fs from 'node:fs/promises';
import path from 'node:path';

export default async function researchCdpRegression(page, { artifactDir, shot }) {
  const project = process.env.RESEARCH_QA_PROJECT;
  if (!project) throw new Error('Set RESEARCH_QA_PROJECT to the exact name of the disposable open QA project.');
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  if (!(await page.getByText(project, { exact: true }).first().isVisible())) throw new Error('The requested QA project is not open.');
  const idle = async () => page.getByRole('button', { name: 'Cancel', exact: true }).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  await page.getByRole('button', { name: 'Provider settings', exact: true }).click();
  await page.getByRole('heading', { name: 'Copilot Provider', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await page.getByRole('button', { name: 'Results', exact: true }).click();
  const figure = page.locator('main:visible input[type=checkbox]').first();
  if (await figure.count()) {
    const included = await figure.isChecked();
    await figure.click();
    await page.waitForFunction(expected => document.querySelector('main input[type=checkbox]')?.checked === expected, !included);
    await idle();
    try {
      await page.reload();
      await page.getByRole('button', { name: 'Research', exact: true }).click();
      await page.getByRole('button', { name: 'Results', exact: true }).click();
      if (await figure.isChecked() === included) throw new Error('Figure inclusion did not persist through reload.');
    } finally {
      if (await figure.isChecked() !== included) {
        await figure.click();
        await page.waitForFunction(expected => document.querySelector('main input[type=checkbox]')?.checked === expected, included);
        await idle();
      }
    }
  }
  const card = page.locator('main:visible > section > article').filter({ hasText: /· completed/ }).first();
  await card.waitFor();
  const manifestPath = path.join(artifactDir, 'measured-run.json');
  const downloading = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Export run', exact: true }).click();
  await (await downloading).saveAs(manifestPath);
  const run = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (run.status !== 'completed' || !run.predictions.length || run.checks.some(check => !check.passed)) throw new Error('The exported run lacks complete evaluated results.');
  await page.getByRole('button', { name: 'Generate & run', exact: true }).click();
  await page.getByLabel('Import completed run.json', { exact: true }).setInputFiles(manifestPath);
  await page.locator('main:visible [role=alert]').filter({ hasText: /Completed runs are immutable|different specification/ }).waitFor();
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
  await page.getByRole('button', { name: 'Results', exact: true }).click();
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
  await page.getByRole('button', { name: 'Results', exact: true }).click();
  console.log('Shared settings navigation, persisted inclusion, run-import guards, Code, late Builder restoration, measured charts and PNG export passed.');
  console.log('Measured run: ' + run.id);
}
