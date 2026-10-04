import {it,expect} from 'vitest';
import {generateTFJSCode} from '@/components/studio/builder/tfCodeGenerator';
import type {BuilderNodeData,Connection} from '@/components/studio/builder/BuilderCanvas';
import {researchGraph} from '@/lib/research/generation/graph';
import {resolveConfig} from '@/lib/research/config/resolve';
import {fixtureSpec} from './fixtures';
it('uses the functional graph for a branched single-output Builder model',async()=>{
  const tf=await import('@tensorflow/tfjs');await tf.setBackend('cpu');await tf.ready();
  const nodes:BuilderNodeData[]=[{id:'input',type:'input',x:0,y:0,config:{shape:'4'}},...['a','b'].map(id=>({id,type:'dense',x:0,y:0,config:{units:2,activation:'none',use_bias:'false',kernelInitializer:'ones'}})),{id:'merge',type:'add',x:0,y:0,config:{}},{id:'head',type:'dense',x:0,y:0,config:{units:3,activation:'none',use_bias:'false',kernelInitializer:'ones'}}];
  const edges:Connection[]=[['input','a'],['input','b'],['a','merge'],['b','merge'],['merge','head']].map(([fromNode,toNode],index)=>({id:String(index),fromNode,toNode,fromPort:0,toPort:fromNode==='b'?1:0}));
  const code=generateTFJSCode(nodes,edges).split('// dlway.saveModel')[0];
  expect(code).toContain('tf.model');expect(code).toContain('.apply([__node_');
  const model=new Function('require',code+'\nreturn model;')(()=>tf);
  const input=tf.ones([1,4]),output=model.predict(input);
  expect(await output.array()).toEqual([[16,16,16]]);input.dispose();output.dispose();model.dispose();
});
it('preserves residual edges and code authority in the normal Builder asset shape',()=>{
  const experiment=fixtureSpec('residual','tfjs').experiments[0],config=resolveConfig(experiment,'tfjs').config;
  const graph=researchGraph({...experiment.architecture,operations:experiment.architecture.operations.map(op=>({...op,params:{...op.params,...Object.fromEntries(Object.entries(config).filter(([key])=>key.startsWith('model.'+op.id+'.')).map(([key,value])=>[key.split('.').at(-1)!,value]))}}))},config,'tfjs','Residual');
  expect(graph.connections.filter(edge=>edge.toNode==='residual').map(edge=>edge.fromNode)).toEqual(['activation','branch']);
  expect(graph.research.authority).toBe('code');expect(graph.nodes.find(node=>node.id==='head')?.config.activation).toBe('linear');
});
