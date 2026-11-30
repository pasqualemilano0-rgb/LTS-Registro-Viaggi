/**
 * Anti-framing guard for pages that show private documents or take credentials.
 * GitHub Pages cannot send X-Frame-Options, and "frame-ancestors" is ignored in a
 * <meta> CSP, so the page itself refuses to run inside another page (same policy
 * as the register and administrator entry points). Safe to import in Node tests.
 */
const HOME='/LTS-Registro-Viaggi/';

export function isFramed(win=globalThis.window){
  try{return Boolean(win&&win.top&&win.self&&win.top!==win.self);}
  catch{return true;} // a cross-origin top window throws: that is a frame
}

/** Returns true (and replaces the page) when framed; callers must then stop. */
export function denyFramedPage(win=globalThis.window,doc=globalThis.document){
  if(!isFramed(win))return false;
  try{
    const main=doc.createElement('main');
    main.setAttribute('role','alert');
    const title=doc.createElement('h1');title.textContent='Apri LTS direttamente';
    const text=doc.createElement('p');
    text.textContent='Per sicurezza questa pagina non è disponibile dentro altri siti.';
    const link=doc.createElement('a');
    link.href=new URL(HOME,win.location.href).href;link.target='_top';link.rel='noopener noreferrer';
    link.textContent='Apri LTS nel browser';
    main.append(title,text,link);
    doc.body.replaceChildren(main);
  }catch{try{doc.documentElement.hidden=true;}catch{}}
  return true;
}
