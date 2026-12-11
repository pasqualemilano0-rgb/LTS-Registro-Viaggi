import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../app.mjs',import.meta.url),'utf8');
const css=readFileSync(new URL('../app.css',import.meta.url),'utf8');
test('correzione avviata dal Registro torna al Registro dopo il salvataggio',()=>{
 assert.match(app,/editFromRegister=tab==='register';/);
 assert.match(app,/const backToRegister=Boolean\(existing\)&&editFromRegister;/);
 assert.match(app,/if\(backToRegister\)navigate\('register',\{keepDraft:true\}\);else render\(\);/);
 assert.match(app,/repeatRoute[\s\S]{0,200}editFromRegister=false;/);
});
test('nessuna scheda "Ultimo salvato" nella pagina Inserisci viaggio',()=>{
 assert.doesNotMatch(app,/lastSavedTripId|last-saved|Ultimo salvato/);
 assert.doesNotMatch(css,/last-saved/);
 assert.match(app,/button\('Ripeti'|trip-repeat-action/);
});
test('dashboard admin: dopo il salvataggio la scheda modificata viene riportata in vista',()=>{
 const rec=readFileSync(new URL('../amministratore/driver-records.mjs',import.meta.url),'utf8');
 assert.match(rec,/card\.dataset\.recordId=String\(item\.id\)/);
 assert.match(rec,/operation==='update'&&kind===category[\s\S]{0,200}is-just-saved[\s\S]{0,80}scrollIntoView/);
 assert.match(readFileSync(new URL('../amministratore/driver-records.css',import.meta.url),'utf8'),/\.is-just-saved/);
});
