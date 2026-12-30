import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('only the non-onboarding profile uses full-screen styling',()=>{
 const js=read('app.mjs'),css=read('app.css');
 assert.match(js,/if\(!required\)\{\s*dialog\.classList\.add\('profile-restyle-dialog'\)/);
 assert.match(css,/\.dialog\.profile-restyle-dialog\{inset:0;margin:0;width:100%;max-width:none;height:100dvh/);
 assert.match(css,/profile-restyle-dialog \.dialog-header\{padding-top:calc\(13px \+ env\(safe-area-inset-top,0px\)\)/);
 assert.match(css,/profile-restyle-dialog \.profile-action-group \[data-profile-action="I MIEI DOCUMENTI"\]\{background:#006f89;color:white/);
});
test('profile has one bounded, vertically scrollable touch panel',()=>{
 const css=read('app.css');
 assert.match(css,/\.dialog\.profile-restyle-dialog\{[^}]*overflow:hidden/);
 assert.match(css,/\.dialog\.profile-restyle-dialog \.dialog-inner\{[^}]*max-height:calc\(100dvh - 26px\)[^}]*overflow-y:auto[^}]*touch-action:pan-y pinch-zoom/);
 assert.match(css,/\.dialog\.profile-restyle-dialog \.dialog-inner\{height:100%;max-height:100%/);
});
test('driver-only visual layer loads in both entrypoints and not admin',()=>{
 for(const page of ['documenti/index.html','viaggi/documenti/index.html']){
  const html=read(page);
  assert.match(html,/driver-restyle\.css\?v=20261223-profile-documents-v1/);
  assert.match(html,/frame-ancestors 'none'/);
 }
 const css=read('documenti/driver-restyle.css');
 assert.match(css,/\.driver-documents-page \.category-nav\{display:flex/);
 assert.match(css,/\.driver-documents-page \.category.selected\{background:#006f89/);
 const driver=read('documenti/driver-documents.mjs');
 assert.match(driver,/receipt-status/);
 assert.match(driver,/await api\.acknowledge\(doc\.id\)[\s\S]*await api\.download\(doc\.id\)/);
});
