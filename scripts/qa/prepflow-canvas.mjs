// PrepFlow canvas performance and input selection. Use PREPFLOW_BASELINE=1 to capture the previous behavior.
import { open, closeBrowser, projectWithCsv, churn } from './harness.mjs';
const baseline = process.env.PREPFLOW_BASELINE === '1';
const ctx = await open('prepflow-canvas', { width: 1366, height: 768 });
const { page, check } = ctx;
await page.addInitScript(() => {
  const OriginalWorker = window.Worker;
  window.__prepWorkers = [];
  window.Worker = class extends OriginalWorker {
    constructor(url, options) { super(url, options); window.__prepWorkers.push(String(url)); }
  };
});
try {
  const table = await churn();
  await projectWithCsv(page, table.csv);
  await page.locator('aside button[aria-label^="PrepFlow"]').click();
  const source = page.locator('.react-flow__node').filter({ has: page.getByRole('button', { name: 'Add step after this', exact: true }) }).first();
  await source.getByText(/7,043 rows/).waitFor({timeout:120000});
  await page.waitForTimeout(500);
  const initial = await source.evaluate(el=>{const b=el.getBoundingClientRect(), c=el.closest('.react-flow').getBoundingClientRect();return {dx:Math.abs(b.x+b.width/2-c.x-c.width/2),dy:Math.abs(b.y+b.height/2-c.y-c.height/2)};});
  console.log('METRIC initial center',JSON.stringify(initial));
  if(!baseline) {
    check('the canvas starts centered on the data',initial.dx<5&&initial.dy<5,JSON.stringify(initial));
    check('PrepFlow has no Grid view control',await page.getByRole('button',{name:'Grid',exact:true}).count()===0);
  }
  await source.getByRole('button',{name:'Add step after this',exact:true}).click();
  await page.getByPlaceholder('Search nodes…').fill('Fill missing values with statistics');
  const begin=Date.now();
  await page.getByRole('button',{name:/^Fill missing values with statistics/}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('combobox',{name:'Fill method for TotalCharges',exact:true}).waitFor({timeout:120000});
  console.log('METRIC exact profile ready ms',Date.now()-begin);
  const workers=await page.evaluate(()=>({engine:window.__prepWorkers.filter(u=>u.includes('worker-entry')).length,profiles:window.__prepWorkers.filter(u=>u.includes('inspection-worker')||u.includes('profile-worker')).length}));
  console.log('METRIC workers before execution',JSON.stringify(workers));
  if(!baseline) check('editing the canvas does not boot the heavy processing engine',workers.engine===0);
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const step=page.locator('.react-flow__node').filter({hasText:'Fill missing values with statistics'}).first();
  await page.waitForTimeout(500);
  const before=await page.locator('.react-flow__viewport').getAttribute('style');
  await source.locator('p').filter({hasText:'Source'}).click();
  await page.waitForTimeout(400);
  const after=await page.locator('.react-flow__viewport').getAttribute('style');
  console.log('METRIC camera moves on selection',before!==after);
  if(!baseline) check('ordinary selections leave the camera still',before===after);
  await page.waitForTimeout(2000);
  await page.evaluate(()=>{window.__panTimes=[];window.__panMeasure=true;let last=performance.now();const frame=t=>{if(!window.__panMeasure)return;window.__panTimes.push(t-last);last=t;requestAnimationFrame(frame);};requestAnimationFrame(frame);});
  const box=await page.locator('.react-flow__pane').boundingBox();
  await page.mouse.move(box.x+box.width*0.65,box.y+box.height*0.75);
  await page.mouse.down({button:'middle'});
  await page.mouse.move(box.x+box.width*0.35,box.y+box.height*0.65,{steps:40});
  await page.mouse.up({button:'middle'});
  const frames=await page.evaluate(()=>{window.__panMeasure=false;const a=window.__panTimes.slice(1).sort((a,b)=>a-b);return {n:a.length,p95:a[Math.floor(a.length*.95)],max:a.at(-1)};});
  console.log('METRIC pan frame ms',JSON.stringify(frames));
  if(!baseline) {
    await page.getByPlaceholder('Search nodes…').fill('Change text capitalization');
    await page.getByRole('button',{name:/^Change text capitalization/}).click();
    await dialog.waitFor();
    const picker=dialog.getByRole('combobox',{name:'Input dataset or step',exact:true});
    check('an unconnected step opens an input picker',await picker.isVisible());
    await picker.click();
    await page.getByRole('option',{name:/^Dataset · churn.csv/}).click();
    await dialog.getByRole('button',{name:'All compatible columns',exact:true}).waitFor({timeout:120000});
    check('choosing a dataset shows its columns before Apply',await dialog.getByRole('button',{name:'All compatible columns',exact:true}).isVisible());
    check('the draft input does not create a connection before Apply',await page.locator('.react-flow__edge').count()===1);
    await ctx.shot('input-picker-desktop');
    await page.setViewportSize({width:760,height:900});
    await page.waitForTimeout(300);
    check('input settings fit a narrow viewport',await dialog.evaluate(el=>{const b=el.getBoundingClientRect();return b.x>=0&&b.right<=innerWidth&&b.y>=0&&b.bottom<=innerHeight;}));
    await ctx.shot('input-picker-narrow');
    await page.setViewportSize({width:1366,height:768});
    await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
    await page.getByRole('button',{name:'Discard changes',exact:true}).click();
    check('discarding an input draft leaves the graph unconnected',await page.locator('.react-flow__edge').count()===1);
    await page.locator('.react-flow__node').filter({hasText:'Change text capitalization'}).getByRole('button',{name:'Settings',exact:true}).click();
    await dialog.getByRole('combobox',{name:'Input dataset or step',exact:true}).click();
    await page.getByRole('option',{name:/^Dataset · churn.csv/}).click();
    await dialog.getByRole('button',{name:'All compatible columns',exact:true}).click();
    await dialog.getByRole('combobox',{name:'Target case',exact:true}).click();
    await page.getByRole('option',{name:/lower/i}).click();
    await dialog.getByRole('button',{name:'Apply settings',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
    check('Apply creates the chosen connection',await page.locator('.react-flow__edge').count()===2);
    await page.getByRole('button',{name:'Run flow',exact:true}).click();
    // Finish the deliberately unconfigured first step, then execute an actual worker-based operation.
    await dialog.waitFor();
    await dialog.getByRole('combobox',{name:'Fill method for TotalCharges',exact:true}).click();
    await page.getByRole('option',{name:'Median',exact:true}).click();
    await dialog.getByRole('button',{name:'Apply settings',exact:true}).click();
    await page.getByPlaceholder('Search nodes…').fill('Turn text into weighted features');
    await page.getByRole('button',{name:/^Turn text into weighted features/}).click();
    await dialog.getByRole('combobox',{name:'Input dataset or step',exact:true}).click();
    await page.getByRole('option',{name:/^Dataset · churn.csv/}).click();
    await dialog.getByRole('combobox',{name:'Text column',exact:true}).click();
    await page.getByRole('combobox',{name:'Search text column',exact:true}).fill('Contract');
    await page.getByRole('option',{name:/Contract/}).click();
    await dialog.getByRole('spinbutton',{name:'Max vocabulary size',exact:true}).fill('10');
    await dialog.getByRole('combobox',{name:'Sublinear form',exact:true}).click();
    await page.getByRole('option',{name:'log(1 + tf)',exact:true}).click();
    await dialog.getByRole('combobox',{name:'Row length',exact:true}).click();
    await page.getByRole('option',{name:'As weighted',exact:true}).click();
    await dialog.getByRole('button',{name:'Apply settings',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Run flow',exact:true}).click();
    await page.locator('.react-flow__node').filter({hasText:'Turn text into weighted features'}).getByText('Result available',{exact:true}).waitFor({timeout:120000});
    check('a worker-based step starts its engine on demand and completes',await page.evaluate(()=>window.__prepWorkers.some(url=>url.includes('worker-entry'))));
    check('the canvas has no browser errors',ctx.errors.length===0,ctx.errors.join('\n'));
  }
} catch(error) { check('canvas scenario completes',false,error instanceof Error?error.message:String(error)); await ctx.shot('failure'); }
await ctx.close();
await closeBrowser();
process.exitCode=ctx.results.some(r=>!r.ok)?1:0;
