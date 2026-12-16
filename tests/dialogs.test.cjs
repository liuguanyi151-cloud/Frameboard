const test = require('node:test');
const assert = require('node:assert/strict');
const { Dialogs } = require('../desktop/dialogs.cjs');
function fixture() {
  let context = 'project-a:1'; const events = [];
  const dialogs = new Dialogs({ emit: e => events.push(e), context: () => context,
    fallback: async () => ({ response: 1 }), timeout: 10 });
  dialogs.ready = true;
  return { dialogs, events, change: () => { context = 'project-b:1'; } };
}
const options = { message: '删除？', buttons: ['删除', '取消'], cancelId: 1 };
test('取消抽帧确认允许同项目进度修订，仍拒绝其他项目回复',async()=>{
 let key='a:1';const d=new Dialogs({emit:()=>{},context:()=>key,fallback:async()=>({response:1})});d.ready=true;
 const a=d.ask({...options,contextScope:'project'});d.shown(d.active.request.id);key='a:2';d.reply(d.active.request.id,0);assert.equal((await a).response,0);
 const b=d.ask({...options,contextScope:'project'});d.shown(d.active.request.id);key='b:1';d.reply(d.active.request.id,0);assert.equal((await b).response,1);
});
test('确认请求串行处理，重复与未知回复不执行', async () => {
  const { dialogs: d, events } = fixture();
  const first = d.ask(options), id = d.active.request.id;
  d.shown(id); const second = d.ask(options);
  assert.equal(events.filter(e => e.dialog).length, 1);
  assert.equal(d.reply('old', 0), false);
  assert.throws(() => d.reply(id, 2), /无效/);
  d.reply(id, 0); assert.equal((await first).response, 0);
  assert.equal(d.reply(id, 0), false);
  d.reply(d.active.request.id, 1); assert.equal((await second).response, 1);
});
test('项目修订变化使确认失效并按取消返回', async () => {
  const { dialogs: d, change } = fixture(); const result = d.ask(options);
  change(); d.reply(d.active.request.id, 0);
  assert.equal((await result).response, 1);
});
test('渲染进程退出取消活动与排队请求，不接受迟到回复', async () => {
  const { dialogs: d } = fixture(); const a = d.ask(options), id = d.active.request.id;
  const b = d.ask(options); d.cancelAll();
  assert.equal((await a).response, 1); assert.equal((await b).response, 1);
  assert.equal(d.reply(id, 0), false); assert.equal(d.ready, false);
});
test('保存提交后保持忙碌遮罩，结束前不展示下一个请求', async () => {
  const { dialogs: d, events } = fixture(); const a = d.ask({ ...options, holdIds: [0] });
  const id = d.active.request.id; d.reply(id, 0);
  assert.equal((await a).response, 0); assert.equal(events.at(-1).dialog.busy, true);
  const b = d.ask(options); assert.equal(d.active.request.id, id);
  assert.equal(d.reply(id, 1), false); d.release(id);
  d.reply(d.active.request.id, 1); assert.equal((await b).response, 1);
});
test('界面未就绪和未确认显示时才使用原生回退', async () => {
  const { dialogs: d } = fixture(); d.ready = false;
  assert.equal((await d.ask(options)).response, 1);
  d.ready = true; assert.equal((await d.ask(options)).response, 1);
});
test('已显示弹窗不会因用户停留而超时', async () => {
  const { dialogs: d } = fixture(); const result = d.ask(options), id = d.active.request.id;
  d.shown(id); await new Promise(r => setTimeout(r, 25));
  assert.equal(d.active.request.id, id); d.reply(id, 0);
  assert.equal((await result).response, 0);
});
