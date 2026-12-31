import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=f=>readFileSync(new URL('../amministratore/'+f,import.meta.url),'utf8');

test('driver menu hides phone numbers and keeps the native select as source of truth',()=>{
 const records=read('driver-records.mjs');
 assert.doesNotMatch(records,/driver\.name\+' · '\+\(driver\.phone/);
 assert.match(records,/setupDriverPicker\(choose\)/);
 assert.match(records,/dataset\.removed='1'/);
 assert.match(read('index.html'),/<select id="records-driver"/);
 assert.match(read('index.html'),/driver-picker\.css/);
});

test('driver picker: 48px rows, search, alphabetical order, removed group, change event',()=>{
 const js=read('driver-picker.mjs'),css=read('driver-picker.css');
 assert.match(css,/\.drv-option\{[^}]*height:48px/);
 assert.match(css,/\.drv-search\{[^}]*font-size:16px/);
 assert.match(js,/localeCompare\(b\.name,'it'/);
 assert.match(js,/Autisti rimossi/);
 assert.match(js,/new Event\('change',\{bubbles:true\}\)/);
 assert.doesNotMatch(js,/phone|telefon/i);
});
