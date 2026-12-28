/** Rebuild the public ETA alias archive from an explicit Git revision.
 * Local/offline maintenance only; never calls Booking Export or Cloudflare.
 * Usage: node scripts/build-conateco-eta-history.mjs <40-char-sha> <output-file>
 */
import {spawnSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {buildEtaArchive,SOURCE} from '../porti/conateco_eta_history.mjs';
const ref=process.argv[2],output=process.argv[3],path='porti/data/conateco.json';
if(!/^[a-f0-9]{40}$/.test(ref??'')||!output)throw Error('Explicit commit SHA and output file required');
function git(args,{input,maxBuffer=128*1024*1024}={}){
 const r=spawnSync('git',args,{input,maxBuffer,timeout:120000});
 if(r.status!==0||r.error)throw Error('GIT_READ_FAILED');return r.stdout;
}
const hashes=git(['log','--format=%H',ref,'--',path]).toString().trim().split('\n').filter(Boolean);
if(hashes.length<2||hashes.length>4000)throw Error('HISTORY_COMMIT_COUNT');
const data=git(['cat-file','--batch'],{input:hashes.map(h=>h+':'+path).join('\n')+'\n'});
const seen=new Map();let pos=0,older=0,latest=null,snapshots=[];
for(const sha of hashes){
 const nl=data.indexOf(10,pos);if(nl<0)throw Error('GIT_BLOB_HEADER');
 const [object,type,size,...rest]=data.subarray(pos,nl).toString().split(' '),n=Number(size);
 if(rest.length||type!=='blob'||!/^([a-f0-9]{40})$/.test(object)||!Number.isSafeInteger(n)||n<1||n>500000||data[nl+1+n]!==10)throw Error('GIT_BLOB_INVALID');
 const f=JSON.parse(data.subarray(nl+1,nl+1+n).toString('utf8'));pos=nl+2+n;
 if(f.source!==SOURCE||!Array.isArray(f.rows)||f.rows.length<1||f.rows.length>2000||typeof f.acquired_at!=='string'||new Date(f.acquired_at).toISOString()!==f.acquired_at)throw Error('SNAPSHOT_INVALID');
 if(latest===null)latest=f.acquired_at;
 if(Date.parse(f.acquired_at)>Date.parse(latest))throw Error('SNAPSHOT_TIME_REVERSED');
 if(Date.parse(f.acquired_at)<Date.parse(latest)-45*86400000){older++;continue}
 const rows=f.rows.map(({vessel,voyage_id,voyage,eta,source_conflict})=>({vessel,voyage_id,voyage,eta,source_conflict}));
 const signature=JSON.stringify(rows);
 if(seen.has(f.acquired_at)){if(seen.get(f.acquired_at)!==signature)throw Error('SNAPSHOT_CONFLICT');continue;}
 seen.set(f.acquired_at,signature);snapshots.push({source:SOURCE,acquired_at:f.acquired_at,rows});
}
if(pos!==data.length||older===0)throw Error('HISTORY_COVERAGE_INCOMPLETE');
const archive=buildEtaArchive(snapshots,{now:latest});
const body=JSON.stringify(archive,null,2)+'\n';if(Buffer.byteLength(body)>500000)throw Error('ARCHIVE_TOO_LARGE');
writeFileSync(output,body);
console.log(JSON.stringify({reference:ref,commits:hashes.length,unique_snapshots:snapshots.length,observations:snapshots.reduce((n,s)=>n+s.rows.length,0),aliases:archive.entries.length,conflicts:archive.entries.filter(e=>e.conflict).length,earliest:snapshots.at(-1).acquired_at,latest}));
