/** Synthetic browser fixture; no real SCT requests or booking identifiers. */
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const pw=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PACKAGE||(process.env.LTS_BROWSER_PLAYWRIGHT||'/tmp/lts-browser-test')+'/node_modules/playwright');
const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const base='/LTS-Registro-Viaggi/',origin='https://pasqualemilano0-rgb.github.io';
const source='https://www.salernocontainerterminal.com/ca/an/vessel_schedule.php';
const now='2026-12-28T15:40:00Z';
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp'};
const parent='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}iframe{width:100%;height:100vh;border:0;display:block}</style><script>addEventListener("message",e=>{if(e.origin===location.origin&&e.source===document.querySelector("iframe").contentWindow&&e.data?.type==="lts-porti-ready")e.source.postMessage({type:"lts-porti-authorized"},location.origin)})</script><iframe src="'+base+'porti/index.html"></iframe>';
const headers={'Access-Control-Allow-Origin':'*','Content-Type':'application/json'};
const a={vessel:'NAVE DEMO',voyage:'QA01',eta:'30/12/2026 06:00',closing:'30/12/2026 16:00',status:'PENDING',acceptance_dry:'CARGO ACCEPTED',acceptance_reef:'CARGO ACCEPTED'};
const b={...a,voyage:'QA02'};
const output=resolve(root,'browser-evidence');await mkdir(output,{recursive:true});
for(const [name,w,h] of [['PC',1200,820],['Android',390,844]]){
 const browser=await pw.chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),headless:true,args:process.env.CHROMIUM?['--no-sandbox','--disable-dev-shm-usage','--no-zygote','--single-process']:['--no-sandbox']});
 try{
  const c=await browser.newContext({viewport:{width:w,height:h},serviceWorkers:'block'});let phase='open',reads=0,bookingRequests=0,hold=null,release=null;
  await c.route('**/*',async r=>{
   const u=new URL(r.request().url()),path=u.pathname;
   if(u.origin===origin&&path===base)return r.fulfill({status:200,contentType:'text/html',body:parent});
   if(u.hostname==='container-booking-backend.pasqualemilano0.workers.dev'){
    if(path.includes('booking')){bookingRequests++;return r.fulfill({status:403,headers,body:'{}'});}
    if(path==='/api/sct'){reads++;if(hold)await hold;if(phase==='failed')return r.fulfill({status:503,headers,body:'{}'});let rows=[a,b];if(phase==='changed')rows=[b,{...a,eta:'31/12/2026 06:00'}];else if(phase==='closed')rows=[b,{...a,closing:'30/12/2026 16:00 CLOSED'}];else if(phase==='ambiguous')rows=[a,{...a,eta:'31/12/2026 06:00'}];else if(phase==='missing')rows=[b];return r.fulfill({headers,body:JSON.stringify({source,acquired_at:now,source_updated_at:null,mode:phase==='fallback'?'github_verified_fallback':'cloudflare_scheduled',rows})});}
    return r.fulfill({status:503,headers,body:'{}'});
   }
   if(u.origin===origin&&path.startsWith(base)){
    if(path===base+'porti/data/sct.json')return r.fulfill({status:503});
    const p=resolve(root,decodeURIComponent(path.slice(base.length)));if(!p.startsWith(root+sep))return r.fulfill({status:403});
    try{return r.fulfill({status:200,contentType:types[extname(p)]||'application/octet-stream',body:await readFile(p)})}catch{return r.fulfill({status:404})}
   }
   return r.abort();
  });
  const page=await c.newPage();await page.clock.setFixedTime(new Date(now));await page.goto(origin+base);
  const f=page.frameLocator('iframe'),inp=f.locator('#sct-filter');
  await f.locator('label:has(input[name=port][value=salerno])').click();
  await f.locator('#sct-vessel-list .vessel-row').first().waitFor();
  await inp.fill('NAVE DEMO');await f.locator('#sct-search-btn').click();assert.equal(await f.locator('.sct-public-context').count(),0);
  await inp.fill('QA0');await f.locator('#sct-search-btn').click();assert.equal(await f.locator('.sct-public-context').count(),0);
  await inp.fill('QA01');await f.locator('#sct-search-btn').click();
  const bar=f.locator('.sct-current-status'),card=f.locator('.sct-public-context');
  const expect=async state=>{await f.locator('.sct-current-status[data-state="'+state+'"]').waitFor();assert.equal(await card.count(),1);assert.match(await card.textContent(),/QA01/);}
  await expect('good');await bar.scrollIntoViewIfNeeded();await page.screenshot({path:output+'/sct-'+name+'-good.png'});
  await f.locator('#reload-sct').evaluate(el=>{for(let p=el.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true});
  phase='changed';hold=new Promise(r=>release=r);
  await f.locator('#reload-sct').click();await expect('unknown');assert.match(await bar.textContent(),/VERIFICA IN CORSO/);release();hold=null;await expect('good');await card.getByText('31/12/2026 06:00',{exact:true}).waitFor();assert.match(await card.textContent(),/ETA variata/);
  phase='closed';await f.locator('#reload-sct').click();await expect('bad');assert.match(await bar.textContent(),/CHIUSA/);
  phase='ambiguous';await f.locator('#reload-sct').click();await expect('unknown');await card.getByText(/Più righe con la stessa nave/).waitFor();
  phase='open';await f.locator('#reload-sct').click();await expect('unknown');await card.getByText(/Seleziona nuovamente/).waitFor();await f.locator('#sct-search-btn').click();await expect('good');
  phase='missing';await f.locator('#reload-sct').click();await expect('unknown');await card.getByText(/non identificabili univocamente/).waitFor();
  phase='open';await f.locator('#reload-sct').click();await card.getByText(/Seleziona nuovamente/).waitFor();await f.locator('#sct-search-btn').click();await expect('good');
  phase='fallback';await f.locator('#reload-sct').click();await expect('unknown');await card.getByText(/Copia non riconfermata/).waitFor();
  phase='failed';await f.locator('#reload-sct').click();await expect('unknown');await f.locator('#sct-alert').getByText(/Aggiornamento SCT non riuscito/).waitFor();
  await bar.scrollIntoViewIfNeeded();await page.screenshot({path:output+'/sct-'+name+'-unknown.png'});
  phase='open';await f.locator('#reload-sct').click();await expect('good');
  await f.locator('label:has(input[name=port][value=napoli])').click();await f.locator('#results').waitFor({state:'hidden'});assert.equal(bookingRequests,0);assert.ok(reads>=9);
  console.log(name+': PASS SCT ricerca esatta, viaggio ambiguo, ETA variata, chiusura, fallback, errore, recupero, cambio porto');
 }finally{await browser.close()}
}
