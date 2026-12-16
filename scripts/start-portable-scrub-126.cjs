const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),{spawn}=require('node:child_process'),{chromium}=require('playwright');
async function start(){
 const root=path.resolve(__dirname,'..'),out=path.join(root,'test-output/v126/portable-'+Date.now()),profile=path.join(out,'profile');await fs.mkdir(out,{recursive:true});
 const store=require('../desktop/project-store.cjs'),p=await store.readProject(path.join(root,'test-output/v125/installer-final-1793538007952/快速截帧验证.frameboard'));p.id='scrub-portable-'+Date.now();p.assets=[];for(const b of p.boards)b.items=[];
 const file=path.join(out,'定位检查.frameboard');await store.writeProject(file,p);await new(require('../desktop/project-library.cjs').ProjectLibrary)(path.join(profile,'project-library-v1')).remember(p,file);
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;spawn(path.join(root,'release/Frameboard-1.0.26-portable.exe'),['--remote-debugging-port=9376','--user-data-dir='+profile],{env,windowsHide:true,stdio:'ignore'}).unref();let browser;
 for(let n=0;n<120;n++){try{browser=await chromium.connectOverCDP('http://127.0.0.1:9376');break;}catch{await new Promise(r=>setTimeout(r,500));}}assert(browser);const context=browser.contexts()[0],page=context.pages()[0]||await context.waitForEvent('page');await page.waitForSelector('.project-home');assert.equal((await page.evaluate(()=>window.frameboard.homeData())).recent[0].path,file);return {browser,page,out};
}
module.exports={start};
