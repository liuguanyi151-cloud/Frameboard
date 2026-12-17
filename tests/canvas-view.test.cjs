const {test}=require('node:test'),assert=require('node:assert/strict');const {pageScale,clampPage}=require('../desktop/canvas-view.mjs');
test('整页适应同时受宽高约束，横竖页含说明均完整可见',()=>{for(const [w,h] of [[2400,1479],[2400,5400],[640,200]])for(const [vw,vh] of [[400,450],[820,480],[1400,700]]){const s=pageScale(w,h,vw,vh,'page');assert(w*s<=vw-32+1e-6);assert(h*s<=vh-58+1e-6);assert(s>0)}});
test('适合宽度与手动缩放分离；自动适应允许低于10%',()=>{assert.equal(pageScale(2400,6000,832,600,'width'),1/3);assert(pageScale(16000,16000,400,400,'page')<.1);assert.equal(pageScale(2400,1400,400,400,'manual',50),.5);assert.equal(pageScale(2400,1400,1200,900,'manual',50),.5);assert.equal(pageScale(2400,1400,400,400,'manual',0),.1);assert.equal(pageScale(2400,1400,400,400,'manual',300),2)});
test('分页减少、空故事版和越界页码钳制到有效页',()=>{assert.equal(clampPage(5,2),2);assert.equal(clampPage(-1,4),1);assert.equal(clampPage(3,0),1);assert.equal(clampPage(2,4),2)});

const { cardPageSize } = require('../desktop/canvas-view.mjs');
test('卡片整页适应为备注、分组、页码留出高度，图片比例不变', () => {
  for (const [w, h] of [[400, 358], [760, 558], [1300, 870]]) {
    for (const grouped of [true, false]) {
      for (const ratio of [16/9, 9/16, 1]) {
        const d = cardPageSize(w, h, 4, 3, ratio, grouped, 'page', 100);
        assert(d.w <= w - 32 + 1e-6);
        assert(d.h <= h - 58 + 1e-6);
        assert(Math.abs(d.image * ratio * 4 + d.gap * 3 - d.w) < 1e-6);
        assert(Math.abs((d.image + (grouped ? 54 : 34)) * 3 + 2 * d.gap - d.h) < 1e-6);
      }
    }
  }
});
test('卡片栏宽改变时仅调整间距，手动缩放比例不变', () => {
  for (const w of [720, 960, 1200]) {
    const d = cardPageSize(w, 500, 4, 3, 1, false, 'manual', 150);
    assert.equal(d.image, 390);
    assert.equal(d.gap, w < 960 ? 12 : 16);
    assert.equal(cardPageSize(w, 500, 4, 3, 1, false, 'width', 100).w, w - 32);
  }
});
