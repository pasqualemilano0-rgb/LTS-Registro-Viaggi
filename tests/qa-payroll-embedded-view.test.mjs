import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const html=read('amministratore/index.html'),report=read('amministratore/report.mjs'),docs=read('documenti/admin-documents.mjs');

test('embedded payroll panel has no duplicate element ids in the dashboard',()=>{
 const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
 const seen=new Set(),dup=ids.filter(id=>seen.has(id)||!seen.add(id));
 assert.deepEqual(dup,[]);
 for(const pid of ['notice','logout','refresh','login-form','mfa-code'])assert.match(html,new RegExp('data-pid="'+pid+'"'));
 assert.match(html,/id="admin-payroll-panel" class="payroll-embed"[^>]*hidden/);
 assert.match(html,/id="payroll-tab"/);
 assert.doesNotMatch(html,/<a href="\.\/buste-paga\/" class="admin-switch-button"/);
 assert.match(html,/id="payroll-classic-link"/);
});

test('payroll module is mounted lazily, only for a verified admin, and always unmounted',()=>{
 assert.match(report,/\['payroll','payroll-tab'/);
 assert.match(report,/import\('\.\.\/documenti\/admin-documents\.mjs'\)/);
 assert.match(report,/dataset\.view==='payroll'&&account\.isVerified\(\)&&account\.getRole\(\)==='admin'/);
 assert.match(report,/if\(view!=='payroll'\)unmountPayroll\(\)/);
 assert.match(report,/records\.reset\(\);unmountPayroll\(\);/);
 assert.doesNotMatch(report,/^import .*admin-documents/m);
 assert.match(docs,/export function mountPayrollAdmin\(root=document\)/);
 assert.match(docs,/lifecycle\.abort\(\);clearInterval\(refreshTimer\)/);
 assert.match(docs,/window\.addEventListener\('pageshow'[\s\S]*?listen\)/);
 assert.match(docs,/document\.addEventListener\('visibilitychange'[\s\S]*?listen\)/);
});

test('embedded stylesheet is generated from documents.css and scoped',()=>{
 const before=read('documenti/documents-embedded.css');
 execFileSync(process.execPath,[new URL('../scripts/build-payroll-embedded-css.mjs',import.meta.url).pathname]);
 assert.equal(read('documenti/documents-embedded.css'),before,'run node scripts/build-payroll-embedded-css.mjs');
 assert.doesNotMatch(before,/(^|\})\s*(html|body|:root|\*)\b/m);
 for(const line of before.split('\n').filter(l=>l&&!l.startsWith('/*')&&!l.startsWith(' ')&&!l.startsWith('}')&&!l.startsWith('@')))
  assert.match(line,/^(\.payroll-embed|\d+%|from|to)/,line.slice(0,80));
});
