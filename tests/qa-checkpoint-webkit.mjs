/** Smart Checkpoint sul motore WebKit (WebKitGTK via WebDriver: stesso motore di Safari, NON Safari né iOS), solo dati sintetici.
 * Uso: xvfb-run -a node tests/qa-checkpoint-webkit.mjs, con lo stesso PostgreSQL usa-e-getta di qa-checkpoint-browser.mjs.
 * Un piccolo script di prova instrada le chiamate Supabase verso questo processo e simula posizione, rete e permesso. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {BASE,API,BARE,SITE,uid,sql,flag,count,session,api,app,server,origin,sessionKey} from './checkpoint-synthetic-backend.mjs';
const PORT=4556,HERE={latitude:40.0007731,longitude:14.0008842,accuracy:23.4567},SECRET=/40\.00077|14\.00088|23\.4567|latitude|longitude|accuracy/,seen=[];
const inject=`(()=>{const real=window.fetch,q=window.qa={calls:0,watch:0,offline:false,geo:JSON.parse(sessionStorage.getItem('geo')||'null')};
 window.fetch=(u,o)=>{u=String(u?.url||u);if(q.offline&&!u.startsWith('blob:'))return Promise.reject(new TypeError('offline'));return u.startsWith('${API}')?real('/api/'+u.slice(${API.length}),{method:'POST',headers:o.headers,body:o.body}):u.startsWith(location.origin)||!/^https?:/.test(u)?real(u,o):Promise.reject(new TypeError('rete esterna bloccata'));};
 window.WebSocket=class{constructor(){throw Error('rete esterna bloccata');}};
 Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>!q.offline});
 Object.defineProperty(navigator,'geolocation',{configurable:true,get:()=>q.geo?.absent?undefined:{getCurrentPosition(ok,ko){q.calls++;setTimeout(()=>q.geo?.ok?ok({coords:{speed:null,...q.geo.ok}}):ko({code:q.geo?.code||1}),20);},watchPosition(){q.watch++;}}});
 q.errors=[];addEventListener('error',e=>q.errors.push(e.message));addEventListener('unhandledrejection',e=>q.errors.push(String(e.reason)));})();`;
app.html=html=>html.replace(/<head>/i,'<head><script src="/qa.js"></script>');
app.route=async(path,req,res)=>{
 if(path==='/qa.js'){res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'}).end(inject);return true;}
 if(path==='/vuota'){res.writeHead(200,{'Content-Type':'text/html'}).end('<title>vuota</title>');return true;}
 if(!path.startsWith('/api/')){if(/checkpoint/.test(path))seen.push(path);return false;}
 let text='';for await(const c of req)text+=c;seen.push(path+' '+text);
 const [status,body]=await api(path.slice(5),req.headers.authorization,text);res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(body));return true;
};
const driver=spawn('WebKitWebDriver',['--port='+PORT],{stdio:'ignore'}),pause=ms=>new Promise(r=>setTimeout(r,ms));
const wd=async(method,path,body)=>{const r=await(await fetch(`http://127.0.0.1:${PORT}${path}`,{method,body:method==='POST'?JSON.stringify(body||{}):undefined})).json();if(r.value?.error)throw Error(r.value.message);return r.value;};
let id;const js=async(f,...a)=>{const r=await wd('POST',`/session/${id}/execute/async`,{script:`const done=arguments[arguments.length-1];Promise.resolve().then(()=>(${f})(...[...arguments].slice(0,-1))).then(v=>done({v:v??null}),e=>done({e:String(e)}))`,args:a});if(r.e)throw Error(r.e);return r.v;};
const until=async(f,...a)=>{for(let t=0;t<80;t++){const v=await js(f,...a).catch(()=>null);if(v)return v;await pause(125);}throw Error('Attesa scaduta: '+f+' '+JSON.stringify(a)+'\n'+await js(()=>document.body.innerText.slice(0,900)+JSON.stringify(qa.errors)));};
const go=async(i,geo)=>{await wd('POST',`/session/${id}/url`,{url:origin+'/vuota'});
 await js(async([k,v,g])=>{sessionStorage.setItem(k,v);sessionStorage.setItem('geo',g);for(const r of await navigator.serviceWorker?.getRegistrations?.()||[])await r.unregister();},[sessionKey,JSON.stringify(session(i)),JSON.stringify(geo)]);
 await wd('POST',`/session/${id}/url`,{url:origin+BASE+'#register'});await until(()=>document.querySelector('.trip-card'));};
const press=(text,n=0)=>until((t,n)=>{const b=[...document.querySelectorAll('dialog[open] button,.trip-card button')].filter(b=>b.textContent.trim()===t&&!b.disabled)[n];b?.click();return Boolean(b);},text,n);
const open=async()=>{await press('Checkpoint');await until(()=>document.querySelector('.checkpoint'));await pause(300);};
const fill=(site,gps)=>until((site,gps)=>{const [a,b,c]=document.querySelectorAll('.checkpoint>label select');if(!c)return false;for(const [n,v] of [[a,site],[b,'import'],[c,'diretto']])if(!n.disabled)n.value=v;const [still,geo]=document.querySelectorAll('.checkpoint-check input');still.checked=true;still.dispatchEvent(new Event('change'));geo.checked=gps;return a.value===site;},site,gps);
const rows=()=>js(()=>[...document.querySelectorAll('.checkpoint-list>li')].map(x=>x.innerText)),settled=n=>until(n=>{const x=[...document.querySelectorAll('.checkpoint-list>li')];return x.length===n&&x.every(y=>!y.innerText.includes('da sincronizzare'));},n);
const gps=()=>js(()=>[qa.calls,qa.watch]),pass=m=>console.log('OK '+m);
const clean=async()=>{const all=await js(async()=>{const o={...localStorage};for(const {name} of await indexedDB.databases()){const db=await new Promise(r=>{const q=indexedDB.open(name);q.onsuccess=()=>r(q.result);});for(const s of db.objectStoreNames)o[name+s]=await new Promise(r=>{const q=db.transaction(s).objectStore(s).getAll();q.onsuccess=()=>r(q.result);});db.close();}return JSON.stringify(o);});
 assert.doesNotMatch(all+seen.join(),SECRET);assert.equal((await gps())[1],0);assert.deepEqual(await js(()=>qa.errors),[]);};
const start=async()=>{if(id)await wd('DELETE',`/session/${id}`);id=(await wd('POST','/session',{capabilities:{alwaysMatch:{'webkitgtk:browserOptions':{binary:process.env.MINIBROWSER||'/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser',args:['--automation']}}}})).sessionId; await wd('POST',`/session/${id}/timeouts`,{script:20000});await wd('POST',`/session/${id}/window/rect`,{width:430,height:860});};
try{
 await pause(700);await start();
 console.log('   '+await js(()=>navigator.userAgent));
 flag(true);await go(1,{ok:HERE});await js(()=>dispatchEvent(new Event('online')));await pause(400);
 assert.deepEqual(await gps(),[0,0]);assert.deepEqual(seen.filter(x=>/checkpoint/.test(x)&&!x.endsWith('.mjs')),[]);assert.equal(await js(async()=>(await indexedDB.databases()).some(d=>/checkpoint/.test(d.name))||[...document.querySelectorAll('button')].some(b=>b.textContent==='Checkpoint')),false);
 pass('OFF client: zero GPS, richieste, archivi e pulsanti');
 app.clientOn=true;flag(false);await start(); // sessione nuova: niente service worker o moduli della fase OFF
 await go(1,{ok:HERE});await press('Checkpoint');await until(()=>document.body.innerText.includes('Checkpoint non attivi'));assert.deepEqual(await gps(),[0,0]);assert.equal(count(),0);
 pass('OFF server: zero GPS e zero scritture');
 flag(true);await go(2,{ok:HERE});await open();await fill(SITE,true);await press('Registra arrivo');await settled(1);assert.match((await rows())[0],/Coerente con la sede · non verificato dal Registro/);
 await js(()=>{qa.geo={code:1};});await fill(SITE,true);await press('Registra partenza');await settled(2);assert.match((await rows())[1],/Manuale/);assert.deepEqual(await gps(),[2,0]);
 await fill(BARE,true);await press('Registra arrivo');await settled(3);assert.deepEqual(await gps(),[2,0]);await press('Annulla evento',2);await until(()=>/Annullato/.test(document.querySelector('.checkpoint-list').innerText));await settled(3);
 assert.equal(count(`owner_id='${uid(2)}' and not cancelled`),2);assert.equal(count('cancelled'),1);await clean();
 assert.equal(await js(()=>document.documentElement.scrollWidth<=innerWidth+1&&document.querySelector('dialog[open]').scrollWidth<=document.querySelector('dialog[open]').clientWidth+1),true);
 pass('eventi, permesso negato dopo la concessione (simulato), sede senza posizione, annullamento, nessuna posizione in rete o archivi');
 for(const [name,geo,expected] of [['assente',{absent:true},'manuale'],['scaduta',{code:3},'manuale'],['imprecisa',{ok:{...HERE,accuracy:900}},'da_verificare']]){sql(`delete from public.lts_checkpoint_events where owner_id='${uid(3)}'`);await go(3,geo);await open();await fill(SITE,true);await press('Registra arrivo');await settled(1);assert.equal(sql(`select verification from public.lts_checkpoint_events where owner_id='${uid(3)}'`),expected,name);await js(()=>indexedDB.deleteDatabase('lts-checkpoint-v1')&&null);}
 pass('posizione assente, scaduta, imprecisa');
 await go(4,{ok:HERE});await open();await fill(SITE,true);await js(()=>{qa.offline=true;});await press('Registra arrivo');await until(()=>document.querySelectorAll('.checkpoint-list>li').length===1);await fill(SITE,true);await press('Registra partenza');await until(()=>document.querySelectorAll('.checkpoint-list>li').length===2);assert.equal(count(`owner_id='${uid(4)}'`),0);
 await js(()=>{qa.offline=false;dispatchEvent(new Event('online'));});for(let t=0;t<40&&count(`owner_id='${uid(4)}'`)<2;t++)await pause(150);await js(()=>dispatchEvent(new Event('online')));await pause(400);assert.equal(count(`owner_id='${uid(4)}'`),2);await clean();
 pass('coda offline inviata una sola volta');console.log('PASS checkpoint WebKitGTK');
}finally{if(id)await wd('DELETE',`/session/${id}`).catch(()=>{});driver.kill();server.close();server.closeAllConnections();}
