/** Synthetic browser fixture; every request intercepted, no actual credentials or booking. */
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const pw=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PACKAGE||(process.env.LTS_BROWSER_PLAYWRIGHT||'/tmp/lts-browser-test')+'/node_modules/playwright');
const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const base='/LTS-Registro-Viaggi/',origin='https://pasqualemilano0-rgb.github.io';
const source='https://tfg.bucci.it/@/TFGW_TP_ETA';
const now='2026-12-28T15:40:00Z';
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp'};
const parent='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}iframe{width:100%;height:100vh;border:0;display:block}</style><script>addEventListener("message",e=>{if(e.origin===location.origin&&e.source===document.querySelector("iframe").contentWindow&&e.data?.type==="lts-porti-ready")e.source.postMessage({type:"lts-porti-authorized"},location.origin)})</script><iframe src="'+base+'porti/index.html"></iframe>';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'POST,GET,OPTIONS','Content-Type':'application/json'};
const row={vessel:'NAVE DEMO',departure_voyage:'QA01',arrival_voyage:'QA00',eta:'30/12/26 06:00',acceptance:'ACCETTA CARICO',gate_cut_off:'30/12/26 16:00',destination:'INTERNO PORTO'};
const output=resolve(root,'browser-evidence');await mkdir(output,{recursive:true});
for(const [name,w,h] of [['PC',1200,820],['Android',390,844]]){
 const browser=await pw.chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),headless:true,args:process.env.CHROMIUM?['--no-sandbox','--disable-dev-shm-usage','--no-zygote','--single-process']:['--no-sandbox']});
 try{
  const c=await browser.newContext({viewport:{width:w,height:h},serviceWorkers:'block'});let phase='open',bookingRequests=0,reads=0;
  let hold=null,release=null;
  await c.route('**/*',async r=>{
   const u=new URL(r.request().url()),path=u.pathname;
   if(u.origin===origin&&path===base)return r.fulfill({status:200,contentType:'text/html',body:parent});
   if(u.origin===origin&&path===base+'account-access.mjs')return r.fulfill({contentType:'text/javascript',body:'export async function getVerifiedAccessToken(){return "synthetic-token";}'});
   if(u.hostname==='container-booking-backend.pasqualemilano0.workers.dev'){
    if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
    if(path==='/api/tfg_booking'){bookingRequests++;assert.equal(r.request().postDataJSON().booking,'QA-BOOKING-TEST');return r.fulfill({headers,body:JSON.stringify({source:'https://tfg.bucci.it/@/TFGW_WW_BKK',booking_authorized:false,status:'found',vessel:'NAVE DEMO',voyage:'QA01',message:'Risposta sintetica',checked_at:now})});}
    if(path==='/api/tfg'){reads++;if(hold)await hold;if(phase==='failed')return r.fulfill({status:503,headers,body:'{}'});const rows=phase==='ambiguous'?[row,{...row}]:phase==='closed'?[{...row,acceptance:'NAVE CHIUSA'}]:[row];return r.fulfill({headers,body:JSON.stringify({source,live:true,booking_verified:false,acquired_at:now,source_updated_at:now,rows})});}
    return r.fulfill({status:503,headers,body:'{}'});
   }
   if(u.origin===origin&&path.startsWith(base)){
    if(path===base+'porti/data/tfg_schedule.json'&&phase==='failed')return r.fulfill({status:503});
    const p=resolve(root,decodeURIComponent(path.slice(base.length)));if(!p.startsWith(root+sep))return r.fulfill({status:403});
    try{return r.fulfill({status:200,contentType:types[extname(p)]||'application/octet-stream',body:await readFile(p)})}catch{return r.fulfill({status:404})}
   }
   return r.abort();
  });
  const page=await c.newPage();await page.clock.setFixedTime(new Date(now));await page.goto(origin+base);
  const f=page.frameLocator('iframe'),inp=f.locator('#query');await inp.evaluate(el=>{for(let p=el.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true});
  await f.locator('button[data-booking-target="tfg"]').click();
  await f.locator('#tfg-vessel-list .vessel-row').first().waitFor({state:'attached'});await f.locator('#tfg-reload').evaluate(el=>{for(let p=el.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true});
  await inp.fill('QA-BOOKING-TEST');await f.locator('#search-btn').click();
  const bar=f.locator('.booking-tfg-status');
  const expect=async state=>{await f.locator('.booking-tfg-status[data-state="'+state+'"]').waitFor();assert.equal(await bar.count(),1);assert.equal(await f.locator('.booking-tfg-refresh-note').count(),1);assert.equal(await f.locator('.booking-tfg-overview').count(),1);};
  await expect('good');await bar.scrollIntoViewIfNeeded();await page.screenshot({path:output+'/tfg-'+name+'-good.png'});
  phase='closed';hold=new Promise(r=>release=r);
  await f.locator('#tfg-reload').click();await expect('unknown');release();hold=null;await expect('bad');assert.match(await bar.textContent(),/NON ACCETTA CARICO/);
  phase='ambiguous';await f.locator('#tfg-reload').click();await expect('unknown');await bar.getByText('ACCETTAZIONE DA VERIFICARE',{exact:true}).waitFor();
  phase='open';await f.locator('#tfg-reload').click();await expect('good');
  phase='failed';await f.locator('#tfg-reload').click();await expect('unknown');await bar.getByText('ACCETTAZIONE DA VERIFICARE',{exact:true}).waitFor();
  await bar.scrollIntoViewIfNeeded();await page.screenshot({path:output+'/tfg-'+name+'-unknown.png'});
  phase='open';await f.locator('#tfg-reload').click();await expect('good');
  await f.locator('button[data-booking-target="cnt"]').click();await f.locator('#results').waitFor({state:'hidden'});assert.equal(bookingRequests,1);assert.ok(reads>=6);
  console.log(name+': PASS booking unico, attesa, chiusura, ambiguità, errore, recupero, cambio terminal');
 }finally{await browser.close()}
}
