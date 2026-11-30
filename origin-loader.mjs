/** Sole static module for account-bearing entry points. Application modules are
 * not evaluated until the top-level location has passed the local origin lock.
 * Backend JWT/session/device checks remain the actual authorization boundary. */
const BASE='/LTS-Registro-Viaggi/';
const OFFICIAL='https://pasqualemilano0-rgb.github.io';
const QA='https://lts-test-pr205.pasqualemilano0.workers.dev';
const loader=[...document.scripts].find(script=>script.type==='module'&&script.dataset.originModules&&
 new URL(script.src,document.baseURI).pathname.endsWith('/origin-loader.mjs'));
if(!loader)throw Error('Configurazione origine LTS non valida.');
function trusted(){
 try{
  const url=new URL(location.href);
  if(url.username||url.password)return false;
  if(url.origin===OFFICIAL)return url.pathname.startsWith(BASE);
  if(url.origin===QA)return loader.dataset.originEnvironment==='qa';
  return ['http:','https:'].includes(url.protocol)&&['127.0.0.1','localhost','[::1]'].includes(url.hostname);
 }catch{return false;}
}
if(!trusted()){
 const main=document.createElement('main');main.setAttribute('role','alert');
 const heading=document.createElement('h1');heading.textContent='Indirizzo LTS non autorizzato';
 const note=document.createElement('p');note.textContent='Non inserire credenziali. Apri LTS solo dal sito ufficiale.';
 const link=document.createElement('a');link.href=OFFICIAL+BASE;link.rel='noopener noreferrer';link.textContent='Apri LTS ufficiale';
 main.append(heading,note,link);document.body.replaceChildren(main);
}else{
 const local=value=>(value||'').trim().split(/\s+/).filter(Boolean).map(entry=>{
  const url=new URL(entry,document.baseURI);
  if(url.origin!==location.origin||url.username||url.password)throw Error('Modulo LTS non autorizzato.');
  if(location.origin===OFFICIAL&&!url.pathname.startsWith(BASE))throw Error('Percorso modulo LTS non autorizzato.');
  return url;
 });
 const modules=local(loader.dataset.originModules);
 // Performance Boost: warm the static dependency graph in parallel with the
 // entry module, only after the origin check (never as static HTML preloads).
 for(const url of local(loader.dataset.originPreload)){
  const link=document.createElement('link');link.rel='modulepreload';link.href=url.href;document.head.append(link);
 }
 await Promise.all(modules.map(url=>import(url.href)));
}
