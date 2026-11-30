import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {isTrustedPrivatePage,denyUnofficialPrivatePage} from '../frame-guard.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const source=read('account-access.mjs');
const start=source.indexOf('const OFFICIAL_LTS=');
const end=source.indexOf('export function isEnabled()',start);
assert.ok(start>=0&&end>start);
const official='https://pasqualemilano0-rgb.github.io/LTS-Registro-Viaggi/';
const qa='https://lts-test-pr205.pasqualemilano0.workers.dev/';
const prodAuth='https://otrqynkscpbeyuvdlgpg.supabase.co/functions/v1/lts-phone-auth';
const qaAuth='https://sywxretbfgwxwhvdcknq.supabase.co/functions/v1/lts-phone-auth';
const accountGuard=runtime=>vm.runInNewContext(
 source.slice(start,end).replaceAll('export function','function')+
 '\n({isOfficialAccountPage,denyUnofficialAccountPage})',{runtime,URL});
const production=accountGuard({accountAuth:{loginEndpoint:prodAuth}});
const qaBuild=accountGuard({environment:'qa',accountAuth:{loginEndpoint:qaAuth}});
const loc=href=>({href});

test('official driver and admin routes, offline URLs and synthetic loopback remain accepted',()=>{
 for(const href of [official,official+'viaggi/?accesso=manuale',official+'amministratore/',
  official+'documenti/', 'http://127.0.0.1:1234/LTS-Registro-Viaggi/', 'http://localhost:3000/']){
  assert.equal(production.isOfficialAccountPage(loc(href)),true,href);
  assert.equal(isTrustedPrivatePage(loc(href)),true,href);
 }
});

test('unapproved public hosts, lookalikes, unrelated Pages paths and non-HTTPS production fail closed',()=>{
 for(const href of ['https://lts-clone.invalid/LTS-Registro-Viaggi/',
  'https://pasqualemilano0-rgb.github.io.evil.invalid/LTS-Registro-Viaggi/',
  'https://pasqualemilano0-rgb.github.io:8443/LTS-Registro-Viaggi/',
  'http://pasqualemilano0-rgb.github.io/LTS-Registro-Viaggi/',
  'https://pasqualemilano0-rgb.github.io/another-app/',
  'https://pasqualemilano0-rgb.github.io/LTS-Registro-Viaggi-evil/',
  'https://user@pasqualemilano0-rgb.github.io/LTS-Registro-Viaggi/',
  'https://localhost.evil.invalid/','file:///LTS-Registro-Viaggi/index.html','data:text/html,clone']){
  assert.equal(production.isOfficialAccountPage(loc(href)),false,href);
  assert.equal(isTrustedPrivatePage(loc(href)),false,href);
 }
 assert.equal(production.isOfficialAccountPage(null),false);
 assert.equal(isTrustedPrivatePage(null),false);
});

test('QA account guard accepts only explicitly isolated QA configuration',()=>{
 assert.equal(production.isOfficialAccountPage(loc(qa)),false);
 assert.equal(qaBuild.isOfficialAccountPage(loc(qa)),true);
 assert.equal(accountGuard({environment:'qa',accountAuth:{loginEndpoint:prodAuth}}).isOfficialAccountPage(loc(qa)),false);
 assert.equal(isTrustedPrivatePage(loc(qa)),true);
});

function fakeDoc(){
 const node=()=>({children:[],setAttribute(){},append(...items){this.children.push(...items)}});
 return {createElement:node,body:{children:[],replaceChildren(...items){this.children=items}},documentElement:{hidden:false}};
}
test('unapproved origin is replaced with a warning and fixed official link, not an attacker-relative link',()=>{
 for(const deny of [production.denyUnofficialAccountPage,denyUnofficialPrivatePage]){
  const doc=fakeDoc();
  assert.equal(deny({location:loc('https://lts-clone.invalid/LTS-Registro-Viaggi/')},doc),true);
  const main=doc.body.children[0],link=main.children.at(-1);
  assert.equal(link.href,official);
  assert.match(main.children[0].textContent,/non autorizzato/i);
  assert.equal(link.rel,'noopener noreferrer');
 }
});

test('account page and document loader guards precede application initialization',()=>{
 const app=read('app.mjs'),admin=read('amministratore/admin.mjs'),loader=read('frame-loader.mjs');
 const originLoader=read('origin-loader.mjs'),root=read('index.html'),adminHtml=read('amministratore/index.html');
 assert.ok(app.indexOf('if(accountAccess.denyUnofficialAccountPage())')>=0);
 assert.ok(app.indexOf('if(accountAccess.denyUnofficialAccountPage())')<app.indexOf("const root = document.querySelector('#app')"));
 assert.ok(admin.indexOf('if(account.denyUnofficialAccountPage())')>=0);
 assert.ok(admin.indexOf('if(account.denyUnofficialAccountPage())')<admin.indexOf('const companyView=setupReport(account)'));
 assert.ok(loader.indexOf('if(denyUnofficialPrivatePage())')>=0);
 assert.ok(loader.indexOf('if(denyUnofficialPrivatePage())')<loader.indexOf('await Promise.all(modules.map(url=>import(url.href)))'));
 assert.match(root,/origin-loader[.]mjs[^>]+data-origin-modules="\/LTS-Registro-Viaggi\/app[.]mjs/);
 assert.match(adminHtml,/origin-loader[.]mjs[^>]+data-origin-modules="[^"]*admin[.]mjs/);
 assert.ok(originLoader.indexOf('if(!trusted())')<originLoader.indexOf('await Promise.all(modules.map(url=>import(url.href)))'));
 assert.match(source,/if\(typeof window!=='undefined'&&!isOfficialAccountPage\(window\.location\)\)throw/);
});

function accountUrl(runtime){
 const s=source.indexOf('function url(which){'),e=source.indexOf('function valid(data){',s);
 return vm.runInNewContext(source.slice(s,e)+'\nurl',{URL,runtime,isEnabled:()=>true});
}
test('account transport pins exact API route and port even within the valid backend hostname',()=>{
 const base='https://otrqynkscpbeyuvdlgpg.supabase.co';
 assert.equal(accountUrl({accountAuth:{loginEndpoint:prodAuth}})('loginEndpoint'),prodAuth);
 for(const loginEndpoint of [base+'/functions/v1/lts-account-state',
  'https://otrqynkscpbeyuvdlgpg.supabase.co:8443/functions/v1/lts-phone-auth',prodAuth+'?redirect=evil',
  'https://lts-clone.invalid/functions/v1/lts-phone-auth']){
  assert.throws(()=>accountUrl({accountAuth:{loginEndpoint}})('loginEndpoint'),/non configurato/);
 }
});

function docEndpoint(file,name,runtime){
 const src=read(file),begin=src.indexOf('function '+name+'(){'),end=src.indexOf('\n}',begin)+2;
 assert.ok(begin>=0&&end>begin);
 return vm.runInNewContext(src.slice(begin,end)+'\n'+name,{URL,runtime,PATH:'/functions/v1/lts-driver-documents'});
}
test('document endpoints cannot be moved together to an attacker-controlled Auth and reject redirects',()=>{
 for(const [file,name,key,prodPath,qaPath] of [
  ['documenti/document-api.mjs','payrollEndpoint','payrollEndpoint','lts-payroll','lts-payroll-secure-qa'],
  ['documenti/personal-api.mjs','personalEndpoint','personalDocumentsEndpoint','lts-driver-documents','lts-driver-documents']
 ]){
  const prod='https://otrqynkscpbeyuvdlgpg.supabase.co/functions/v1/'+prodPath;
  const q='https://sywxretbfgwxwhvdcknq.supabase.co/functions/v1/'+qaPath;
  assert.equal(docEndpoint(file,name,{accountAuth:{loginEndpoint:prodAuth,[key]:prod}})(),prod);
  assert.equal(docEndpoint(file,name,{environment:'qa',accountAuth:{loginEndpoint:qaAuth,[key]:q}})(),q);
  for(const rt of [
   {accountAuth:{loginEndpoint:'https://lts-clone.invalid/functions/v1/lts-phone-auth',[key]:'https://lts-clone.invalid/functions/v1/'+prodPath}},
   {accountAuth:{loginEndpoint:qaAuth,[key]:q}},
   {environment:'qa',accountAuth:{loginEndpoint:prodAuth,[key]:prod}}
  ]){
   if(name==='payrollEndpoint')assert.throws(()=>docEndpoint(file,name,rt)());
   else assert.equal(docEndpoint(file,name,rt)(),null);
  }
  assert.match(read(file),/redirect:'error',referrerPolicy:'no-referrer'/);
 }
});
