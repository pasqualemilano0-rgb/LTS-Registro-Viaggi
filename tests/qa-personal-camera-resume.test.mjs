import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const ui=read('documenti/personal-expiry.mjs');
const lifecycle=ui.slice(ui.indexOf('const PICKER_TIMEOUT='),ui.indexOf('/* ------------------------------------------------------------- records */'));
function fixture(){
 let time=0,owner='driver:A',verified=true,callback;
 const dialog={open:true,hidden:false,inert:false,close(){this.open=false;}};
 const document={hidden:false,querySelectorAll:()=>[dialog]};
 const api=runInNewContext(lifecycle+'\n;({armPicker,resumePicker,clear,resetPicker})',{
  Date:{now:()=>time},document,account:{getAccountId:()=>owner},
  active:()=>verified&&!document.hidden,
  setTimeout:fn=>{callback=fn;return 1;},clearTimeout:()=>{},
  generation:0,push:{pending:null},busy:false,records:[],attachments:{},filter:'all',expanded:new Map(),$:()=>null
 });
 return {dialog,document,api,advance:ms=>{time+=ms;},changeOwner:()=>{owner='driver:B';},deny:()=>{verified=false;},expire:()=>callback()};
}
test('camera foreground: retain same editor and reveal only after ready',()=>{
 const f=fixture();f.api.armPicker(f.dialog);
 f.document.hidden=true;f.api.clear({preservePicker:true});
 assert.equal(f.dialog.open,true);assert.equal(f.dialog.hidden,true);assert.equal(f.dialog.inert,true);
 f.api.resumePicker();assert.equal(f.dialog.hidden,true);
 f.document.hidden=false;f.api.resumePicker();
 assert.equal(f.dialog.open,true);assert.equal(f.dialog.hidden,false);assert.equal(f.dialog.inert,false);
 f.document.hidden=true;f.api.clear({preservePicker:true});assert.equal(f.dialog.open,false);
});
test('normal background, true navigation and lock close editor',()=>{
 for(const armed of [false,true]){
  const f=fixture();if(armed)f.api.armPicker(f.dialog);
  f.document.hidden=true;f.api.clear(armed?{}:{preservePicker:true});
  assert.equal(f.dialog.open,false);
 }
});
test('changed owner, failed verification or expired picker cannot restore',()=>{
 for(const invalidate of [f=>f.changeOwner(),f=>f.deny(),f=>f.advance(300001)]){
  const f=fixture();f.api.armPicker(f.dialog);f.document.hidden=true;f.api.clear({preservePicker:true});
  invalidate(f);f.document.hidden=false;f.api.resumePicker();assert.equal(f.dialog.open,false);
 }
});
test('timeout clears suspended editor and cancellation clears picker',()=>{
 const f=fixture();f.api.armPicker(f.dialog);f.document.hidden=true;f.api.clear({preservePicker:true});
 f.expire();assert.equal(f.dialog.open,false);
 const g=fixture();g.api.armPicker(g.dialog);g.api.resetPicker();g.document.hidden=true;
 g.api.clear({preservePicker:true});assert.equal(g.dialog.open,false);
});
test('real wiring requires trusted picker and verified-ready event',()=>{
 assert.match(ui,/for\(const input of \[front\.upload,back\.upload\]\)/);
 assert.match(ui,/if\(event\.isTrusted\)armPicker\(dialog\)/);
 assert.match(ui,/input\.addEventListener\('cancel',settled\)/);
 assert.match(ui,/window\.addEventListener\('lts-documents-ready',resumePicker\)/);
 assert.match(ui,/window\.addEventListener\('lts-documents-unavailable',\(\)=>clear\(\)\)/);
 assert.match(ui,/lts-account-locked',\(\)=>\{clear\(\)/);
 const docs=read('documenti/personal-documents.mjs');
 assert.match(docs,/if\(document\.hidden\)\{clear\(\);hideExpiry\(\{preservePicker:true\}\)/);
 assert.match(docs,/window\.addEventListener\('pagehide',event=>\{clear\(\);hideExpiry\(\{preservePicker:event\.persisted===true\}\);\}/);
 const driver=read('documenti/driver-documents.mjs');
 assert.ok(driver.indexOf('await account.verifySession()')<driver.indexOf("window.dispatchEvent(new Event('lts-documents-ready'))"));
 assert.match(driver,/function locked[\s\S]*?lts-documents-unavailable/);
 assert.doesNotMatch(lifecycle,/localStorage|sessionStorage|indexedDB/);
 assert.match(driver,/\{transient:error\.offline===true\|\|error\.serviceUnavailable===true\}/);
 assert.match(driver,/if\(!transient\)window\.dispatchEvent\(new Event\('lts-documents-unavailable'\)\)/);
 assert.match(ui,/removeEventListener\('visibilitychange',onHide\)/);
 assert.match(driver,/retries<5/);
});
