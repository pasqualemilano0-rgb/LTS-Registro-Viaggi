/** Browser checks of the isolated, entirely synthetic passkey UX. No biometrics or accounts. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
const pw=createRequire(import.meta.url)((process.env.LTS_BROWSER_PLAYWRIGHT||'/tmp/lts-browser-test')+'/node_modules/playwright');
const engine=process.env.LTS_BROWSER_ENGINE==='webkit'?'webkit':'chromium';
const cases=engine==='webkit'?[['iPhone-WebKit',pw.devices['iPhone 13']]]:[['PC',{viewport:{width:1280,height:900}}],['Android',pw.devices['Pixel 7']],['Android-320',{...pw.devices['Pixel 7'],viewport:{width:320,height:640}}],['Android-360',{...pw.devices['Pixel 7'],viewport:{width:360,height:800}}],['Android-landscape',{...pw.devices['Pixel 7'],viewport:{width:915,height:412}}]];
const file=pathToFileURL(fileURLToPath(new URL('../docs/qa/passkey-v1/anteprima.html',import.meta.url))).href;
const output=process.env.LTS_QA_SCREENSHOTS||'';
if(output)await mkdir(output,{recursive:true});
let count=0;
const browser=await pw[engine].launch({headless:true,...(engine==='chromium'?{args:['--no-sandbox']}: {})});
try {
 for(const [name,opts] of cases){
  const ctx=await browser.newContext({...opts,serviceWorkers:'block'}),p=await ctx.newPage();
  const errors=[],network=[];
  await p.addInitScript(()=>{
    window.__qaCredentialCalls=[];
    for(const method of ['create','get','store','preventSilentAccess']){
      if(navigator.credentials && typeof navigator.credentials[method]==='function'){
        Object.defineProperty(navigator.credentials,method,{value(){window.__qaCredentialCalls.push(method);throw Error('Credential API called in demo');}});
      }
    }
  });
  p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(/^https?:/u.test(r.url()))network.push(r.url())});
  await ctx.route(/^https?:/u,r=>r.abort());
  // WebKit can fail to open file:// with the offline network process enabled.\n  // Android Chromium remains truly offline; WebKit still blocks every HTTP(S) request.\n  if(engine==='chromium')await ctx.setOffline(true);
  await p.goto(file);
  const ck=async(v,label)=>{assert.ok(await v,name+': '+label);count++};
  const button=label=>p.getByRole('button',{name:label,exact:true});
  const press=async label=>{const b=button(label);if(opts.hasTouch)await b.tap();else await b.click()};
  const sees=txt=>p.getByText(txt,{exact:true}).isVisible();
  const header=async txt=>{
    const visible=await p.getByRole('heading',{name:txt,exact:true}).isVisible();
    await ck(p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow: '+txt);
    await ck(p.locator('button').evaluateAll(bs=>bs.every(b=>b.getBoundingClientRect().height>=48)),'48px touch targets: '+txt);
    await ck(sees('BOZZA · SOLO SIMULAZIONE'),'warning: '+txt);
    return visible;
  };
  await ck(sees('BOZZA · SOLO SIMULAZIONE'),'prominent mock warning');
  await ck(header('Bentornato'),'login screen');
  await press('Accedi con passkey (demo)');
  await ck(sees('Nessuna passkey demo. Usa le credenziali.'),'no registered demo passkey');
  await press('Usa numero e password (demo)');
  await ck(header('Profilo · Sicurezza'),'password fallback');
  await ck(sees('Non attiva'),'initial state disabled');
  await press('Attiva accesso biometrico');
  await ck(header('Attiva la passkey'),'enrollment confirmation');
  if(output)await p.screenshot({path:resolve(output,'LTS_Passkey_'+name+'_attivazione.png')});
  await press('Annulla');await ck(sees('Non attiva'),'cancel enrollment');
  await press('Attiva accesso biometrico');await press('Simula conferma');
  await ck(sees('Attiva nella demo'),'enrolled only in mock');
  await press('Esci dalla demo');await press('Accedi con passkey (demo)');
  await ck(header('Verifica accesso'),'system prompt simulation');
  if(output)await p.screenshot({path:resolve(output,'LTS_Passkey_'+name+'_accesso.png')});
  await press('Annulla');await ck(button('Usa numero e password (demo)').isVisible(),'cancel login fallback');
  await press('Accedi con passkey (demo)');await press('Simula conferma');
  await ck(sees('Verifica simulata completata. Nessun accesso reale.'),'explicit simulated outcome');
  await press('Rimuovi passkey demo');await ck(header('Rimuovere la passkey?'),'revocation confirmation');
  await press('Annulla');await ck(sees('Attiva nella demo'),'cancel revocation');
  await press('Rimuovi passkey demo');await press('Conferma rimozione demo');await ck(sees('Non attiva'),'revoked mock passkey');
  await press('Esci dalla demo');await press('Accedi con passkey (demo)');await ck(sees('Nessuna passkey demo. Usa le credenziali.'),'password fallback after revocation');
  await ck(p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'responsive no horizontal overflow');
  await press('Usa numero e password (demo)');
  await press('Attiva accesso biometrico');
  await press('Simula conferma');
  await ck(sees('Attiva nella demo'),'enrol before reload');
  await ck(p.evaluate(()=>window.__qaCredentialCalls.length===0),'no credential API calls before reload');
  await p.reload();
  await ck(header('Bentornato'),'reload resets mock');
  await press('Accedi con passkey (demo)');
  await ck(sees('Nessuna passkey demo. Usa le credenziali.'),'no persisted login after reload');
  await ck(p.locator('input,form').count().then(n=>n===0),'no real credentials accepted');
  await ck(p.evaluate(()=>window.__qaCredentialCalls.length===0),'no WebAuthn/credential API calls');
  await ck(p.evaluate(()=>{try{return localStorage.length===0 && sessionStorage.length===0;}catch(e){return e.name==='SecurityError';}}),'no accessible persisted session');
  await ck(network.length===0,'no network traffic');
  await ck(errors.length===0,'no browser errors '+JSON.stringify(errors));
  await ctx.close();
 }
}finally{await browser.close();}
console.log(count+' PASS '+engine+' isolated Passkey mock UI checks');
