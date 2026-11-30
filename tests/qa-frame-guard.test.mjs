/** Pages with private documents or password entry refuse to run inside a frame. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isFramed,denyFramedPage} from '../frame-guard.mjs';

function fakeDocument(){
  const node=tag=>({tag,children:[],attrs:{},append(...items){this.children.push(...items);},
    setAttribute(name,value){this.attrs[name]=value;}});
  return {createElement:node,body:{children:['original'],replaceChildren(...items){this.children=items;}},
    documentElement:{hidden:false}};
}
const topWindow=()=>{const win={location:{href:'https://pasqualemilano0-rgb.github.io/LTS-Registro-Viaggi/documenti/'}};win.top=win;win.self=win;return win;};

test('a top-level page is left alone',()=>{
  const doc=fakeDocument();
  assert.equal(denyFramedPage(topWindow(),doc),false);
  assert.deepEqual(doc.body.children,['original']);
});

test('Node and test environments without a window are not treated as framed',()=>{
  assert.equal(isFramed(undefined),false);
  assert.equal(isFramed({}),false);
});

test('a framed page is replaced by a link that opens LTS at top level',()=>{
  const win=topWindow();win.top={};
  const doc=fakeDocument();
  assert.equal(denyFramedPage(win,doc),true);
  const [main]=doc.body.children;
  const link=main.children.at(-1);
  assert.equal(main.attrs.role,'alert');
  assert.equal(link.href,'https://pasqualemilano0-rgb.github.io/LTS-Registro-Viaggi/');
  assert.equal(link.target,'_top');
  assert.equal(link.rel,'noopener noreferrer');
});

test('a cross-origin top window (property access throws) counts as framed',()=>{
  const win={get top(){throw new DOMException('blocked','SecurityError');},self:{}};
  assert.equal(isFramed(win),true);
});

test('every private-document and password page stops before registering anything',()=>{
  for(const file of ['documenti/driver-documents.mjs','documenti/personal-documents.mjs',
    'documenti/admin-documents.mjs','recupera-password.mjs']){
    const source=readFileSync(new URL('../'+file,import.meta.url),'utf8');
    const guard=source.indexOf("if(denyFramedPage())throw new Error('Pagina non disponibile in un frame.');");
    assert.ok(guard>0,file+' missing frame guard');
    assert.ok(source.slice(0,guard).includes("import {denyFramedPage} from"),file+' guard not imported');
    for(const effect of ['addEventListener(','fetch(','setInterval(','.getItem(']){
      const first=source.indexOf(effect);
      assert.ok(first===-1||first>guard,file+' runs '+effect+' before the frame guard');
    }
  }
});
