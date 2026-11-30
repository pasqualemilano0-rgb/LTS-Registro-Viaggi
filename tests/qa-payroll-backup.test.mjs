/** Synthetic-only tests for the encrypted payroll backup tool. No network, no real data. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {encryptBackup,decryptBackup,verifyBundle,insideGitRepository,sha256,MAGIC}
 from '../scripts/payroll-backup.mjs';

const PASS='synthetic-passphrase-for-tests-only';
const driver='00000000-0000-4000-8000-00000000000a',id='d0000000-0000-4000-8000-000000000001';
const pdf=Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n','latin1');
function bundle(bytes=pdf){
 const object_path=driver+'/2026/'+id+'.pdf';
 return {format:'lts-payroll-backup/1',tables:{
  lts_payroll_documents:[{id,driver_id:driver,document_year:2026,object_path,file_size:pdf.length,sha256_hex:sha256(pdf),state:'archived'}],
  lts_payroll_audit:[{id:1,document_id:id,event:'upload'}],lts_payroll_test_allowlist:[]},
  files:{[object_path]:bytes.toString('base64')}};
}

test('encrypted backup round-trips and verifies every PDF hash',()=>{
 const plain=Buffer.from(JSON.stringify(bundle()));
 const file=encryptBackup(plain,PASS);
 assert.equal(file.subarray(0,MAGIC.length).toString(),MAGIC);
 assert.equal(file.includes(Buffer.from('%PDF-')),false,'PDF bytes never in clear');
 assert.equal(file.includes(Buffer.from(driver)),false,'identifiers never in clear');
 const back=JSON.parse(decryptBackup(file,PASS));
 assert.deepEqual(verifyBundle(back),{ok:true,documents:1,files:1,personal:0,problems:[]});
});
test('wrong passphrase and any tampering are rejected',()=>{
 const file=encryptBackup(Buffer.from(JSON.stringify(bundle())),PASS);
 assert.throws(()=>decryptBackup(file,PASS+'x'),/authentication failed/);
 for(const at of [MAGIC.length+5,file.length-40,file.length-1]){
  const bad=Buffer.from(file);bad[at]^=1;
  assert.throws(()=>decryptBackup(bad,PASS));
 }
 assert.throws(()=>encryptBackup(Buffer.from('x'),'short'),/at least 16/);
});
test('verification detects modified, missing and orphan PDFs',()=>{
 const changed=Buffer.from(pdf);changed[10]^=1;
 assert.match(verifyBundle(bundle(changed)).problems.join(),/SHA-256 mismatch/);
 const missing=bundle();missing.files={};
 assert.match(verifyBundle(missing).problems.join(),/PDF missing/);
 const orphan=bundle();orphan.files['x/2026/y.pdf']=pdf.toString('base64');
 assert.match(verifyBundle(orphan).problems.join(),/orphan object/);
 const moved=bundle();moved.tables.lts_payroll_documents[0].object_path='other/'+id+'.pdf';
 assert.equal(verifyBundle(moved).ok,false);
});
test('refuses to place backups inside a git repository',()=>{
 assert.equal(insideGitRepository(new URL('../scripts/x.ltsbak',import.meta.url).pathname),true);
 const outside=mkdtempSync(join(tmpdir(),'lts-backup-'));
 assert.equal(insideGitRepository(join(outside,'x.ltsbak')),false);
 assert.equal(existsSync(join(outside,'x.ltsbak')),false);
});
test('backup tool source never embeds secrets or sends data elsewhere',()=>{
 const src=readFileSync(new URL('../scripts/payroll-backup.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(src,/sb_secret_[A-Za-z0-9]|eyJhbGci[A-Za-z0-9]/);
 assert.match(src,/endsWith\('\.supabase\.co'\)/);
 assert.doesNotMatch(src,/method:\s*'(POST|PUT|PATCH|DELETE)'/,'read-only towards Supabase');
});

test('optional personal-archive section is verified the same way (owner path, size, hash, orphans)',()=>{
 const owner='00000000-0000-4000-8000-0000000000b1',pid='e0000000-0000-4000-8000-000000000001';
 const png=Buffer.concat([Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]),Buffer.alloc(80,1)]);
 const withPersonal=()=>{const b=bundle();b.personal={tables:{lts_driver_personal_documents:[{id:pid,owner_id:owner,mime_type:'image/png',
  object_path:owner+'/'+pid+'.png',file_size:png.length,sha256_hex:sha256(png),deleted_at:'2026-11-30T10:00:00Z'}],lts_driver_personal_document_events:[]},
  files:{[owner+'/'+pid+'.png']:png.toString('base64')}};return b;};
 const file=encryptBackup(Buffer.from(JSON.stringify(withPersonal())),PASS);
 assert.equal(file.includes(Buffer.from(owner)),false);
 assert.deepEqual(verifyBundle(JSON.parse(decryptBackup(file,PASS))),{ok:true,documents:1,files:1,personal:1,problems:[]});
 const bad=withPersonal();bad.personal.tables.lts_driver_personal_documents[0].object_path='x/'+pid+'.png';
 assert.equal(verifyBundle(bad).ok,false);
 const tampered=withPersonal();const k=Object.keys(tampered.personal.files)[0];
 tampered.personal.files[k]=Buffer.concat([png,Buffer.from('x')]).toString('base64');
 assert.match(verifyBundle(tampered).problems.join(),/size mismatch|SHA-256/);
 const src=readFileSync(new URL('../scripts/payroll-backup.mjs',import.meta.url),'utf8');
 assert.match(src,/includePersonal:rest\.includes\('--include-personal'\)/,'personal backup is explicit opt-in');
});
