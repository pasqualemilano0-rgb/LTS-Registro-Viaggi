/** Smart Checkpoint end-to-end, solo dati sintetici: app reale → handler Edge reale → PostgreSQL locale usa-e-getta.
 * Richiede PGHOST=127.0.0.1, PGDATABASE=lts_checkpoint_test (vuoto), PGUSER=postgres e LTS_BROWSER_PLAYWRIGHT. Nessuna rete esterna. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolve,sep,extname} from 'node:path';
import {emptyState,createTrip} from '../shared/domain.mjs';
import {handleCheckpoint} from '../supabase/functions/lts-checkpoint/checkpoint-handler.mjs';
assert.deepEqual([process.env.PGHOST,process.env.PGDATABASE,process.env.PGUSER],['127.0.0.1','lts_checkpoint_test','postgres'],'solo database locale di prova');
const root=resolve(fileURLToPath(new URL('../',import.meta.url))),BASE='/LTS-Registro-Viaggi/',API='https://otrqynkscpbeyuvdlgpg.supabase.co/functions/v1/';
const playwright=createRequire(import.meta.url)((process.env.LTS_BROWSER_PLAYWRIGHT||'/tmp/lts-browser-test')+'/node_modules/playwright');
const engine=process.env.LTS_BROWSER_ENGINE==='webkit'?'webkit':'chromium';
const uid=i=>String(i).padStart(8,'0')+'-0000-4000-8000-000000000000',SITE=uid(101),BARE=uid(102),DRIVERS=26;
const lit=v=>v===null?'null':typeof v==='object'?`'${JSON.stringify(v).replaceAll("'","''")}'::jsonb`:typeof v==='string'?`'${v.replaceAll("'","''")}'`:String(v);
const psql=['-X','-q','-t','-A','-v','ON_ERROR_STOP=1'];
const sql=(...parts)=>execFileSync('psql',[...psql,...parts.flatMap(p=>['-c',p])],{encoding:'utf8'}).trim();
const trips=i=>[1,2].map(k=>createTrip({id:`t${i}-${k}`,date:new Date().toISOString().slice(0,10),client:'CLIENTE FITTIZIO',city:'NAPOLI',container:`TEST${String(i*10+k).padStart(7,'0')}`,services:[],note:''},emptyState()));
const state=i=>({...emptyState(),profile:{firstName:'PROVA',lastName:'N'+i},trips:trips(i)});
sql('create role anon','create role authenticated','create role service_role bypassrls','create schema auth','create table auth.users(id uuid primary key)',
 'create table public.lts_account_archives(user_id uuid primary key,payload jsonb)','grant select on public.lts_account_archives to service_role');
execFileSync('psql',[...psql,'-f',resolve(root,'supabase/migrations/20261222120000_lts_smart_checkpoint_v1.sql')],{stdio:'ignore'});
for(let i=1;i<=DRIVERS;i++)sql(`insert into auth.users values('${uid(i)}')`,`insert into public.lts_account_archives values('${uid(i)}',${lit(state(i))})`);
sql(`insert into public.lts_checkpoint_sites(id,label,kind,lat,lng) values('${SITE}','TERMINAL FITTIZIO','terminal',40,14),('${BARE}','CLIENTE FITTIZIO','cliente',null,null)`);
const flag=on=>sql(`update public.lts_checkpoint_switch set enabled=${on}`),count=(where='true')=>Number(sql(`select count(*) from public.lts_checkpoint_events where ${where}`));

// Adattatore minimo supabase-js → psql, sempre come service_role.
const run=promisify(execFile);
const query=async text=>{try{const {stdout}=await run('psql',[...psql,'-c','set role service_role','-c',`select coalesce(json_agg(x),'[]') from (${text}) x`]);return {data:JSON.parse(stdout),error:null};}catch{return {data:null,error:{message:'db'}};}};
const revoked=new Set();
const clients=()=>({public:{auth:{getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub}},error:null})}},admin:{
 from(table){let cols='*',where=[],order='';const q={select:c=>(cols=c,q),eq:(k,v)=>(where.push(`${k}=${lit(v)}`),q),order:k=>(order=' order by '+k,q),
  exec:()=>query(`select ${cols} from public.${table}${where.length?' where '+where.join(' and '):''}${order}`),
  maybeSingle:async()=>{if(table==='lts_account_access'){const id=where[0].slice(9,-1);return {data:{user_id:id,role:'driver',enabled:true,removed_at:null},error:null};}const r=await q.exec();return {data:r.data?.[0]??null,error:r.error};},
  then:(a,b)=>q.exec().then(a,b)};return q;},
 async rpc(name,p={}){
  if(name==='lts_session_is_active')return {data:!revoked.has(p.p_user_id),error:null};
  if(name==='lts_auth_take_attempt')return {data:true,error:null};
  const r=await query(`select * from public.${name}(${Object.entries(p).map(([k,v])=>`${k}=>${lit(v)}`).join(',')})`);
  return {data:name==='lts_checkpoint_save'?r.data?.[0]?.lts_checkpoint_save:r.data,error:r.error};
 }}});

let clientOn=false;
const server=createServer(async(req,res)=>{
 const path=decodeURIComponent(new URL(req.url,'http://x').pathname),file=resolve(root,path.slice(BASE.length)||'index.html');
 if(!path.startsWith(BASE)||!file.startsWith(root+sep))return res.writeHead(404).end();
 try{let body=await readFile(file);
  if(clientOn&&file.endsWith('runtime-config.mjs'))body=String(body).replace('"checkpoint": {\n    "enabled": false','"checkpoint": {\n    "enabled": true');
  res.writeHead(200,{'Content-Type':{'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.html':'text/html;charset=utf-8','.svg':'image/svg+xml','.png':'image/png'}[extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(body);
 }catch{res.writeHead(404).end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port,browser=await playwright[engine].launch(engine==='webkit'?{}:{args:['--no-sandbox']});
const D=playwright.devices,DEVICES={PC:{viewport:{width:1366,height:768}},Android:D['Pixel 7'],iPhone:D['iPhone 13']};
if(engine==='chromium')for(const k of Object.keys(DEVICES))delete DEVICES[k].defaultBrowserType;
// Posizione inventata, con cifre riconoscibili da cercare in rete, archivi e log.
const HERE={latitude:40.0007731,longitude:14.0008842,accuracy:23.4567},SECRET=/40\.00077|14\.00088|23\.4567|latitude|longitude|accuracy/;
async function device(i,options=DEVICES.PC,{geo={ok:HERE}}={}){
 const context=await browser.newContext({...options,serviceWorkers:'block',locale:'it-IT',timezoneId:'Europe/Rome'}),log=[],requests=[],errors=[];
 const session=()=>({access_token:['h',Buffer.from(JSON.stringify({sub:uid(i),session_id:uid(900+i),pad:'x'.repeat(40)})).toString('base64url'),'s'].join('.'),
  refresh_token:'synthetic-refresh-'+i,expires_in:3600,user_id:uid(i),role:'driver',expires_at:Date.now()+3600000,rotated_at:Date.now()});
 await context.routeWebSocket(/.*/,ws=>ws.close()); // Realtime: mai verso l'esterno
 await context.route('**/*',async route=>{
  const r=route.request(),url=r.url();if(url.startsWith(origin+'/')){requests.push(url);return route.continue();}
  if(!url.startsWith(API)){requests.push('ESTERNA '+url);return route.abort();}
  const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'*,authorization,content-type,accept','Access-Control-Allow-Methods':'POST','Content-Type':'application/json'};
  if(r.method()==='OPTIONS')return route.fulfill({status:204,headers});
  const name=url.slice(API.length),input=r.postDataJSON();requests.push(name+' '+r.postData());
  const reply=(status,body)=>route.fulfill({status,headers,body:JSON.stringify(body)}).catch(()=>{});
  if(name==='lts-phone-auth')return revoked.has(uid(i))?reply(403,{error:'Sessione revocata.'}):reply(200,{active:true,user_id:uid(i),role:'driver'});
  if(name==='lts-account-state')return reply(200,{user:{id:'account:'+uid(i)},state:input.state||state(i),revision:1,updatedAt:new Date().toISOString()});
  if(name!=='lts-checkpoint')return reply(503,{error:'Non disponibile nella prova.'});
  const out=await handleCheckpoint(new Request(url,{method:'POST',headers:{Authorization:r.headers().authorization,Origin:'https://pasqualemilano0-rgb.github.io'},body:r.postData()}),{getClients:clients});
  return reply(out.status,await out.json());
 });
 await context.addInitScript(({session,geo})=>{
  if(!sessionStorage.getItem('qa')){sessionStorage.setItem('qa','1');sessionStorage.setItem(session.key,JSON.stringify(session.value));}
  window.gps={calls:0,watch:0,geo};
  const mock={getCurrentPosition(ok,ko){gps.calls++;setTimeout(()=>gps.geo.ok?ok({coords:{speed:null,...gps.geo.ok}}):ko({code:gps.geo.code}),20);},watchPosition(){gps.watch++;return 1;},clearWatch(){}};
  Object.defineProperty(navigator,'geolocation',{configurable:true,get:()=>gps.geo.absent?undefined:mock});
 },{geo,session:{key:await sessionKey,value:session()}});
 const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>log.push(m.text()));
 const go=async()=>{await page.goto(origin+BASE+'#register');await page.locator('.trip-card').first().waitFor();};
 const openTrip=async(k=1)=>{await page.locator('.trip-card',{hasText:`TEST${String(i*10+k).padStart(7,'0')}`.replace(/(.)$/,'.$1')}).getByRole('button',{name:'Checkpoint'}).click();await page.locator('.checkpoint-list,.checkpoint p').first().waitFor();};
 const fill=async({site=SITE,gps=true}={})=>{await page.getByLabel('Struttura',{exact:true}).selectOption(site);await page.getByLabel('Flusso').selectOption('import');await page.getByLabel('Operazione').selectOption('diretto');
  await page.getByLabel('Il veicolo è fermo in sicurezza').check();await page.getByLabel(/Verifica la sede/).setChecked(gps);};
 const register=async(name,{synced=true}={})=>{const n=await page.locator('.checkpoint-list>li').count();await page.getByRole('button',{name:'Registra '+name,exact:true}).click();await page.locator('.checkpoint-list>li').nth(n).waitFor();
  if(synced)await page.waitForFunction(()=>!document.querySelector('.checkpoint-list')?.textContent.includes('da sincronizzare'));};
 const dump=()=>page.evaluate(async()=>{const o={ls:{...localStorage},ss:{...sessionStorage}};for(const {name} of await indexedDB.databases()){const db=await new Promise(r=>{const q=indexedDB.open(name);q.onsuccess=()=>r(q.result);});
  for(const s of db.objectStoreNames)o[name+'/'+s]=await new Promise(r=>{const q=db.transaction(s).objectStore(s).getAll();q.onsuccess=()=>r(q.result);});db.close();}return o;});
 const saves=()=>requests.filter(r=>r.startsWith('lts-checkpoint {"action":"save"'));
 const become=async j=>{i=j;await page.evaluate(([k,v])=>sessionStorage.setItem(k,v),[await sessionKey,JSON.stringify(session())]);await page.reload();await go();};
 return {become,context,page,log,requests,errors,go,openTrip,fill,register,dump,saves,gps:()=>page.evaluate(()=>({calls:gps.calls,watch:gps.watch})),list:()=>page.locator('.checkpoint-list').innerText(),status:()=>page.locator('.checkpoint [aria-live]').innerText()};
}
const sessionKey=readFile(resolve(root,'account-access.mjs'),'utf8').then(s=>s.match(/SESSION_KEY\s*=\s*'([^']+)'/)[1]);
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
 clientOn=true;flag(false);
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
  await d.fill({site:BARE});await d.register('fine servizio');assert.equal((await d.gps()).calls,1,'sede senza posizione: nessun GPS');
  for(const [geo,text] of [[{ok:{...HERE,speed:12}},/in movimento/]]){await d.page.evaluate(g=>{gps.geo=g;},geo);await d.fill();await d.page.getByRole('button',{name:'Registra partenza'}).click();await d.page.getByText(text).waitFor();assert.equal(await d.page.locator('.checkpoint-list>li').count(),3);}
  await d.page.evaluate(g=>{gps.geo=g;},{ok:HERE});await d.register('partenza');
  assert.equal(count(`owner_id='${uid(i)}'`),4);
  // Correzione e annullamento
  const first=d.page.locator('.checkpoint-list>li').first();await first.getByRole('button',{name:'Correggi'}).click();
  const at=new Date(Date.now()-3600000),local=new Date(at-at.getTimezoneOffset()*60000);await first.getByLabel('Nuovo orario').fill(await d.page.evaluate(t=>{const x=new Date(t);return new Date(x-x.getTimezoneOffset()*60000).toISOString().slice(0,16);},+at));
  await first.getByRole('button',{name:'Salva correzione'}).click();await d.page.getByText(/Manuale · versione 2 · sincronizzato/).waitFor();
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
 pass('GPS negato, indisponibile, scaduto, assente, impreciso, fuori zona: registro sempre utilizzabile');
 // 5. Spegnimento del server a scheda aperta: il GPS non parte
 {const d=await device(5);await d.go();await d.openTrip(2);await d.fill();flag(false);await d.page.getByRole('button',{name:'Registra arrivo'}).click();await d.page.getByText('Checkpoint non più attivi').waitFor();
  assert.equal((await d.gps()).calls,0);assert.equal(d.saves().length,0);await d.context.close();flag(true);pass('spegnimento a scheda aperta: nessun GPS e nessuna scrittura');}
 // 6. Offline, risposta persa, due dispositivi, conflitto
 {const a=await device(6,DEVICES.iPhone),b=await device(6);await a.go();await b.go();await a.openTrip();await a.page.waitForTimeout(200);await a.fill();await a.context.setOffline(true);
  await a.register('arrivo',{synced:false});await a.register('partenza',{synced:false});assert.equal(count(`owner_id='${uid(6)}'`),0);
  await b.openTrip();await b.fill({gps:false});await b.register('arrivo');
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
 sql('delete from public.lts_checkpoint_events');
 const queue=Array.from({length:25},(_,k)=>k+1),names=Object.values(DEVICES);
 await Promise.all(Array.from({length:4},async()=>{for(let i;(i=queue.shift());){const d=await device(i,names[i%3]);await d.go();await d.openTrip();await d.page.waitForTimeout(150);await d.fill();await d.context.setOffline(true);
  await d.register('arrivo',{synced:false});await d.register('partenza',{synced:false});await d.context.setOffline(false);await d.page.evaluate(()=>dispatchEvent(new Event('online')));
  let all=[];for(let t=0;t<60&&!(all.length===2&&all.every(e=>!e.pending));t++){await d.page.waitForTimeout(150);all=(await d.dump())['lts-checkpoint-v1/events'];}
  assert.deepEqual(all.map(e=>[e.pending,e.version,e.problem]),[[false,1,null],[false,1,null]],'profilo '+i);assert.equal(count(`owner_id='${uid(i)}'`),2,'profilo '+i);
  await clean(d,'profilo '+i);await d.context.close();}}));
 assert.equal(count(),50);assert.equal(Number(sql('select count(distinct owner_id) from public.lts_checkpoint_events')),25);
 const [agg]=JSON.parse(sql('select json_agg(a) from public.lts_checkpoint_aggregates() a'));assert.equal(agg.n,25);assert.equal(agg.measure,'permanenza');assert.doesNotMatch(JSON.stringify(agg),/-0000-4000-|"t\d|PROVA|owner|40|14/);
 pass('25 profili sintetici: 50 eventi sincronizzati, aggregato senza identificativi');
 console.log('PASS checkpoint '+engine);
}finally{await browser.close();server.close();}
