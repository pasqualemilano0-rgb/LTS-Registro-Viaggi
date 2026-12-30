/** Synthetic local QA of the exact trip customer component and helper, no accounts or archives. */
import assert from 'node:assert/strict';import {createServer} from 'node:http';import {readFile,mkdir} from 'node:fs/promises';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';import {resolve,sep,extname} from 'node:path';
const root=resolve(fileURLToPath(new URL('../',import.meta.url))),base='/LTS-Registro-Viaggi/',pw=createRequire(import.meta.url)((process.env.LTS_BROWSER_PLAYWRIGHT||'/tmp/lts-browser-test')+'/node_modules/playwright');
const app=await readFile(resolve(root,'app.mjs'),'utf8'),section=app.slice(app.indexOf(' function tripCustomerAutocomplete('),app.indexOf(' refreshTripCustomerSuggestions=()=>'));
const cityFns=app.slice(app.indexOf('function citySuggestions('),app.indexOf('\nfunction editTrip(',app.indexOf('function citySuggestions(')));
const cache=app.slice(app.indexOf(' const getTripChoices='),app.indexOf('\n form.append(',app.indexOf(' const getTripChoices=')));
assert.ok(section.includes('function tripCustomerAutocomplete')&&cityFns.includes('autofillCity')&&cache.includes('combinedTripCustomerChoices'));
const server=createServer(async(q,r)=>{const u=new URL(q.url,'http://127.0.0.1');if(u.pathname===base+'qa.html')return r.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="'+base+'app.css"><div class="app-frame"><header class="topbar"><div><p class="eyebrow">REGISTRO VIAGGI · anteprima locale</p><b>Autista demo</b></div></header><main class="app-main"><h1>Inserisci viaggio</h1><p class="subtitle">Esempio sintetico · clientela fittizia</p><form id="form" class="trip-form"></form></main></div>');const f=resolve(root,u.pathname.slice(base.length));if(!u.pathname.startsWith(base)||!f.startsWith(root+sep))return r.writeHead(404).end();try{r.writeHead(200,{'Content-Type':extname(f)==='.mjs'?'text/javascript':extname(f)==='.css'?'text/css':'application/octet-stream'}).end(await readFile(f));}catch{r.writeHead(404).end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port+base;let count=0;
const out=process.env.LTS_QA_SCREENSHOTS||'';if(out)await mkdir(out,{recursive:true});
try {
 for(const [name,opts] of [['PC',{viewport:{width:1280,height:900}}],['Android',pw.devices['Pixel 7']]]){
  const browser=await pw.chromium.launch({headless:true,executablePath:process.env.LTS_CHROMIUM_EXECUTABLE,args:['--no-sandbox']});
  try {
   const ctx=await browser.newContext({...opts,serviceWorkers:'block'}),p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await ctx.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());await p.goto(url+'qa.html');
   await p.evaluate(async ({section,cityFns,cache})=>{
    const D=await import('/LTS-Registro-Viaggi/shared/domain.mjs'),M=await import('/LTS-Registro-Viaggi/shared/trip-customer-choices.mjs');
    const code=`
    const {combinedTripCustomerChoices,suggestTripCustomerChoices,uniqueTripCity}=M;
    const state={customers:[{name:'G ALFA DEMO',city:'NAPOLI',address:'VIA DEMO 1'},{name:'G ZETA DEMO',city:'SALERNO',address:'VIA DEMO 2'},{name:'BETA DEMO',city:'AVERSA'},{name:'MULTISEDE DEMO',city:'NOLA'},{name:'MULTISEDE DEMO',city:'CASORIA'},{name:'GAMMA DEMO',city:'CASERTA',address:'VIA LUNGA DEMO 3'},{name:'G BETA DEMO',city:'CASERTA',address:'VIA DEMO 4'},{name:'G DELTA DEMO',city:'NOLA',address:'VIA DEMO 5'},{name:'G FERRI DEMO',city:'AVELLINO',address:'VIA DEMO 6'},{name:'G EPSILON DEMO',city:'NAPOLI',address:'VIA DEMO 7'}],trips:Array.from({length:5},(_,i)=>({id:'V'+i,client:'G ZETA DEMO',city:'SALERNO',date:'2026-12-2'+i})),tariffs:[]},companyCustomers=[],companyRates=[];
    const form=document.querySelector('#form'),cityListId='trip-cities',suggestionRefreshes=[];let tripChoicesCache=null;
    ${cache}
    const el=(tag,attrs={},...children)=>{const n=document.createElement(tag);for(const[k,v]of Object.entries(attrs)){if(v==null||v===false)continue;if(k==='class')n.className=v;else if(k==='on')for(const [e,f]of Object.entries(v))n.addEventListener(e,f);else if(['hidden','value'].includes(k))n[k]=v;else n.setAttribute(k,String(v));}for(const c of children.flat(Infinity))if(c!=null)n.append(c instanceof Node?c:document.createTextNode(String(c)));return n;};
    const field=(label,name)=>{const input=el('input',{name,id:name});return {input,wrap:el('label',{class:'trip-field field'},el('span',{class:'field-label'},label),input)};};
    const datalist=(id,vs)=>el('datalist',{id},vs.map(value=>el('option',{value})));
    const unique=a=>[...new Set(a.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'it'));
    let cities=datalist(cityListId,[]);
    const client=field('Cliente','client'),city=field('Località','city'),second=field('Cliente seconda presa','secondClient'),secondCity=field('Località seconda presa','secondCity'),third=field('Cliente terza presa','extraClient3'),thirdCity=field('Località terza presa','extraCity3');
    let updates=0,keeps=0;const updateEstimate=()=>updates++,keepEditorScratchpad=()=>keeps++;
    ${cityFns}
    ${section}
    form.append(el('div',{class:'trip-fields'},tripCustomerAutocomplete(client,city),city.wrap),cities,el('section',{class:'second-pickup'},tripCustomerAutocomplete(second,secondCity,true),secondCity.wrap,datalist('second-cities',[])),el('section',{class:'second-pickup'},tripCustomerAutocomplete(third,thirdCity,'pickup-cities-3'),thirdCity.wrap,datalist('pickup-cities-3',[])));
    client.input.addEventListener('change',()=>autofillCity(client.input,city.input));second.input.addEventListener('change',()=>autofillCity(second.input,secondCity.input));third.input.addEventListener('change',()=>autofillCity(third.input,thirdCity.input));
    `;
    new Function('D','M',code)(D,M);
   },{section,cityFns,cache});
   const ck=async(v,label)=>{assert.ok(await v,label);count++;};
   const input=p.locator('input[name=client]'),city=p.locator('input[name=city]'),menu=p.locator('#trip-client-suggestions-main'),options=menu.locator('[role=option]');
   await input.fill('G');await menu.waitFor();await ck(options.first().innerText().then(s=>s.includes('G ZETA DEMO')&&s.includes('5 viaggi')),'frequent first');
   await ck(options.count().then(n=>n===7),'strict name initial');await ck(menu.evaluate(e=>e.scrollHeight>e.clientHeight),'scrolling compact menu');
   const [m,c]=await Promise.all([menu.boundingBox(),city.boundingBox()]);await ck(m.y+m.height<=c.y+1,'does not cover locality');
   if(out)await p.screenshot({path:resolve(out,'LTS_Suggerimenti_'+name+'.png'),fullPage:false});
   await options.first().dispatchEvent('pointerdown',{pointerType:'touch',pointerId:1,clientX:10,clientY:100,bubbles:true});await ck(input.inputValue().then(v=>v==='G'),'no selection on touch down');
   await options.first().dispatchEvent('pointermove',{pointerType:'touch',pointerId:1,clientX:10,clientY:165,bubbles:true});await options.first().dispatchEvent('pointerup',{pointerType:'touch',pointerId:1,clientX:10,clientY:165,bubbles:true});await options.first().dispatchEvent('click');await ck(input.inputValue().then(v=>v==='G'),'swipe does not select');
   await ck(menu.isVisible(),'list remains usable');if(name==='Android')await options.first().tap();else await options.first().click();
   await ck(input.inputValue().then(v=>v==='G ZETA DEMO'),'completed tap chooses');await ck(city.inputValue().then(v=>v==='SALERNO'),'correct locality');
   await input.fill('BETA DEMO');await ck(city.inputValue().then(v=>v===''),'old locality cleared immediately');await input.blur();await ck(city.inputValue().then(v=>v==='AVERSA'),'unique location filled');
   await input.fill('MULTISEDE DEMO');await input.blur();await ck(city.inputValue().then(v=>v===''),'multiple sites never select first automatically');
   await input.fill('GMAMA');await ck(options.first().innerText().then(s=>s.includes('GAMMA DEMO')&&s.includes('Nome simile')),'typo labelled');
   await input.fill('G');await input.press('ArrowUp');await ck(input.getAttribute('aria-activedescendant').then(v=>v?.endsWith('-6')),'arrow up from none -> last');await input.press('Escape');await ck(menu.isHidden(),'escape closes');
   await input.fill('');await ck(menu.getAttribute('aria-label').then(v=>v.includes('recent')),'empty input only history');await ck(options.count().then(n=>n===1),'no unrequested directory list');
   const s=p.locator('input[name=secondClient]'),sc=p.locator('input[name=secondCity]');await s.fill('BETA DEMO');await s.blur();await ck(sc.inputValue().then(v=>v==='AVERSA'),'second pickup autofill');await s.fill('MULTISEDE DEMO');await s.blur();await ck(sc.inputValue().then(v=>v===''),'second pickup also clears old location');
   const third=p.locator('input[name=extraClient3]'),tc=p.locator('input[name=extraCity3]'),tm=p.locator('#trip-client-suggestions-pickup-cities-3');await third.fill('BETA DEMO');await third.blur();await ck(tc.inputValue().then(v=>v==='AVERSA'),'third pickup autofill');await third.fill('GAMMA DEMO');await ck(tc.inputValue().then(v=>v===''),'third pickup clears old locality');await tm.locator('[role=option]').first().click();await ck(tc.inputValue().then(v=>v==='CASERTA'),'third pickup chooses correct locality');await ck(p.locator('#pickup-cities-3 option').first().getAttribute('value').then(v=>v==='CASERTA'),'third pickup updates its own locality list');
   await input.fill('');await city.fill('POMPEI');await input.click();await input.pressSequentially('BETA NUOVO');await ck(city.inputValue().then(v=>v==='POMPEI'),'locality typed before the client is kept');
   await city.fill('');await input.fill('G');await menu.waitFor();const below=await s.boundingBox();await p.mouse.move(below.x+20,below.y+10);await p.mouse.down();await ck(menu.isVisible(),'list does not collapse under a pressed control');await p.mouse.up();await menu.waitFor({state:'hidden'});await ck(s.evaluate(e=>e===document.activeElement),'pressed control receives focus');
   await ck(p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow');await ck(errors.length===0,'no page error '+JSON.stringify(errors));
   await ctx.close();
  }finally{await browser.close();}
 }
}finally{server.close();}
console.log(count+' verifiche Chromium PC/Android su componente reale estratto, senza account, archivio o rete esterna');
