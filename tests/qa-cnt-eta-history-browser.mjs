/** Real Porti entry point, synthetic booking API + immutable public schedule evidence. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const pw=createRequire(import.meta.url)((process.env.LTS_BROWSER_PLAYWRIGHT||'/tmp/lts-browser-test')+'/node_modules/playwright');
const engine=process.env.LTS_BROWSER_ENGINE==='webkit'?'webkit':'chromium';
const fixture=JSON.parse(await readFile(new URL('./fixtures/cnt-eta-history-evidence.json',import.meta.url),'utf8'));
const base='/LTS-Registro-Viaggi/',types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp'};
const parent='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}iframe{width:100%;height:100vh;border:0;display:block}</style><script>addEventListener("message",e=>{if(e.origin===location.origin&&e.source===document.querySelector("iframe").contentWindow&&e.data?.type==="lts-porti-ready")e.source.postMessage({type:"lts-porti-authorized"},location.origin)})</script><iframe src="'+base+'porti/index.html"></iframe>';
let scenario={};
const server=createServer(async(req,res)=>{
 const p=new URL(req.url,'http://localhost').pathname;
 if(p===base)return res.writeHead(200,{'Content-Type':'text/html'}).end(parent);
 if(p===base+'porti/data/conateco.json')return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...fixture.current,...(scenario.fallback?{mode:'github_verified_fallback'}:{})}));
 if(p===base+'porti/data/conateco_eta_history.json')return scenario.missing?res.writeHead(404).end():res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(fixture.archive));
 if(!p.startsWith(base))return res.writeHead(404).end();
 const file=resolve(root,decodeURIComponent(p.slice(base.length)));if(!file.startsWith(root+sep))return res.writeHead(403).end();
 try{const b=await readFile(file);res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream'}).end(b)}catch{res.writeHead(404).end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
await mkdir('browser-evidence',{recursive:true});
try{
 for(const [name,w,h,now,expected,direct,extra] of [
  ['PC',1200,820,'2026-12-28T13:40:00Z','good',false,{}],
  ['Android',390,844,'2026-12-28T13:40:00Z','good',false,{}],
  ['Android-stale',390,844,'2026-12-28T14:40:00Z','unknown',false,{}],
  ['Android-fallback',390,844,'2026-12-28T13:40:00Z','unknown',false,{fallback:true}],
  ['Android-other',390,844,'2026-12-28T13:40:00Z','bad',true,{}],
  ['Android-missing-history',390,844,'2026-12-28T13:40:00Z','unknown',false,{missing:true}]
 ]){
  scenario=extra;const browser=await pw[engine].launch(engine==='chromium'?{headless:true,args:['--no-sandbox']}:{headless:true});
  try{
   const ctx=await browser.newContext({viewport:{width:w,height:h},serviceWorkers:'block'});let requests=0,historyRequests=0;
   await ctx.route('**/*',async r=>{
    const url=r.request().url();
    if(url.startsWith(origin+'/')){if(url.includes('conateco_eta_history.json')){historyRequests++;assert.ok(!url.includes('QA-BOOKING-TEST'))}return r.continue()}
    if(url.startsWith('https://api.conateco.it/ConatecoServicesApi/Booking?')){requests++;return r.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify({B_NOMNAVE:'BG BLUE',B_ETA:direct?'20270112000000':'20261230060000'})})}
    return r.abort();
   });
   const page=await ctx.newPage();await page.clock.setFixedTime(new Date(now));await page.goto(origin+base);
   const f=page.frameLocator('iframe'),inp=f.locator('#query');await inp.evaluate(el=>{for(let p=el.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true});
   await inp.fill('QA-BOOKING-TEST');await f.locator('#search-btn').click();const acc=f.locator('.booking-vessel-acceptance');
   if(!direct&&!extra.missing)await acc.locator('.booking-voyage-warning').waitFor({timeout:15000});
   else await f.locator('.booking-vessel-acceptance[data-voyage-match]').waitFor({timeout:15000});
   assert.equal(await acc.getAttribute('data-state'),expected);assert.equal(await acc.getAttribute('data-voyage-match'),direct?'eta-day':extra.missing?'unverified':'historical-id');
   if(!direct&&!extra.missing){const label=await acc.textContent();assert.match(label,/651N/);assert.match(label,/2027-01-05/);assert.match(label,/2027-01-04/)}
   assert.equal(requests,1);assert.equal(historyRequests,1);
   assert.equal(await acc.evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
   await acc.scrollIntoViewIfNeeded();await page.screenshot({path:'browser-evidence/cnt-eta-history-'+engine+'-'+name+'.png'});
   console.log('PASS CNT ETA history '+engine+' '+name+' '+expected+' · synthetic booking request / public fixture');
  }finally{await browser.close()}
 }
}finally{await new Promise(r=>server.close(r))}
