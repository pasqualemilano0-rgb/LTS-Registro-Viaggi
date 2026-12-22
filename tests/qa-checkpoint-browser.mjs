/** Smart Checkpoint end-to-end, solo dati sintetici: app reale → handler Edge reale → PostgreSQL locale usa-e-getta.
 * Richiede PGHOST=127.0.0.1, PGDATABASE=lts_checkpoint_test (vuoto), PGUSER=postgres e LTS_BROWSER_PLAYWRIGHT. Nessuna rete esterna. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {root,BASE,API,SITE,BARE,uid,sql,flag,count,revoked,clients,session as sessionOf,api,app,server,origin,sessionKey} from './checkpoint-synthetic-backend.mjs';
import {handleCheckpoint} from '../supabase/functions/lts-checkpoint/checkpoint-handler.mjs';
const playwright=createRequire(import.meta.url)((process.env.LTS_BROWSER_PLAYWRIGHT||'/tmp/lts-browser-test')+'/node_modules/playwright');
const engine=process.env.LTS_BROWSER_ENGINE==='webkit'?'webkit':'chromium';
const browser=await playwright[engine].launch(engine==='webkit'?{}:{args:['--no-sandbox']});
const D=playwright.devices,DEVICES={PC:{viewport:{width:1366,height:768}},Android:D['Pixel 7'],iPhone:D['iPhone 13']};
if(engine==='chromium')for(const k of Object.keys(DEVICES))delete DEVICES[k].defaultBrowserType;
// Posizione inventata, con cifre riconoscibili da cercare in rete, archivi e log.
const HERE={latitude:40.0007731,longitude:14.0008842,accuracy:23.4567},SECRET=/40\.00077|14\.00088|23\.4567|latitude|longitude|accuracy/;
const usage={calls:0,bytes:0};
async function device(i,options=DEVICES.PC,{geo={ok:HERE}}={}){
 const context=await browser.newContext({...options,serviceWorkers:'block',locale:'it-IT',timezoneId:'Europe/Rome'}),log=[],requests=[],errors=[];
 const session=()=>sessionOf(i);
 await context.routeWebSocket(/.*/,ws=>ws.close()); // Realtime: mai verso l'esterno
 await context.route('**/*',async route=>{
  const r=route.request(),url=r.url();if(url.startsWith(origin+'/')){requests.push(url);return route.continue();}
  if(!url.startsWith(API)){requests.push('ESTERNA '+url);return route.abort();}
  const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'*,authorization,content-type,accept','Access-Control-Allow-Methods':'POST','Content-Type':'application/json'};
  if(r.method()==='OPTIONS')return route.fulfill({status:204,headers});
  const name=url.slice(API.length);requests.push(name+' '+r.postData());
  const reply=(status,body)=>{if(name==='lts-checkpoint'){usage.calls++;usage.bytes+=JSON.stringify(body).length;}return route.fulfill({status,headers,body:JSON.stringify(body)}).catch(()=>{});};
  return reply(...await api(name,r.headers().authorization,r.postData()));
 });
 await context.addInitScript(({session,geo})=>{
  if(!sessionStorage.getItem('qa')){sessionStorage.setItem('qa','1');sessionStorage.setItem(session.key,JSON.stringify(session.value));}
  window.gps={calls:0,watch:0,geo};
  if(geo.real){const g=navigator.geolocation,ask=g.getCurrentPosition.bind(g);g.getCurrentPosition=(...a)=>{gps.calls++;ask(...a);};return;}
  const mock={getCurrentPosition(ok,ko){gps.calls++;setTimeout(()=>gps.geo.ok?ok({coords:{speed:null,...gps.geo.ok}}):ko({code:gps.geo.code}),20);},watchPosition(){gps.watch++;return 1;},clearWatch(){}};
  Object.defineProperty(navigator,'geolocation',{configurable:true,get:()=>gps.geo.absent?undefined:mock});
 },{geo,session:{key:sessionKey,value:session()}});
 const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>log.push(m.text()));
 const go=async()=>{await page.goto(origin+BASE+'#register');await page.locator('.trip-card').first().waitFor();};
 const openTrip=async(k=1)=>{await page.locator('.trip-card',{hasText:`TEST${String(i*10+k).padStart(7,'0')}`.replace(/(.)$/,'.$1')}).getByRole('button',{name:'Checkpoint'}).click();await page.locator('.checkpoint-list,.checkpoint p').first().waitFor();};
 const fill=async({site=SITE,gps=true}={})=>{for(const [label,value] of [['Struttura',site],['Flusso','import'],['Operazione','diretto']]){const f=page.getByLabel(label,{exact:true});if(await f.isEnabled())await f.selectOption(value);else assert.equal(await f.inputValue(),value,'tappa già definita');}
  await page.getByLabel('Il veicolo è fermo in sicurezza').check();await page.getByLabel(/Verifica la sede/).setChecked(gps);};
 const register=async(name,{synced=true}={})=>{const n=await page.locator('.checkpoint-list>li').count();await page.getByRole('button',{name:'Registra '+name,exact:true}).click();await page.locator('.checkpoint-list>li').nth(n).waitFor();
  if(synced)await page.waitForFunction(()=>!document.querySelector('.checkpoint-list')?.textContent.includes('da sincronizzare'));};
 const dump=()=>page.evaluate(async()=>{const o={ls:{...localStorage},ss:{...sessionStorage}};for(const {name} of await indexedDB.databases()){const db=await new Promise(r=>{const q=indexedDB.open(name);q.onsuccess=()=>r(q.result);});
  for(const s of db.objectStoreNames)o[name+'/'+s]=await new Promise(r=>{const q=db.transaction(s).objectStore(s).getAll();q.onsuccess=()=>r(q.result);});db.close();}return o;});
 const saves=()=>requests.filter(r=>r.startsWith('lts-checkpoint {"action":"save"'));
 const become=async j=>{i=j;await page.evaluate(([k,v])=>sessionStorage.setItem(k,v),[sessionKey,JSON.stringify(session())]);await page.reload();await go();};
 return {become,context,page,log,requests,errors,go,openTrip,fill,register,dump,saves,gps:()=>page.evaluate(()=>({calls:gps.calls,watch:gps.watch})),list:()=>page.locator('.checkpoint-list').innerText(),status:()=>page.locator('.checkpoint [aria-live]').innerText()};
}
const pass=m=>console.log('OK '+m),clean=async(d,label)=>{const all=JSON.stringify([d.requests,d.log,await d.dump()]).replaceAll('"lat":40,"lng":14','');assert.doesNotMatch(all,SECRET,label+': posizione trapelata');assert.deepEqual(d.requests.filter(r=>r.startsWith('ESTERNA')&&!r.includes('/realtime/')),[],label);assert.deepEqual(d.errors,[],label);assert.equal((await d.gps()).watch,0);};
try{
 // 1. OFF client (configurazione reale), con server acceso: niente pulsanti, moduli, archivi, GPS o richieste
 flag(true);
 for(const [name,options] of Object.entries(DEVICES)){
  const d=await device(1,options);await d.go();for(const h of ['insert','register'])await d.page.evaluate(h=>{location.hash=h;},h);await d.page.evaluate(()=>dispatchEvent(new Event('online')));await d.page.waitForTimeout(400);
  assert.equal(await d.page.getByRole('button',{name:'Checkpoint'}).count(),0);assert.deepEqual(await d.gps(),{calls:0,watch:0});
  assert.deepEqual(d.requests.filter(r=>/checkpoint/.test(r)),[]);assert.equal(Object.keys(await d.dump()).some(k=>/checkpoint/.test(k)),false);assert.deepEqual(d.errors,[]);await d.context.close();
 }
 assert.equal(count(),0);pass('OFF client: zero GPS, moduli, archivi, richieste (PC, Android, iPhone)');
 // 2. ON client, OFF server
 app.clientOn=true;flag(false);
 {const d=await device(1);await d.go();await d.openTrip();await d.page.getByText('Checkpoint non attivi').waitFor();assert.equal((await d.gps()).calls,0);assert.equal(d.saves().length,0);assert.equal(await d.page.getByRole('button',{name:/^Registra /}).count(),0);await d.context.close();}
 assert.equal(count(),0);pass('OFF server: zero GPS e zero scritture');
 flag(true);
 // 3. Percorso completo su tre dispositivi emulati
 let n=2;
 for(const [name,options] of Object.entries(DEVICES)){
  const i=n++,d=await device(i,options);await d.go();await d.openTrip();await d.page.waitForTimeout(200);
  assert.equal((await d.gps()).calls,0,'aprire la scheda non usa il GPS');assert.equal(await d.page.getByRole('button',{name:'Registra arrivo'}).isDisabled(),true,'veicolo non dichiarato fermo');
  await d.fill();assert.equal((await d.gps()).calls,0);await d.register('arrivo');assert.match(await d.list(),/Coerente con la sede/);assert.equal((await d.gps()).calls,1);
  assert.equal(await d.page.getByRole('button',{name:'Registra arrivo'}).isDisabled(),true,'niente doppio arrivo');
  await d.fill({gps:false});await d.register('inizio servizio');assert.equal((await d.gps()).calls,1,'fallback manuale senza GPS');
  assert.equal(await d.page.getByLabel('Struttura',{exact:true}).isDisabled(),true,'tappa già definita: struttura bloccata');assert.doesNotMatch(await d.page.getByLabel('Struttura',{exact:true}).innerText(),/ESTRANEA/);
  assert.match(await d.list(),/non verificato dal Registro/);await d.fill({gps:false});await d.register('fine servizio');
  for(const [geo,text] of [[{ok:{...HERE,speed:12}},/in movimento/]]){await d.page.evaluate(g=>{gps.geo=g;},geo);await d.fill();await d.page.getByRole('button',{name:'Registra partenza'}).click();await d.page.getByText(text).waitFor();assert.equal(await d.page.locator('.checkpoint-list>li').count(),3);}
  await d.page.evaluate(g=>{gps.geo=g;},{ok:HERE});await d.fill();await d.register('partenza');
  await d.fill({site:BARE});const calls=(await d.gps()).calls;await d.register('arrivo');assert.equal((await d.gps()).calls,calls,'sede senza posizione: nessun GPS');
  assert.equal(count(`owner_id='${uid(i)}'`),5);
  // Correzione e annullamento
  const first=d.page.locator('.checkpoint-list>li').first();await first.getByRole('button',{name:'Correggi'}).click();
  const at=new Date(Date.now()-3600000),local=new Date(at-at.getTimezoneOffset()*60000);await first.getByLabel('Nuovo orario').fill(await d.page.evaluate(t=>{const x=new Date(t);return new Date(x-x.getTimezoneOffset()*60000).toISOString().slice(0,16);},+at));
  await first.getByRole('button',{name:'Salva correzione'}).click();await d.page.getByText(/Manuale · versione 2 · .*sincronizzato/).waitFor();
  await d.page.locator('.checkpoint-list>li').last().getByRole('button',{name:'Annulla evento'}).click();await d.page.getByText(/Annullato · versione 2 · sincronizzato/).waitFor();
  assert.equal(count(`owner_id='${uid(i)}' and cancelled`),1);assert.equal(count(`owner_id='${uid(i)}' and version=2 and verification='manuale' and not cancelled`),1);
  assert.equal(await d.page.evaluate(()=>{const x=document.querySelector('dialog');return x.scrollWidth<=x.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1&&[...x.querySelectorAll('.checkpoint button,.checkpoint select')].every(b=>b.getBoundingClientRect().height>=44);}),true,'layout '+name);
  if(process.env.LTS_CHECKPOINT_SHOTS)await d.page.screenshot({path:`${process.env.LTS_CHECKPOINT_SHOTS}/checkpoint-${name}.png`});
  await clean(d,name);await d.context.close();pass(name+': arrivo, servizio, partenza, movimento, correzione, annullamento, nessuna posizione in rete/archivi/log');
 }
 // 4. Permesso negato, posizione indisponibile, scaduta, assente, imprecisa, fuori zona
 for(const [label,geo,expected] of [['negato',{code:1},'manuale'],['indisponibile',{code:2},'manuale'],['scaduto',{code:3},'manuale'],['assente',{absent:true},'manuale'],['impreciso',{ok:{...HERE,accuracy:900}},'da_verificare'],['fuori zona',{ok:{...HERE,latitude:41}},'da_verificare']]){
  sql(`delete from public.lts_checkpoint_events where owner_id='${uid(5)}'`);
  const d=await device(5,DEVICES.Android,{geo});await d.go();await d.openTrip();await d.fill();await d.register('arrivo');assert.equal(sql(`select verification from public.lts_checkpoint_events where owner_id='${uid(5)}'`),expected,label);
  assert.ok((await d.gps()).calls<=1);await clean(d,label);await d.context.close();
 }
 {// permesso reale di Chromium, coordinate inventate: concesso, poi revocato a scheda aperta
  sql(`delete from public.lts_checkpoint_events where owner_id='${uid(5)}'`);const d=await device(5,DEVICES.Android,{geo:{real:true}});await d.context.grantPermissions(['geolocation'],{origin});await d.context.setGeolocation(HERE);
  await d.go();await d.openTrip();await d.fill();await d.register('arrivo');await d.context.clearPermissions();await d.fill();await d.register('partenza');
  assert.equal(sql(`select string_agg(verification,',' order by type) from public.lts_checkpoint_events where owner_id='${uid(5)}'`),'coerente,manuale');assert.equal((await d.gps()).calls,2);
  sql(`delete from public.lts_checkpoint_events where owner_id='${uid(5)}'`);await clean(d,'revoca');await d.context.close();}
 pass('permesso revocato a scheda aperta: evento manuale, registro utilizzabile');
 pass('GPS negato, indisponibile, scaduto, assente, impreciso, fuori zona: registro sempre utilizzabile');
 // 5. Spegnimento del server a scheda aperta: il GPS non parte
 {const d=await device(5);await d.go();await d.openTrip(2);await d.fill();flag(false);await d.page.getByRole('button',{name:'Registra arrivo'}).click();await d.page.getByText('Checkpoint non più attivi').waitFor();
  assert.equal((await d.gps()).calls,0);assert.equal(d.saves().length,0);await d.context.close();flag(true);pass('spegnimento a scheda aperta: nessun GPS e nessuna scrittura');}
 // 6. Offline, risposta persa, due dispositivi, conflitto
 {const a=await device(6,DEVICES.iPhone),b=await device(6);await a.go();await b.go();await a.openTrip();await a.page.waitForTimeout(200);await a.fill();await a.context.setOffline(true);
  await b.openTrip();await b.fill({gps:false});await b.register('arrivo');assert.equal(count(`owner_id='${uid(6)}'`),1);
  await a.register('arrivo',{synced:false});await a.register('partenza',{synced:false});assert.equal(count(`owner_id='${uid(6)}'`),1);
  await a.context.setOffline(false);await a.page.evaluate(()=>dispatchEvent(new Event('online')));await a.page.waitForTimeout(1200);
  assert.equal(count(`owner_id='${uid(6)}' and not cancelled`),2,'un solo arrivo fra due dispositivi, partenza inviata');
  await a.page.keyboard.press('Escape');await a.openTrip();await a.page.getByText('Già registrato da un altro dispositivo.').waitFor();
  // risposta persa: il server ha salvato, il client ritenta con lo stesso UUID
  let lost=0;await a.context.route(API+'lts-checkpoint',async(route)=>{const p=route.request().postData()||'';if(p.includes('"save"')&&!lost){lost++;await handleCheckpoint(new Request(route.request().url(),{method:'POST',headers:{Authorization:route.request().headers().authorization},body:p}),{getClients:clients});return route.abort();}return route.fallback();});
  await a.fill();await a.register('arrivo',{synced:false});await a.page.waitForTimeout(300);await a.page.evaluate(()=>dispatchEvent(new Event('online')));await a.page.waitForTimeout(800);
  assert.equal(lost,1);assert.equal(count(`owner_id='${uid(6)}' and stop=2`),1,'nuovo tentativo senza duplicati');assert.equal((await a.dump())['lts-checkpoint-v1/events'].some(e=>e.pending),false);
  await clean(a,'offline');await a.context.close();await b.context.close();pass('offline, due dispositivi, risposta persa: nessun duplicato e nessuna perdita');}
 // 7. Isolamento sullo stesso telefono e sessione revocata
 {const d=await device(7);await d.go();await d.openTrip();await d.fill();await d.register('arrivo');revoked.add(uid(7));await d.page.getByRole('button',{name:'Registra partenza'}).click();await d.page.waitForTimeout(700);
  assert.equal(count(`owner_id='${uid(7)}'`),1,'sessione revocata: nessuna scrittura');revoked.delete(uid(7));await d.context.close();
  // stesso telefono, cambio account: la coda resta separata e parte solo per il suo proprietario
  const s=await device(8);await s.go();await s.openTrip();await s.page.waitForTimeout(200);await s.fill();await s.context.setOffline(true);await s.register('arrivo',{synced:false});await s.context.route(API+'lts-checkpoint',r=>r.abort());await s.context.setOffline(false);
  await s.become(9);await s.context.unroute(API+'lts-checkpoint');await s.openTrip();await s.page.waitForTimeout(500);assert.equal(await s.page.locator('.checkpoint-list>li').count(),0);await s.page.evaluate(()=>dispatchEvent(new Event('online')));await s.page.waitForTimeout(500);
  assert.equal(count(`owner_id in ('${uid(8)}','${uid(9)}')`),0,'nessun invio sotto un altro account');
  const backup=await s.page.evaluate(async()=>{const D=await import('/LTS-Registro-Viaggi/shared/domain.mjs');return D.exportBackup(D.emptyState());});assert.doesNotMatch(backup,/checkpoint/i);
  await s.become(8);await s.page.waitForTimeout(700);assert.equal(count(`owner_id='${uid(8)}'`),1,'coda ripresa dal proprietario');await clean(s,'cambio account');await s.context.close();
  assert.equal(count(`trip_id not like 't'||(left(owner_id::text,8)::int)||'-%'`),0,'nessun evento su viaggi altrui');pass('sessione revocata, cambio account sullo stesso telefono, backup senza checkpoint');}
 // 8. 25 profili sintetici: registrazione offline, sincronizzazione, aggregati
 sql('delete from public.lts_checkpoint_events');Object.assign(usage,{calls:0,bytes:0});
 const queue=Array.from({length:25},(_,k)=>k+1),names=Object.values(DEVICES);
 await Promise.all(Array.from({length:4},async()=>{for(let i;(i=queue.shift());){const d=await device(i,names[i%3]);await d.go();await d.openTrip();await d.page.waitForTimeout(150);await d.fill();await d.context.setOffline(true);
  await d.register('arrivo',{synced:false});await d.register('partenza',{synced:false});await d.context.setOffline(false);await d.page.evaluate(()=>dispatchEvent(new Event('online')));
  let all=[];for(let t=0;t<60&&!(all.length===2&&all.every(e=>!e.pending));t++){await d.page.waitForTimeout(150);all=(await d.dump())['lts-checkpoint-v1/events'];}
  assert.deepEqual(all.map(e=>[e.pending,e.version,e.problem]),[[false,1,null],[false,1,null]],'profilo '+i);assert.equal(count(`owner_id='${uid(i)}'`),2,'profilo '+i);
  await clean(d,'profilo '+i);await d.context.close();}}));
 assert.equal(count(),50);assert.equal(Number(sql('select count(distinct owner_id) from public.lts_checkpoint_events')),25);
 assert.equal(sql('select count(*) from public.lts_checkpoint_aggregates()'),'0','Registro di oggi: nulla di verificabile, nessuna statistica');
 console.log(`MISURA 25 profili: ${usage.calls} richieste, ${usage.bytes} byte per 50 eventi`);
 sql(`update public.lts_account_archives set payload=replace(payload::text,'"services":','"flow": "import", "operation": "diretto", "services":')::jsonb`);
 const [agg]=JSON.parse(sql('select json_agg(a) from public.lts_checkpoint_aggregates() a'));assert.equal(agg.n,25);assert.equal(agg.measure,'permanenza');assert.doesNotMatch(JSON.stringify(agg),/-0000-4000-|"t\d|PROVA|owner|40|14/);
 pass('25 profili sintetici: 50 eventi sincronizzati; zero statistiche col Registro di oggi, aggregato anonimo se il viaggio contiene flusso e operazione');
 console.log('PASS checkpoint '+engine);
}finally{await browser.close();server.close();}
