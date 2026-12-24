import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const html=read('amministratore/index.html'),css=read('amministratore/admin-control-center-v1.css');
const shell=read('amministratore/admin-shell-v1.mjs'),pages=read('amministratore/admin-pages-v1.mjs'),nav=read('amministratore/dashboard-mobile-nav.mjs'),home=read('amministratore/control-center-home.mjs');

test('Fase A: sidebar a quattro gruppi con tutte le sezioni esistenti e i nuovi moduli dichiarati',()=>{
 assert.deepEqual([...html.matchAll(/data-nav-group="(\w+)">([^<]+)</g)].map(m=>m[2]),['AREA OPERATIVA','ANAGRAFICHE','AMMINISTRAZIONE','SISTEMA']);
 for(const id of ['overview-tab','report-tab','records-tab','nav-planning','nav-yard','customers-tab','management-tab','rates-tab','payroll-tab','analysis-tab','exports-tab','alerts-tab','security-tab','nav-status'])
  assert.equal(html.match(new RegExp('id="'+id+'"','g'))?.length,1,id);
 assert.match(html,/<img class="admin-nav-logo-img" src="\.\.\/assets\/lts-logo\.png"/);
 for(const id of ['nav-planning','nav-yard','nav-status'])assert.ok(nav.includes("'#"+id+"'"),'ordine desktop '+id);
});

test('Fase A: nessun dato dimostrativo, nessuna nuova fonte, sessione o archiviazione',()=>{
 for(const source of [html,shell,css,pages])assert.doesNotMatch(source,/Pasquale|V-00\d\d|DEMO \d|Autista 0\d|Cliente Alfa|20:45|dati dimostrativi/);
 for(const source of [shell,nav,pages])assert.doesNotMatch(source,/fetch\(|localStorage|sessionStorage|indexedDB|postMessage|account-access|token|innerHTML|insertAdjacentHTML/i);
 assert.doesNotMatch(css,/url\(|@import|https?:/);
 assert.match(html,/id="admin-planning-open" href="https:\/\/pasqualemilano0-rgb\.github\.io\/LTS-Smart-Planning\/" target="_blank" rel="noopener noreferrer"/);
 assert.match(html,/id="admin-yard-panel"[^>]*hidden/);assert.match(html,/id="admin-planning-panel"[^>]*hidden/);
 assert.match(home,/'Non disponibile','Smart Planning/);assert.match(home,/'Non attivo','Piazzale/);
 assert.match(home,/nodes\.attention\?\.replaceChildren\(\);nodes\.services\?\.replaceChildren\(\);/);
});

test('Fase A: palette, misure e stati del riferimento; Stato dei servizi riusa la verifica esistente',()=>{
 for(const color of ['#082A54','#103C6B','#00A6D7','#087CAB','#E90030','#F2F6FB','#112E4C','#627991','#DFE8F0','#16835D','#AD6B15'])assert.ok(css.includes(color),color);
 assert.match(css,/width:278px!important/);assert.match(css,/height:83px/);assert.match(css,/min-height:44px/);
 assert.match(css,/#dashboard\[data-shell="status"\] #security-console>:not\(#admin-status-console\)/);
 assert.match(html,/id="admin-services"/);assert.match(html,/id="admin-access"/);
 assert.match(shell,/security\.click\(\);\s*if\(dashboard\.dataset\.view!=='security'\)return;/);
 assert.match(html,/<meta name="theme-color" content="#082A54">/);
 assert.match(html,/admin-control-center-v1\.css\?v=20261222-admin-v1/);assert.match(html,/admin-shell-v1\.mjs\?v=20261222-admin-v1/);
});

test('Fase A: pagine interne con tabella + dettaglio, indicatori solo da fonti presenti e pulizia alla revoca',()=>{
 for(const view of ['trips','customers','drivers','rates','payroll','analysis','alerts','security','status'])assert.match(pages,new RegExp('\\b'+view+':\\{'),view);
 assert.match(pages,/const NA='Non disponibile'/);
 assert.match(pages,/if\(dashboard\.hidden\|\|dashboard\.inert\)\{page=null;action\.hidden=kpis\.hidden=true;kpis\.replaceChildren\(\);delete kpis\.dataset\.sig;showDetail\(null\);detail\.remove\(\);return;\}/);
 assert.match(pages,/attributeFilter:\['hidden','inert'/);
 assert.match(pages,/textContent:v/);assert.doesNotMatch(pages,/Smart Planning.*(Online|attivo)|Piazzale.*Online/);
 assert.match(html,/admin-pages-v1\.mjs\?v=20261222-admin-v1/);
 assert.match(css,/\[data-a1-master\]>#admin-page-detail\{grid-column:2/);
 for(const label of ['Fonte','Ultimo controllo','Stato','Azione'])assert.match(html,new RegExp('data-label="'+label+'"'));
 assert.match(html,/<td data-label="Stato"><span class="a1-chip" id="svc-reg-state">Non verificato<\/span>/);
});
