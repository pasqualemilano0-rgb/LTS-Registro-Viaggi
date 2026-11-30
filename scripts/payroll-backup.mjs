#!/usr/bin/env node
/**
 * LTS DOCUMENTI — encrypted, verifiable backup of the payroll archive.
 *
 * Exports the document tables (lts_payroll_documents, lts_payroll_audit,
 * lts_payroll_test_allowlist) and every PDF in the private bucket into ONE
 * AES-256-GCM file whose key is derived with scrypt from an operator passphrase.
 * Every PDF is verified against the SHA-256 recorded in the database, both at
 * backup time and at verify/extract time.
 *
 * Run ONLY on the operator's own computer. Credentials come from environment
 * variables and are never written anywhere. The output file must stay OUTSIDE
 * any git repository: the script refuses to write inside one.
 *
 *   LTS_SUPABASE_URL=https://<ref>.supabase.co \
 *   LTS_SUPABASE_SECRET_KEY=<secret key>        \
 *   LTS_BACKUP_PASSPHRASE=<min 16 chars>        \
 *   node scripts/payroll-backup.mjs backup  --out <file.ltsbak> [--include-personal]
 *   LTS_BACKUP_PASSPHRASE=... node scripts/payroll-backup.mjs verify  --in <file.ltsbak>
 *   LTS_BACKUP_PASSPHRASE=... node scripts/payroll-backup.mjs extract --in <file.ltsbak> --dir <folder>
 *
 * Read-only towards Supabase: no row, object or setting is modified.
 */
import {createCipheriv,createDecipheriv,createHash,randomBytes,scryptSync} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';

export const MAGIC='LTSBAK1\n';
const BUCKET='lts-payroll-private';
const TABLES=['lts_payroll_documents','lts_payroll_audit','lts_payroll_test_allowlist'];
// Driver personal archive: included ONLY with --include-personal (explicit
// disaster-recovery authorization of the data controller; never automatic).
const PERSONAL_BUCKET='lts-driver-personal-private';
const PERSONAL_TABLES=['lts_driver_personal_documents','lts_driver_personal_document_events'];
const PERSONAL_EXT={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png'};
const KDF={N:1<<15,r:8,p:1,maxmem:64*1024*1024};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const sha256=buf=>createHash('sha256').update(buf).digest('hex');
function key(passphrase,salt){
 if(typeof passphrase!=='string'||passphrase.length<16)
  throw Error('LTS_BACKUP_PASSPHRASE must be at least 16 characters.');
 return scryptSync(passphrase,salt,32,KDF);
}
export function encryptBackup(plain,passphrase){
 const salt=randomBytes(16),iv=randomBytes(12);
 const header=Buffer.from(JSON.stringify({v:1,alg:'aes-256-gcm',kdf:'scrypt',N:KDF.N,r:KDF.r,p:KDF.p,
  salt:salt.toString('base64'),iv:iv.toString('base64')})+'\n');
 const cipher=createCipheriv('aes-256-gcm',key(passphrase,salt),iv);
 cipher.setAAD(header);
 const body=Buffer.concat([cipher.update(plain),cipher.final()]);
 return Buffer.concat([Buffer.from(MAGIC),header,body,cipher.getAuthTag()]);
}
export function decryptBackup(file,passphrase){
 if(!Buffer.isBuffer(file)||file.subarray(0,MAGIC.length).toString()!==MAGIC)throw Error('Not an LTS backup file.');
 const end=file.indexOf(10,MAGIC.length);
 if(end<0)throw Error('Corrupted backup header.');
 const header=file.subarray(MAGIC.length,end+1);
 const meta=JSON.parse(header.toString());
 if(meta.v!==1||meta.alg!=='aes-256-gcm'||meta.kdf!=='scrypt')throw Error('Unsupported backup format.');
 const decipher=createDecipheriv('aes-256-gcm',key(passphrase,Buffer.from(meta.salt,'base64')),Buffer.from(meta.iv,'base64'));
 decipher.setAAD(header);
 decipher.setAuthTag(file.subarray(file.length-16));
 try{return Buffer.concat([decipher.update(file.subarray(end+1,file.length-16)),decipher.final()]);}
 catch{throw Error('Wrong passphrase or tampered backup (authentication failed).');}
}
/** Checks that every document row has exactly one PDF whose bytes match sha256_hex. */
export function verifyBundle(bundle){
 const docs=bundle?.tables?.lts_payroll_documents;
 if(!Array.isArray(docs)||typeof bundle.files!=='object')throw Error('Backup bundle incomplete.');
 const problems=[];
 for(const doc of docs){
  const expectedPath=doc.driver_id+'/'+doc.document_year+'/'+doc.id+'.pdf';
  if(!UUID.test(doc.id)||doc.object_path!==expectedPath)problems.push(doc.id+': unexpected object path');
  const b64=bundle.files[doc.object_path];
  if(typeof b64!=='string'){problems.push(doc.id+': PDF missing');continue;}
  const bytes=Buffer.from(b64,'base64');
  if(bytes.length!==doc.file_size)problems.push(doc.id+': size mismatch');
  if(sha256(bytes)!==doc.sha256_hex)problems.push(doc.id+': SHA-256 mismatch');
  if(bytes.subarray(0,5).toString('latin1')!=='%PDF-')problems.push(doc.id+': not a PDF');
 }
 const extra=Object.keys(bundle.files).filter(p=>!docs.some(d=>d.object_path===p));
 for(const p of extra)problems.push('orphan object '+p);
 let personal=0;
 if(bundle.personal!==undefined){
  const rows=bundle.personal?.tables?.lts_driver_personal_documents;
  const files=bundle.personal?.files;
  if(!Array.isArray(rows)||!files||typeof files!=='object')problems.push('personal section incomplete');
  else{
   personal=rows.length;
   for(const doc of rows){
    const ext=PERSONAL_EXT[doc.mime_type];
    if(!UUID.test(doc.id)||!ext||doc.object_path!==doc.owner_id+'/'+doc.id+'.'+ext)problems.push('personal '+doc.id+': unexpected object path');
    const b64=files[doc.object_path];
    if(typeof b64!=='string'){problems.push('personal '+doc.id+': file missing');continue;}
    const bytes=Buffer.from(b64,'base64');
    if(bytes.length!==doc.file_size)problems.push('personal '+doc.id+': size mismatch');
    if(sha256(bytes)!==doc.sha256_hex)problems.push('personal '+doc.id+': SHA-256 mismatch');
   }
   for(const p of Object.keys(files).filter(p=>!rows.some(d=>d.object_path===p)))problems.push('personal orphan object '+p);
  }
 }
 return {ok:problems.length===0,documents:docs.length,files:Object.keys(bundle.files).length,personal,problems};
}
export function insideGitRepository(path){
 let dir=resolve(dirname(path));
 for(;;){
  if(existsSync(join(dir,'.git')))return true;
  const parent=dirname(dir);
  if(parent===dir)return false;
  dir=parent;
 }
}
function env(name){
 const value=process.env[name];
 if(!value)throw Error('Missing environment variable '+name);
 return value;
}
async function backup(out,{includePersonal=false}={}){
 if(insideGitRepository(out))throw Error('Refusing to write a backup inside a git repository.');
 const base=new URL(env('LTS_SUPABASE_URL'));
 if(base.protocol!=='https:'||!base.hostname.endsWith('.supabase.co'))throw Error('LTS_SUPABASE_URL must be https://<ref>.supabase.co');
 const secret=env('LTS_SUPABASE_SECRET_KEY'),passphrase=env('LTS_BACKUP_PASSPHRASE');
 const headers={apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{})};
 const get=async path=>{
  const r=await fetch(new URL(path,base),{headers,redirect:'error'});
  if(!r.ok)throw Error('Read failed ('+r.status+') for '+path.split('?')[0]);
  return r;
 };
 const tables={};
 for(const t of TABLES)tables[t]=await (await get('/rest/v1/'+t+'?select=*')).json();
 const files={};
 for(const doc of tables.lts_payroll_documents){
  const r=await get('/storage/v1/object/'+BUCKET+'/'+doc.object_path.split('/').map(encodeURIComponent).join('/'));
  files[doc.object_path]=Buffer.from(await r.arrayBuffer()).toString('base64');
 }
 const bundle={format:'lts-payroll-backup/1',created_at:new Date().toISOString(),project:base.hostname.split('.')[0],tables,files};
 if(includePersonal){
  const ptables={},pfiles={};
  for(const t of PERSONAL_TABLES)ptables[t]=await (await get('/rest/v1/'+t+'?select=*')).json();
  // Trashed documents are included too: the trash is part of the archive.
  for(const doc of ptables.lts_driver_personal_documents){
   const r=await get('/storage/v1/object/'+PERSONAL_BUCKET+'/'+doc.object_path.split('/').map(encodeURIComponent).join('/'));
   pfiles[doc.object_path]=Buffer.from(await r.arrayBuffer()).toString('base64');
  }
  bundle.personal={tables:ptables,files:pfiles};
 }
 const check=verifyBundle(bundle);
 if(!check.ok)throw Error('Source integrity check failed: '+check.problems.join('; '));
 const encrypted=encryptBackup(Buffer.from(JSON.stringify(bundle)),passphrase);
 mkdirSync(dirname(resolve(out)),{recursive:true});
 writeFileSync(out,encrypted,{mode:0o600,flag:'wx'});
 // Prove recoverability immediately from the written file.
 const again=verifyBundle(JSON.parse(decryptBackup(readFileSync(out),passphrase)));
 if(!again.ok)throw Error('Written backup failed verification.');
 return {...again,sha256:sha256(encrypted),bytes:encrypted.length};
}
function open(input){return JSON.parse(decryptBackup(readFileSync(input),env('LTS_BACKUP_PASSPHRASE')));}
function extract(input,dir){
 const target=resolve(dir);
 if(insideGitRepository(join(target,'x')))throw Error('Refusing to extract inside a git repository.');
 const bundle=open(input),check=verifyBundle(bundle);
 if(!check.ok)throw Error('Backup verification failed: '+check.problems.join('; '));
 mkdirSync(target,{recursive:true,mode:0o700});
 for(const t of TABLES)writeFileSync(join(target,t+'.json'),JSON.stringify(bundle.tables[t]??[],null,1),{mode:0o600,flag:'wx'});
 const sets=[[BUCKET,bundle.files],...(bundle.personal?[[PERSONAL_BUCKET,bundle.personal.files]]:[])];
 if(bundle.personal)for(const t of PERSONAL_TABLES)writeFileSync(join(target,t+'.json'),JSON.stringify(bundle.personal.tables[t]??[],null,1),{mode:0o600,flag:'wx'});
 for(const [bucket,set] of sets)for(const [path,b64] of Object.entries(set)){
  const file=resolve(target,'storage',bucket,path);
  if(!file.startsWith(target+sep))throw Error('Unsafe path in backup.');
  mkdirSync(dirname(file),{recursive:true,mode:0o700});
  writeFileSync(file,Buffer.from(b64,'base64'),{mode:0o600,flag:'wx'});
 }
 return check;
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 const [command,...rest]=process.argv.slice(2);
 const arg=name=>{const i=rest.indexOf(name);return i>=0?rest[i+1]:undefined;};
 try{
  let result;
  if(command==='backup'&&arg('--out'))result=await backup(arg('--out'),{includePersonal:rest.includes('--include-personal')});
  else if(command==='verify'&&arg('--in'))result=verifyBundle(open(arg('--in')));
  else if(command==='extract'&&arg('--in')&&arg('--dir'))result=extract(arg('--in'),arg('--dir'));
  else throw Error('Usage: backup --out FILE | verify --in FILE | extract --in FILE --dir DIR');
  // Counts and hashes only: no names, phone numbers, paths or document content.
  console.log(JSON.stringify({ok:result.ok,documents:result.documents,files:result.files,personal_documents:result.personal,
   problems:result.problems?.length??0,...(result.sha256?{backup_sha256:result.sha256,bytes:result.bytes}:{})}));
  if(!result.ok)process.exitCode=2;
 }catch(error){console.error('payroll-backup: '+error.message);process.exitCode=1;}
}
