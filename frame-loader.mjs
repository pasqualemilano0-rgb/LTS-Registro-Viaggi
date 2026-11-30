/**
 * First and only static module loaded by sensitive GitHub Pages entry points.
 * Application modules are imported only after the anti-framing decision, so a
 * future side effect in one of their dependencies cannot run inside a frame.
 */
import {denyFramedPage,denyUnofficialPrivatePage} from './frame-guard.mjs';

const loader=[...document.scripts].find(script=>
 script.type==='module'&&script.dataset.frameModules&&
 new URL(script.src,document.baseURI).pathname.endsWith('/frame-loader.mjs'));
if(!loader)throw new Error('Configurazione pagina protetta non valida.');

if(!denyFramedPage()){
 if(denyUnofficialPrivatePage())throw Error('Indirizzo LTS non autorizzato.');
 const modules=loader.dataset.frameModules.trim().split(/\s+/).map(entry=>{
  const url=new URL(entry,document.baseURI);
  if(url.origin!==location.origin)throw new Error('Modulo pagina protetta non autorizzato.');
  return url;
 });
 // Preserve the original parallel module loading: the payroll fallback may
 // activate the personal tab while both entry modules are being initialized.
 await Promise.all(modules.map(url=>import(url.href)));
}
