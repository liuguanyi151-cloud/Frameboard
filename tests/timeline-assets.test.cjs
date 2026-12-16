const {test}=require('node:test'),assert=require('node:assert/strict');
const {timelineAssets}=require('../src/timeline-assets.mjs');
const a=(id,time,sourceId='current')=>({id,time,index:Math.round(time*30),sourceId,thumbUrl:id+'.jpg'});
test('时间轴候选按真实位置抽稀，不填空、不加载旧素材或隐藏资产',()=>{
 const input=[a('second',5),a('first',0),a('near',.01),a('old',3,'old'),{...a('hidden',8),hidden:true},a('out',10)];
 const result=timelineAssets(input,'current',0,10,1000);
 assert.deepEqual(result.map(x=>[x.asset.id,x.x]),[['first',0],['second',500]]);
 assert.equal(input[0].id,'second');assert.deepEqual(timelineAssets(input,'other',0,10,1000),[]);
});
test('缩放后可见范围和右缘宽度受限，空素材与零尺寸安全',()=>{
 const input=[a('before',4),a('start',5),a('end',6.95),a('after',7)];
 const result=timelineAssets(input,'current',5,2,200);
 assert.deepEqual(result.map(x=>x.asset.id),['start','end']);assert(Math.abs(result[1].width-5)<1e-8);
 assert.deepEqual(timelineAssets([], 'current',0,10,500),[]);assert.deepEqual(timelineAssets(input,'current',0,10,0),[]);
});
