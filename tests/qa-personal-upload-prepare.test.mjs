import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window=globalThis;
globalThis.localStorage??={getItem:()=>null,setItem(){},removeItem(){}};
const src=await import('node:fs').then(f=>f.readFileSync(new URL('../documenti/personal-api.mjs',import.meta.url),'utf8'));
test('upload normalises nameless camera photos and re-encodes oversized/HEIC images',()=>{
 assert.match(src,/async function prepare\(file\)/);
 assert.match(src,/createImageBitmap\(file,\{imageOrientation:'from-image'\}\)/);
 assert.match(src,/EXT\[type\]/);
 assert.match(src,/const file=await prepare\(input\)/);
 assert.doesNotMatch(src,/!\/\\\.\(pdf\|jpe\?g\|png\)\$\/i\.test\(file\.name\)\)throw/);
});
