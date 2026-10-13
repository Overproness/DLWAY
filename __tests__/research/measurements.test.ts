import { describe, it, expect } from 'vitest';
import { figureMeasurements } from '@/lib/research/figures/measurements';
import { mergeResearchWidget, widgetBaseline } from '@/lib/research/figures/widgetMerge';
import { createShelfState, DEFAULT_MARKS, type DashboardWidget } from '@/components/studio/dashboard/types';
import { fixtureSpec } from './fixtures';
import type { ResearchRun } from '@/lib/research/types';
function run(): ResearchRun {
  return { schemaVersion: 1, id: 'run', projectId: 'project', sessionId: 'session', generationId: 'generation', experimentId: 'experiment', specHash: '0'.repeat(64), configHash: '1'.repeat(64), codeHash: '2'.repeat(64), dataHash: '3'.repeat(64), config: {}, mode: 'smoke', runtime: 'fixture', environment: {}, status: 'completed', history: [], metrics: [{ metric: fixtureSpec().figures[1].metric, value: 0.5 }], classes: ['negative','positive'], confusion: [[1,1],[1,1]], predictions: [{ rowId:'a',actual:1,predicted:1,scores:[0.1,0.9] },{rowId:'b',actual:0,predicted:1,scores:[0.2,0.8]},{rowId:'c',actual:1,predicted:0,scores:[0.6,0.4]},{rowId:'d',actual:0,predicted:0,scores:[0.9,0.1]}], artifacts: [], checks: [], startedAt: 1, finishedAt: 2, diagnostic: null };
}
describe('Scientific measurements from full artifacts', () => {
  it('preserves uneven epochs, valid zero and missing observations', () => {
    const data = run();
    data.history=[{epoch:1,split:'train',metric:'loss',unit:'value',value:0},{epoch:5,split:'train',metric:'loss',unit:'value',value:2},{epoch:5,split:'validation',metric:'loss',unit:'value',value:3}];
    const result=figureMeasurements(fixtureSpec().figures[0],data);expect(result.status).toBe('ready');
    if(result.status==='ready')expect(result.rows).toEqual([{epoch:1,train:0,validation:null},{epoch:5,train:2,validation:3}]);
  });
  it('keeps all eleven matrix classes and labels an undefined normalized row',()=>{
    const data=run();data.classes=Array.from({length:11},(_,i)=>'class '+i);data.confusion=data.classes.map(()=>data.classes.map(()=>0));data.confusion[0][10]=4;
    const result=figureMeasurements({...fixtureSpec().figures[1],normalization:'row'},data);
    expect(result.status).toBe('ready');if(result.status==='ready'){expect(result.measures).toHaveLength(11);expect(result.rows[1].class_10).toBeNull();expect(result.rows[0].class_10).toBe(1);expect(result.domain).toEqual([0,1]);}
  });
  it('computes tied threshold ROC and noninterpolated AP with a declared positive class',()=>{
    const figure={...fixtureSpec().figures[1],positiveClass:'positive'};
    const roc=figureMeasurements({...figure,kind:'roc'},run()),pr=figureMeasurements({...figure,kind:'pr'},run());
    expect(roc.status).toBe('ready');expect(pr.status).toBe('ready');
    if(roc.status==='ready'){expect(roc.measures[0]).toContain('0.75000');expect(roc.rows.map(r=>r.x)).toEqual([0,0,0.5,0.5,1]);}
    if(pr.status==='ready'){expect(pr.measures[0]).toContain('0.83333');expect(pr.step).toBe('before');}
    const tied=run();tied.predictions[1].scores=[0.1,0.9];
    const curve=figureMeasurements({...figure,kind:'roc'},tied);if(curve.status==='ready')expect(curve.rows).toHaveLength(4);
  });
  it('withholds curves for missing positive class, scores, invalid probabilities and undefined denominators',()=>{
    const figure={...fixtureSpec().figures[1],kind:'roc' as const};
    expect(figureMeasurements(figure,run()).status).toBe('pending');
    const data=run();data.predictions[0].scores=[];expect(figureMeasurements({...figure,positiveClass:'positive'},data).status).toBe('pending');
    data.predictions=run().predictions.map(row=>({...row,actual:1}));expect(figureMeasurements({...figure,positiveClass:'positive'},data).status).toBe('incomparable');
  });
  it('does not turn reported numbers into measured comparison observations',()=>{
    const figure={...fixtureSpec().figures[1],kind:'method_comparison' as const,reported:[{method:'Paper',value:0.99,evidence:[]}]};
    const result=figureMeasurements(figure,run());if(result.status==='ready')expect(result.rows).toHaveLength(1);
    expect(figureMeasurements({...figure,metric:{...figure.metric,split:'validation'}},run()).status).toBe('incomparable');
  });
});
describe('Figure regeneration ownership',()=>{
  it('preserves presentation and binding edits while updating untouched generated fields',()=>{
    const original:DashboardWidget={id:'widget',datasetId:'d1',chartType:'line',shelves:createShelfState(),marks:{...DEFAULT_MARKS,title:'Generated',paletteId:'default'},x:0,y:0,width:450,height:310,research:{sessionId:'session',runId:'run',figureId:'curve',specHash:'hash',dataHash:'data',generatedAt:1}};
    original.research!.baseline=widgetBaseline(original);
    const edited={...original,x:40,marks:{...original.marks,title:'My title',paletteId:'viridis'}};
    const next={...original,datasetId:'d2',width:500,marks:{...original.marks,title:'New generated title',xAxisTitle:'Epoch number'}};
    const result=mergeResearchWidget(edited,next);expect(result.marks.title).toBe('My title');expect(result.marks.paletteId).toBe('viridis');expect(result.marks.xAxisTitle).toBe('Epoch number');expect(result.x).toBe(40);expect(result.datasetId).toBe('d2');expect(result.width).toBe(500);
    const rebound=mergeResearchWidget({...edited,datasetId:'mine'},next);expect(rebound.datasetId).toBe('mine');expect(rebound.research?.overrides).toContain('datasetId');
  });
});
