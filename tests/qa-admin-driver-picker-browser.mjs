/** Synthetic QA of the exact Admin picker, independent of production accounts. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
const pw=createRequire(import.meta.url)((process.env.LTS_BROWSER_PLAYWRIGHT||'/tmp/lts-browser-test')+'/node_modules/playwright');
const engine=process.env.LTS_BROWSER_ENGINE==='webkit'?'webkit':'chromium';
const files=new Map([['/picker.mjs',['driver-picker.mjs','text/javascript']],['/picker.css',['driver-picker.css','text/css']],['/records.css',['driver-records.css','text/css']]]);
const html='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>LTS Admin · collaudo sintetico</title><link rel="stylesheet" href="/records.css"><link rel="stylesheet" href="/picker.css"><style>body{margin:0;font:16px system-ui;background:#f0f5f8;color:#122d40}header{background:#0e2c46;color:white;padding:18px;font-weight:800}main{box-sizing:border-box;max-width:680px;margin:20px auto;background:#fff;border-radius:16px;padding:20px}label{display:block;width:100%}#summary{padding:16px;background:#eef6f7;border-radius:10px;margin-top:18px}</style><header>LTS ADMIN · ARCHIVI AUTISTI</header><main><p>Anteprima isolata · dati fittizi</p><h1>Seleziona autista</h1><div class="records-controls"><label>Autista<select id="records-driver" aria-label="Autista"><option value="">Seleziona un autista</option><option value="z1">Zeta Demo</option><option value="a1">Àlfa Demo</option><option value="b1">Beta Demo</option><option value="x1" data-removed="1">Archivio Storico</option><option value="disabled" disabled>Non disponibile</option></select></label></div><div id="summary">Nessun autista selezionato</div><button id="outside">Altro comando</button></main><script type="module">import{setupDriverPicker}from"/picker.mjs";const s=document.querySelector("select");window.changes=0;window.rejectChange=false;let committed="";window.picker=setupDriverPicker(s);s.addEventListener("change",()=>{window.changes++;if(window.rejectChange){s.value=committed;window.picker.sync();return}committed=s.value;document.querySelector("#summary").textContent=s.selectedOptions[0]?.textContent||""});window.ready=true;</script>';
const server=createServer(async(q,r)=>{const u=new URL(q.url,'http://127.0.0.1');if(u.pathname==='/')return r.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);const f=files.get(u.pathname);if(!f)return r.writeHead(404).end();try{r.writeHead(200,{'Content-Type':f[1]}).end(await readFile(new URL('../amministratore/'+f[0],import.meta.url)));}catch{r.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port+'/';
const out=process.env.LTS_QA_SCREENSHOTS;if(out)await mkdir(out,{recursive:true});
let count=0;const ck=async(v,label)=>{assert.ok(await v,label);count++};
try{
 const profiles=engine==='webkit'?[['WebKit-PC',{viewport:{width:1280,height:900}}],['WebKit-mobile',pw.devices['iPhone 13']]]:[['PC',{viewport:{width:1280,height:900}}],['Android',pw.devices['Pixel 7']]];
 for(const [name,opts] of profiles){
  const browser=await pw[engine].launch({headless:true,...(engine==='chromium'?{args:['--no-sandbox']}: {})});
  try{
   const ctx=await browser.newContext(opts),p=await ctx.newPage(),errors=[];
   p.on('pageerror',e=>errors.push(e.message));await p.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());
   await p.goto(url);await p.waitForFunction(()=>window.ready===true);
   const button=p.locator('.drv-trigger'),search=p.locator('.drv-search'),panel=p.locator('.drv-panel'),optsList=p.locator('.drv-list [role=option]');
   const select=p.locator('#records-driver'),value=()=>select.inputValue();
   await ck(button.innerText().then(s=>s.includes('Seleziona un autista')),'initial placeholder');
   await button.click();await panel.waitFor();await ck(optsList.allTextContents().then(xs=>xs.join('|')==='Àlfa Demo|Beta Demo|Zeta Demo|Archivio Storico'),'alphabetic active then history; disabled excluded');
   await ck(p.locator('.drv-group').textContent().then(s=>s.includes('sola consultazione')),'removed group');await ck(p.locator('.drv-group').isVisible(),'removed heading visible');
   await ck(optsList.first().boundingBox().then(b=>b.height>=48),'48px tap row');
   await ck(search.getAttribute('aria-expanded').then(v=>v==='true'),'combobox expanded');
   await ck(p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow');
   if(out)await p.screenshot({path:resolve(out,'LTS_Selettore_Autisti_'+name+'.png')});
   await search.fill('alfa');await ck(optsList.count().then(n=>n===1),'accent-insensitive search');
   await ck(optsList.first().locator('.drv-name').textContent().then(x=>x==='Àlfa Demo'),'exact name');await ck(optsList.first().locator('.drv-name').isVisible(),'name visible');
   const row=optsList.first();
   await row.dispatchEvent('pointerdown',{pointerType:'touch',pointerId:1,clientX:10,clientY:100,bubbles:true});await ck(value().then(v=>v===''),'no premature selection');
   await row.dispatchEvent('pointermove',{pointerType:'touch',pointerId:1,clientX:10,clientY:170,bubbles:true});await row.dispatchEvent('pointerup',{pointerType:'touch',pointerId:1,clientX:10,clientY:170,bubbles:true});await row.dispatchEvent('click');
   await ck(value().then(v=>v===''),'swipe does not choose');await ck(panel.isVisible(),'swipe keeps menu open');
   if(opts.hasTouch)await row.tap();else await row.click();
   await ck(value().then(v=>v==='a1'),'real tap selects exact native id');await ck(panel.isHidden(),'panel closes');await ck(p.evaluate(()=>window.changes===1),'single change');
   await button.click();await ck(p.locator('.drv-selected').innerText().then(s=>s.includes('Àlfa Demo')),'selected row highlighted');
   await search.fill('beta');await search.press('Enter');await ck(value().then(v=>v==='b1'),'keyboard selection');
   await button.click();await search.fill('not found');await ck(p.locator('.drv-empty').isVisible(),'empty result');await search.press('Enter');await ck(value().then(v=>v==='b1'),'empty Enter no change');await search.press('Escape');await ck(panel.isHidden(),'Escape closes');
   await button.click();await search.fill('archivio');await optsList.first().click();await ck(value().then(v=>v==='x1'),'historical driver accessible');
   await p.evaluate(()=>window.rejectChange=true);await button.click();await search.fill('zeta');await optsList.first().click();await ck(value().then(v=>v==='x1'),'unsaved form rollback retains previous native value');await ck(button.innerText().then(s=>s.includes('Archivio Storico')),'rollback label reconciles');
   await p.evaluate(()=>window.rejectChange=false);await button.click();await p.evaluate(()=>{const s=document.querySelector('select');s.querySelector('[value=z1]').remove();});await ck(optsList.allTextContents().then(xs=>!xs.some(x=>x.includes('Zeta'))),'live roster refresh removes stale rows');
   await p.evaluate(()=>document.querySelector('select').disabled=true);await ck(button.isDisabled(),'disabled native select disables picker');await ck(panel.isHidden(),'disabled closes');
   await ck(errors.length===0,'no page error '+JSON.stringify(errors));
   await ctx.close();
  }finally{await browser.close();}
 }
}finally{server.close();}
console.log(engine+' '+count+' verifiche su picker reale, profili PC/mobile, dati sintetici, nessuna rete esterna');
