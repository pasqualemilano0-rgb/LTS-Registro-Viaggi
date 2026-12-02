/** Smart Scadenze interattive: card apribili, filtri, ordine per urgenza, dashboard apribile. Solo sorgenti, nessuna rete. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const ui=read('documenti/personal-expiry.mjs'),app=read('app.mjs'),docs=read('documenti/personal-documents.mjs');

test('lista: card apribili e accessibili, dettagli chiusi non raggiungibili',()=>{
 assert.match(ui,/el\('button','expiry-card-head expiry-card-toggle'\)/);
 assert.match(ui,/setAttribute\('aria-expanded'/);
 assert.match(ui,/setAttribute\('aria-controls','expiry-body-'\+r\.id\)/);
 assert.match(ui,/body\.toggleAttribute\('inert',!open\)/);
 assert.match(ui,/expanded\.set\(r\.id,open\)/,'scelta ricordata al refresh di ogni minuto');
 assert.match(ui,/trash\|\|levelOf\(r\)==='red'/,'urgenti aperte di default');
 assert.doesNotMatch(ui,/innerHTML|outerHTML|insertAdjacentHTML/);
});
test('lista: filtri per stato, ordine per urgenza, salto alla prossima scadenza',()=>{
 assert.match(ui,/aria-label','Filtra per stato'/);
 assert.match(ui,/c\.setAttribute\('aria-pressed'/);
 assert.match(ui,/function sortedRecords\(\)/);
 assert.match(ui,/return da-db;/);
 assert.match(ui,/function focusCard\(id\)/);
 assert.match(ui,/prefers-reduced-motion: reduce/);
 assert.match(ui,/Nessun documento in questo stato\./);
});
test('collegamento diretto #scadenze-<tipo> solo per tipi noti',()=>{
 assert.match(ui,/\/\^#scadenze-\(\[a-z\]\{2,20\}\)\$\/\.exec\(location\.hash\)/);
 assert.match(ui,/X\.KINDS\.some\(\(\[k\]\)=>k===deep\[1\]\)/);
 assert.match(docs,/\/\^#scadenze-\[a-z\]\{2,20\}\$\/\.test\(location\.hash\)/);
});
test('dashboard: card apribile con elenco e accessi diretti, senza dati sensibili in più',()=>{
 assert.match(app,/function documentExpiryCard\(\)/);
 assert.match(app,/el\('div',\{class:'doc-expiry-card',hidden:true\}\)/);
 assert.match(app,/class:'doc-expiry-head','aria-expanded'/);
 assert.match(app,/openDocumentExpiries\('scadenze-'\+row\.kind\)/);
 assert.match(app,/openDocumentExpiries\('notifiche'\)/);
 assert.match(app,/panel\.toggleAttribute\('inert',!documentExpiryOpen\)/);
 const card=app.slice(app.indexOf('async function paintDocumentExpiryCard'),app.indexOf('function documentExpiryCard()'));
 assert.doesNotMatch(card,/document_number|item\.label|notes/,'la cache della dashboard resta tipo + data');
});
test('schermata viaggi: card scadenze solo in fase arancione o rossa',()=>{
 const card=app.slice(app.indexOf('async function paintDocumentExpiryCard'),app.indexOf('function documentExpiryCard()'));
 assert.match(card,/if\(!counts\.total\|\|\(level!=='orange'&&level!=='red'\)\)\{card\.hidden=true;return;\}/);
 assert.ok(card.indexOf("level!=='orange'")<card.indexOf('card.hidden=false'),'nascosta prima di essere mostrata');
});
