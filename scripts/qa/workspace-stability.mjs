import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { build } from "esbuild";
const base = process.env.BASE ?? "http://127.0.0.1:3010";
const moduleName = process.env.QA_PLAYWRIGHT_MODULE ?? "playwright";
const { chromium, firefox } = await import(path.isAbsolute(moduleName) ? pathToFileURL(moduleName).href : moduleName);
const scratch = await mkdtemp(path.join(tmpdir(), "dlway-workspace-qa-"));
await build({ entryPoints: [fileURLToPath(new URL("./workspace-stability-entry.ts", import.meta.url))], bundle: true, format: "iife", platform: "browser", outfile: path.join(scratch, "runtime.js"), define: { "process.env": "{}", "process.browser": "true", "process.env.NODE_ENV": '\"test\"' }, tsconfig: path.resolve("tsconfig.json"), logLevel: "warning" });
const runtime = await readFile(path.join(scratch, "runtime.js"), "utf8");
try {
    for (const [name, type] of Object.entries({ chromium, firefox })) {
        const browser = await type.launch({ headless: true, ...(name === 'chromium' ? { ...(process.env.QA_CHROMIUM ? { executablePath: process.env.QA_CHROMIUM } : {}), args: ['--no-sandbox'] } : {}) });
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        page.on("pageerror", (error) => console.error(name, "page error:", error.message));
        await ctx.route('**/__session-qa', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Isolated workspace QA</title><script src="/__session-runtime.js"></script>' }));
        await ctx.route('**/__session-runtime.js', r => r.fulfill({ contentType: 'application/javascript', body: runtime }));
        await page.goto(`${base}/__session-qa`);
        await page.waitForFunction(() => window.qa);
        const result = await page.evaluate(async () => {
            const { projects: p, useDatasetStore: ds, storage, legacyStorage, assertDatasetAvailable, bindPrepFlowProject: bind, usePrepFlowStore: prep, useAccountStore: auth } = window.qa;
            const out = [];
            const check = (name, ok, detail = '') => { out.push({ name, ok, detail }); if (!ok)
                throw new Error(name + ': ' + detail); };
            await p.initProjectStore();
            p.ensureProject('a', 'A');
            p.ensureProject('b', 'B');
            p.setActiveProjectId('a');
            await ds.getState().load('a');
            check('Browser-only project is available', p.getActiveProject()?.id === 'a');
            const stored = await storage.putBlob('a', new File(['x,y\n1,2\n3,4\n'], 'X.csv'));
            check('OPFS file readable', await (await storage.getBlobByHash('a', stored.hash)).text() === 'x,y\n1,2\n3,4\n');
            const dataset = await ds.getState().addDataset({ name: 'X.csv', kind: 'tabular', origin: 'data_hub', initialVersion: { createdBy: 'import', assets: [{ treeId: '', path: 'X.csv', parentPath: '', name: 'X.csv', nameLower: 'x.csv', kind: 'file', role: 'primary', formatId: 'csv', blob: { hash: stored.hash, size: stored.size }, addedAt: Date.now() }], primaryAssetPath: 'X.csv', stats: { fileCount: 1, totalBytes: stored.size, rowCount: 2, columnCount: 2 } } });
            await assertDatasetAvailable('a', dataset.id, dataset.currentVersionId);
            check('Present dataset passes preflight', true);
            let close = bind('a');
            prep.getState().attachDataset(dataset.id, 'X.csv');
            const graphId = prep.getState().graph.id;
            prep.getState().setAvailableDatasets([]);
            prep.getState().reconcileSourceNodes();
            check('Missing input preserves workflow', prep.getState().graph.nodes.length === 1);
            close();
            p.setActiveProjectId('b');
            close = bind('b');
            check('Project switch clears old graph and cached results', prep.getState().graph === null && Object.keys(prep.getState().nodeResults).length === 0);
            prep.getState().attachDataset('Y', 'Y.csv');
            close();
            p.setActiveProjectId('a');
            close = bind('a');
            check('Switch back restores owning workflow', prep.getState().graph.id === graphId && prep.getState().attachedDatasetIds[0] === dataset.id);
            close();
            await ds.getState().load('a');
            await ds.getState().trashDataset(dataset.id);
            let denied = false;
            try {
                await assertDatasetAvailable('a', dataset.id, dataset.currentVersionId);
            }
            catch {
                denied = true;
            }
            check('Trashed dataset blocks training', denied);
            await ds.getState().restoreDataset(dataset.id);
            const root = await navigator.storage.getDirectory();
            const blobs = await (await (await (await root.getDirectoryHandle('dlway')).getDirectoryHandle('projects')).getDirectoryHandle('a')).getDirectoryHandle('blobs');
            await blobs.removeEntry(stored.opfsKey);
            denied = false;
            try {
                await assertDatasetAvailable('a', dataset.id, dataset.currentVersionId);
            }
            catch (e) {
                denied = /unavailable|missing/.test(e.message);
            }
            check('Deleted file blocks cached-row training', denied);
            await p.flushPendingProjectWrites();
            check('Project data saved to IndexedDB', true);
            const original = window.fetch;
            const jwt = 'x.' + btoa(JSON.stringify({ sub: 'qa', email: 'qa@example.invalid', name: 'QA', exp: Date.now() / 1000 + 900 })) + '.x';
            let network = 'ok';
            window.fetch = async (url) => { if (network === 'offline')
                throw new TypeError('Network unavailable'); return new Response(JSON.stringify(network === 'signed-out' ? { error: 'Expired' } : { accessToken: jwt, expiresAt: Date.now() + 900000 }), { status: network === 'signed-out' ? 401 : 200 }); };
            await auth.getState().rehydrate();
            check('Verified session authenticates', auth.getState().sessionStatus === 'authenticated');
            network = 'offline';
            await auth.getState().rehydrate();
            check('Network loss keeps identity without claiming logout', auth.getState().user?.id === 'qa' && auth.getState().sessionStatus === 'unavailable');
            network = 'ok';
            await auth.getState().rehydrate();
            check('Session recovers after reconnect', auth.getState().sessionStatus === 'authenticated');
            network = 'signed-out';
            await auth.getState().rehydrate();
            check('401 definitively clears session', auth.getState().sessionStatus === 'unauthenticated' && auth.getState().user === null);
            window.fetch = original;
            return out;
        });
        console.log(name, JSON.stringify(result, null, 2));
        await page.reload();
        await page.waitForFunction(() => window.qa);
        const restored = await page.evaluate(async () => {
            await window.qa.projects.initProjectStore();
            const close = window.qa.bindPrepFlowProject('a');
            const graph = window.qa.usePrepFlowStore.getState().graph;
            const ok = graph?.nodes.length === 1 && window.qa.projects.getActiveProjectId() === 'a';
            close();
            return ok;
        });
        if (!restored)
            throw new Error(`${name}: project and graph did not survive page reload`);
        console.log(name, 'PASS: project and workflow survive reload');
        await page.evaluate(() => { window.qa.mountGate(); });
        await page.waitForTimeout(50);
        if (await page.getByLabel('Workspace draft').count())
            throw new Error('Unverified workspace was mounted');
        await page.evaluate(() => window.qa.useAccountStore.setState({ sessionStatus: 'authenticated' }));
        await page.getByLabel('Workspace draft').fill('keep my draft');
        await page.evaluate(() => window.qa.useAccountStore.setState({ sessionStatus: 'unavailable' }));
        await page.getByRole('heading', { name: 'Connection interrupted' }).waitFor();
        if (await page.getByLabel('Workspace draft').isVisible())
            throw new Error('Unverified workspace remained interactive');
        await page.evaluate(() => window.qa.useAccountStore.setState({ sessionStatus: 'authenticated' }));
        if (await page.getByLabel('Workspace draft').inputValue() !== 'keep my draft')
            throw new Error('Connection retry discarded the workspace draft');
        console.log(name, 'PASS: auth gate blocks unverified access and preserves drafts during recovery');
        await page.evaluate(() => {
            window.qa.useAccountStore.setState({ user: { id: 'qa', name: 'QA', email: 'qa@example.invalid' }, profile: null, profileError: null, rehydrated: true });
            window.qa.mountAccount();
        });
        await page.getByText('Loading your account…', { exact: true }).waitFor();
        if (await page.getByText('You are not signed in', { exact: true }).count()) throw new Error('Slow profile request falsely reported sign-out');
        await page.evaluate(() => window.qa.useAccountStore.setState({ profileError: 'Network unavailable' }));
        await page.getByRole('button', { name: 'Retry account details' }).waitFor();
        if (await page.getByText('You are not signed in', { exact: true }).count()) throw new Error('Failed profile request falsely reported sign-out');
        console.log(name, 'PASS: slow or failed profile loading never reports a false logout');
        await browser.close();
    }
}
finally {
    await rm(scratch, { recursive: true, force: true });
}
