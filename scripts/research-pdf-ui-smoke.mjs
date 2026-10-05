// Local browser smoke test. Login/provider responses are mocked; no real credentials are used.
import { chromium } from '../.research-validation/browser/node_modules/playwright/index.mjs';
const browser = await chromium.launch({ executablePath: process.env.RESEARCH_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await context.addCookies([{ name: 'dlway_refresh', value: 'local-ui-test', domain: 'localhost', path: '/' }]);
const page = await context.newPage();
await page.addInitScript(() => { if (window.top !== window) return; localStorage.setItem('studio:ai:v2', JSON.stringify({version:2,profiles:[{id:'test',name:'Mock conformance',provider:'openai',endpoint:'https://api.openai.com/v1',model:'mock-only',credentialRef:'test',rememberKey:true,testedAt:null}],activeProfileId:'test',preferences:{maxTokens:1024},research:{inheritCopilot:true,maxRequests:60,maxTokens:250000,shareImages:false}})); localStorage.setItem('studio:credential:test','mock-only-key'); window.showDirectoryPicker = async () => { throw new DOMException('Test uses browser storage', 'AbortError'); }; });
await page.route('**/api/auth/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: 'local-ui-test', email: 'test@example.invalid', name: 'Local Test' }, authenticated: true, accessToken: 'test.' + Buffer.from(JSON.stringify({sub:'local-ui-test',email:'test@example.invalid',name:'Local Test',plan:'free',exp:Math.floor(Date.now()/1000)+900})).toString('base64url') + '.mock', expiresAt: Date.now()+900000 }) }));
let primaryDocumentId;
await page.route('**/api/studio/research/task', async route => {
  const request=route.request().postDataJSON(),chunks=request.chunks;
  const find=phrase=>{const chunk=chunks.find(c=>c.text.includes(phrase));if(!chunk)throw new Error('Mock fixture lacks source span: '+phrase);const start=chunk.start+chunk.text.indexOf(phrase);return {documentId:chunk.documentId,documentHash:chunk.documentHash,page:chunk.page,blockId:chunk.blockId,start,end:start+phrase.length,quote:phrase,method:chunk.method};};
  primaryDocumentId ??= chunks[0].documentId;
  const supplement=chunks[0].documentId!==primaryDocumentId;
  const data={title:'A small reproducible classifier',authors:[],experiments:[],facts:[],figures:[],diagnostics:[]};
  const exp={id:'classifier',title:'Acceptance MLP',task:'tabular_classification',inputShape:[4],layout:'NC',outputId:'head',output:'logits',operations:[],datasetName:'acceptance-tabular-v1',datasetVersion:'1',protocol:'Seeded 60/20/20',preprocessing:'Fit standardization on train only'};
  if(request.stage==='inventory'&&!supplement)data.experiments=[{...exp,inputShape:[],outputId:''}];
  if(request.stage==='architecture'&&!supplement){
    exp.operations=[{id:'hidden',kind:'dense',inputs:['input'],params:[{name:'units',valueJson:'8'},{name:'bias',valueJson:'true'}],evidence:[find('Layer hidden is dense with eight units')]},{id:'activation',kind:'relu',inputs:['hidden'],params:[],evidence:[find('Layer activation is ReLU')]},{id:'head',kind:'dense',inputs:['activation'],params:[{name:'units',valueJson:'3'},{name:'bias',valueJson:'true'}],evidence:[find('Layer head is dense with three units')]}];data.experiments=[exp];
  }
  if(request.stage==='training')data.facts=[{experimentId:'classifier',path:'learningRate',valueJson:supplement?'0.002':'0.001',unit:'',evidence:[find('learning rate '+(supplement?'0.002':'0.001'))]}];
  if(request.stage==='figures'&&!supplement)for(const [id,title,kind,name,unit,split] of [['1','Learning curves','learning_curve','loss','value','train'],['2','Confusion matrix','confusion_matrix','accuracy','fraction','test'],['3','Method comparison','method_comparison','accuracy','fraction','test'],['4','Ablation','ablation','accuracy','fraction','test']])data.figures.push({id:'figure-'+id,label:'Figure '+id,panel:'',title,caption:chunks.find(c=>c.text.startsWith('Figure '+id+'.'))?.text??title,evidence:[find('Figure '+id+'.')],kind,experimentIds:['classifier'],metric:{name,unit,split,averaging:'none',direction:name==='loss'?'lower':'higher',definition:'Explicit fixture definition'},xLabel:kind==='learning_curve'?'Epoch':'Class/method',yLabel:name,normalization:'none',supported:kind!=='ablation',included:true,diagnostic:kind==='ablation'?'No ablation observations supplied.':null,reported:[]});
  await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({requestId:request.requestId,data,provider:'openai',model:'mock-only',usage:{inputTokens:100,outputTokens:100,costUsd:null},providerRequests:1,durationMs:1})});
});
await page.route('**/api/user/me', route => route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:'local-ui-test',name:'Local Test',email:'test@example.invalid',plan:'free'})}));
const failures = [];
page.on('pageerror', error => failures.push(error.message));
page.on('console', message => { if(message.type() === 'error') console.log('Browser console: '+message.text()); });
page.on('requestfailed', request => console.log('Request failed: '+request.url()+' '+request.failure()?.errorText));
// The Research view's own region and its stage rail; other Studio views stay mounted beside it.
const research = page.locator('main[aria-label="Research"]');
const stage = name => page.getByRole('navigation', { name: 'Research stages' }).getByRole('button', { name, exact: true });
try {
  await page.goto(process.env.RESEARCH_TEST_URL ?? 'http://localhost:3000/studio');
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('button', { name: 'From research papers', exact: true }).click();
  await page.getByRole('heading', { name: 'Research', exact: true }).waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'New research', exact: true }).click();
  await page.getByLabel('Choose PDFs', { exact: true }).setInputFiles(['public/samples/research/acceptance-main.pdf','public/samples/research/acceptance-supplement.pdf','public/samples/research/acceptance-textless.pdf']);
  await page.getByLabel('Role of acceptance-textless.pdf').waitFor({timeout:15000});
  await page.getByLabel('Include acceptance-textless.pdf').uncheck();
  // The supplement is assigned before the primary on purpose: it must still be linked to it.
  await page.getByLabel('Role of acceptance-supplement.pdf').selectOption('supplement');
  await page.getByLabel('Role of acceptance-main.pdf').selectOption('primary');
  await page.getByRole('button',{name:'Analyze sources',exact:true}).click();
  await stage('Review').click({timeout:60000});
  await research.getByText('1 unresolved conflict',{exact:true}).waitFor({timeout:60000});
  const conflict=page.locator('article').filter({has:page.locator('strong').filter({hasText:'learningRate'})});
  await conflict.getByRole('button',{name:'Evidence',exact:true}).first().click();
  const reader=page.getByRole('complementary',{name:'Source evidence'});
  await reader.getByRole('tab',{name:'Original PDF page',exact:true}).click();
  await reader.getByText('The highlighted line on this page contains the cited quote.',{exact:true}).waitFor({timeout:30000});
  await reader.getByLabel('Source PDF page 1',{exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({path:'.research-validation/research-evidence.png'});
  await reader.getByRole('button',{name:'Close',exact:true}).click();
  await conflict.getByRole('button',{name:'Use value',exact:true}).last().click();
  await research.getByText('0 unresolved conflicts',{exact:true}).waitFor();
  await page.getByLabel('Target', { exact: true }).selectOption('tfjs');
  await stage('Configuration').click();
  await page.getByLabel('Learning rate', { exact: true }).fill('0.007');
  await page.getByLabel('Optimizer', { exact: true }).selectOption('sgd');
  await page.getByRole('button', { name: 'Apply configuration and regenerate', exact: true }).click();
  await page.getByRole('heading', { name: 'Edited file conflicts', exact: true }).waitFor({ timeout: 30000 });
  // Empty-project README has an explicit conflict; review replacement instead of silently overwriting.
  for (const decision of await page.getByRole('radiogroup', { name: /^Decision for / }).all()) await decision.getByRole('radio', { name: 'Replace with generated file', exact: true }).click();
  await page.getByRole('button', { name: 'Save reviewed files', exact: true }).click();
  await page.getByRole('button', { name: 'Run smoke', exact: true }).waitFor({ timeout: 30000 });
  await page.reload();
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await stage('Configuration').click();
  await page.getByLabel('Learning rate', { exact: true }).waitFor();
  if (await page.getByLabel('Learning rate', { exact: true }).inputValue() !== '0.007') throw new Error('Applied learning rate was not restored.');
  if (await page.getByLabel('Optimizer', { exact: true }).inputValue() !== 'sgd') throw new Error('Applied optimizer was not restored.');
  await stage('Generate & run').click();
  await page.getByRole('button', { name: 'Run smoke', exact: true }).click();
  await page.getByRole('heading', { name: 'Measured results', exact: true }).waitFor({ timeout: 60000 });
  await page.getByRole('article', { name: /^Run run-/ }).getByText('Completed', { exact: true }).waitFor();
  if (!(await research.innerText()).includes('accuracy')) throw new Error('Real smoke run results were not displayed.');
  await page.getByText('Validation and frozen configuration', { exact: true }).click();
  if(!(await research.innerText()).includes('"learningRate": 0.007')) throw new Error('The runner did not record the applied configuration.');
  await page.screenshot({ path: '.research-validation/research-results.png' });
  await page.getByRole('button', { name: 'Open Dashboard', exact: true }).click();
  await page.locator('iframe[title="D3 Visualization"]').first().waitFor();
  for (const frame of page.frames().filter(frame => frame !== page.mainFrame())) {
    await frame.locator('#chart g').first().waitFor({ timeout: 30000 });
    if ((await frame.locator('body').innerText()).includes('Error:')) throw new Error('A chart reported a rendering error.');
  }
  await page.screenshot({ path: '.research-validation/research-dashboard.png' });
  console.log('Research real PDF ingestion + conflict/evidence review → configuration edits → durable reload → generation → real worker training → rendered Dashboard publication passed.');
  console.log('Page errors: ' + JSON.stringify(failures));
  if (failures.length) throw new Error(failures.join('\n'));
} catch (error) {
  console.log((await page.locator('body').innerText()).slice(-9000));
  await page.screenshot({ path: '.research-validation/research-failure.png' });
  throw error;
} finally { await browser.close(); }
