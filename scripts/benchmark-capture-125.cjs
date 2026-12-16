const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),sharp=require('sharp');
(async()=>{
 const out=path.resolve('test-output/v125/benchmark-'+Date.now());await fs.mkdir(out,{recursive:true});
 const old=require('../test-output/v125/baseline/desktop/media.cjs'),next=require('../desktop/media.cjs');for(const m of [old,next])await m.init(path.resolve('resources/media'));
 const file=process.argv[2]||JSON.parse(await fs.readFile('test-output/v124/benchmark.json','utf8')).source,s=await next.probe(file),frames=await next.index(s),results=[];
 for(let pass=0;pass<2;pass++)for(const n of [656,660,668]){const assets=[];for(const [name,m] of(pass?[['new',next],['old',old]]:[['old',old],['new',next]])){const start=performance.now(),a=await m.extract({...s,_frames:frames},frames[n],path.join(out,`${pass}-${name}-${n}`));results.push({pass,name,n,ms:performance.now()-start});assets.push(a);}assert.deepEqual(await sharp(assets[0].file).raw().toBuffer(),await sharp(assets[1].file).raw().toBuffer());}
 await fs.writeFile(path.join(out,'result.json'),JSON.stringify({source:file,results},null,2));console.log(JSON.stringify({out,results},null,2));
})().catch(e=>{console.error(e);process.exit(1)});
