import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const app=readFileSync(new URL('../app.mjs',import.meta.url),'utf8');
const css=readFileSync(new URL('../app.css',import.meta.url),'utf8');
const helper=app.match(/function festivePeriod\(\)\{[\s\S]*?\n\}/)?.[0]+';'+app.match(/function driverHeaderLogo\(festive\)\{[\s\S]*?\n\}/)?.[0];

test('solo logo autista natalizio, dal 20 dicembre al 6 gennaio inclusi',()=>{
 assert.ok(helper);
 for(const [date,seasonal] of [
  ['2026-12-19',false],['2026-12-20',true],['2026-12-25',true],
  ['2026-12-31',true],['2027-01-01',true],['2027-01-06',true],
  ['2027-01-07',false],['2027-07-14',false]
 ]){
  const tree=runInNewContext(helper+';driverHeaderLogo(festivePeriod())',{
   today:()=>date,el:(tag,attrs,...children)=>({tag,attrs,children})
  });
  assert.equal(tree.tag,seasonal?'span':'img',date);
  const logo=seasonal?tree.children[0]:tree;
  assert.equal(logo.attrs.src,'/LTS-Registro-Viaggi/assets/lts-logo.png');
  assert.equal(logo.attrs.alt,'LTS');
  if(seasonal)assert.equal(tree.attrs.class,'brand-logo--christmas');
 }
 assert.match(app,/class:'brand'\},driverHeaderLogo\(festive\)/);
 assert.match(app,/festive&&el\('p',\{class:'brand-holiday-greeting'\},'Buone feste!'\)/);
 assert.match(css,/\.brand-logo--christmas::after\{[^}]*position:absolute[^}]*pointer-events:none/);
});
