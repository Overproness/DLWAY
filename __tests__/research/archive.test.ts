import { describe,it,expect } from 'vitest';
import {zipSync,strToU8} from 'fflate';
import {inspectZip,readResearchArchive} from '@/lib/research/portability/archive';
import {sha256} from '@/lib/research/hash';
async function archive(files:Record<string,Uint8Array>){return zipSync({...files,'research/checksums.json':strToU8(JSON.stringify(Object.fromEntries(await Promise.all(Object.entries(files).map(async([path,bytes])=>[path,await sha256(bytes)]))))) });}
describe('Bounded portable archives',()=>{
  it('reads verified binary and text bytes and rejects corruption',async()=>{
    const files={'research/spec.json':strToU8('{"schemaVersion":1}'),'runs/model.bin':new Uint8Array([0,255,12])};
    expect((await readResearchArchive(await archive(files)))['runs/model.bin']).toEqual(files['runs/model.bin']);
    await expect(readResearchArchive(zipSync({...files,'research/checksums.json':strToU8('{"research/spec.json":"bad","runs/model.bin":"bad"}')}))).rejects.toThrow('Checksum');
  });
  it.each(['../escape.py','C:/evil.py','folder/CON.py','.env','dir\\bad.py'])('rejects unsafe path %s',path=>{
    expect(()=>inspectZip(zipSync({[path]:strToU8('bad')}))).toThrow();
  });
  it('rejects case collisions, file/directory collisions and false expanded sizes',async()=>{
    expect(()=>inspectZip(zipSync({'file.py':strToU8('a'),'FILE.py':strToU8('b')}))).toThrow();
    expect(()=>inspectZip(zipSync({'folder':strToU8('a'),'folder/file.py':strToU8('b')}))).toThrow();
    const bytes=await archive({'research/spec.json':strToU8('x'.repeat(500000))}),view=new DataView(bytes.buffer);
    for(let i=0;i<bytes.length-46;i++)if(view.getUint32(i,true)===0x02014b50){view.setUint32(i+24,1,true);break;}
    await expect(readResearchArchive(bytes)).rejects.toThrow(/declared size|size mismatch/);
  });
});
