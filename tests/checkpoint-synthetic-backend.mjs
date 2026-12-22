/** Backend sintetico condiviso dalle prove Smart Checkpoint: file dell'app, handler Edge reale, PostgreSQL locale usa-e-getta.
 * Rifiuta qualunque database diverso da quello di prova. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {resolve,sep,extname} from 'node:path';
import {emptyState,createTrip} from '../shared/domain.mjs';
import {handleCheckpoint} from '../supabase/functions/lts-checkpoint/checkpoint-handler.mjs';
assert.deepEqual([process.env.PGHOST,process.env.PGDATABASE,process.env.PGUSER],['127.0.0.1','lts_checkpoint_test','postgres'],'solo database locale di prova');
export const root=resolve(fileURLToPath(new URL('../',import.meta.url))); export const BASE='/LTS-Registro-Viaggi/',API='https://otrqynkscpbeyuvdlgpg.supabase.co/functions/v1/';
export const uid=i=>String(i).padStart(8,'0')+'-0000-4000-8000-000000000000',SITE=uid(101),BARE=uid(102),DRIVERS=26;
const lit=v=>v===null?'null':typeof v==='object'?`'${JSON.stringify(v).replaceAll("'","''")}'::jsonb`:typeof v==='string'?`'${v.replaceAll("'","''")}'`:String(v);
const psql=['-X','-q','-t','-A','-v','ON_ERROR_STOP=1'];
export const sql=(...parts)=>execFileSync('psql',[...psql,...parts.flatMap(p=>['-c',p])],{encoding:'utf8'}).trim();
const trips=i=>[1,2].map(k=>createTrip({id:`t${i}-${k}`,date:new Date().toISOString().slice(0,10),client:'CLIENTE FITTIZIO',city:'NAPOLI',container:`TEST${String(i*10+k).padStart(7,'0')}`,services:[],note:''},emptyState()));
export const state=i=>({...emptyState(),profile:{firstName:'PROVA',lastName:'N'+i},trips:trips(i)});
sql('create role anon','create role authenticated','create role service_role bypassrls','create schema auth','create table auth.users(id uuid primary key)',
 'create table public.lts_account_archives(user_id uuid primary key,payload jsonb)','grant select on public.lts_account_archives to service_role');
execFileSync('psql',[...psql,'-f',resolve(root,'supabase/migrations/20261222120000_lts_smart_checkpoint_v1.sql')],{stdio:'ignore'});
for(let i=1;i<=DRIVERS;i++)sql(`insert into auth.users values('${uid(i)}')`,`insert into public.lts_account_archives values('${uid(i)}',${lit(state(i))})`);
sql(`insert into public.lts_checkpoint_sites(id,label,kind,lat,lng,client,city) values('${SITE}','SEDE CLIENTE','cliente',40,14,'CLIENTE FITTIZIO','NAPOLI'),('${BARE}','TERMINAL FITTIZIO','terminal',null,null,null,null),('${uid(103)}','SEDE ESTRANEA','cliente',40,14,'ALTRO CLIENTE','ROMA')`);
export const flag=on=>sql(`update public.lts_checkpoint_switch set enabled=${on}`),count=(where='true')=>Number(sql(`select count(*) from public.lts_checkpoint_events where ${where}`));

// Adattatore minimo supabase-js → psql, sempre come service_role.
const run=promisify(execFile);
const query=async text=>{try{const {stdout}=await run('psql',[...psql,'-c','set role service_role','-c',`select coalesce(json_agg(x),'[]') from (${text}) x`]);return {data:JSON.parse(stdout),error:null};}catch{return {data:null,error:{message:'db'}};}};
export const revoked=new Set();
export const clients=()=>({public:{auth:{getUser:async jwt=>({data:{user:{id:JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub}},error:null})}},admin:{
 from(table){let cols='*',where=[],order='';const q={select:c=>(cols=c,q),eq:(k,v)=>(where.push(`${k}=${lit(v)}`),q),order:k=>(order=' order by '+k,q),
  exec:()=>query(`select ${cols} from public.${table}${where.length?' where '+where.join(' and '):''}${order}`),
  maybeSingle:async()=>{if(table==='lts_account_access'){const id=where[0].slice(9,-1);return {data:{user_id:id,role:'driver',enabled:true,removed_at:null},error:null};}const r=await q.exec();return {data:r.data?.[0]??null,error:r.error};},
  then:(a,b)=>q.exec().then(a,b)};return q;},
 async rpc(name,p={}){
  if(name==='lts_session_is_active')return {data:!revoked.has(p.p_user_id),error:null};
  if(name==='lts_auth_take_attempt')return {data:true,error:null};
  const r=await query(`select * from public.${name}(${Object.entries(p).map(([k,v])=>`${k}=>${lit(v)}`).join(',')})`);
  return {data:['lts_checkpoint_save','lts_checkpoint_list'].includes(name)?r.data?.[0]?.[name]:r.data,error:r.error};
 }}});


export const session=i=>({access_token:['h',Buffer.from(JSON.stringify({sub:uid(i),session_id:uid(900+i),pad:'x'.repeat(40)})).toString('base64url'),'s'].join('.'),
 refresh_token:'synthetic-refresh-'+i,expires_in:3600,user_id:uid(i),role:'driver',expires_at:Date.now()+3600000,rotated_at:Date.now()});
/** Risposta dei servizi LTS per l'autista indicato dal token sintetico. */
export async function api(name,authorization,text){
 const input=text?JSON.parse(text):{},id=JSON.parse(Buffer.from((authorization||'').split('.')[1]||'','base64url').toString()||'{}').sub,i=Number(id?.slice(0,8));
 if(name==='lts-phone-auth')return revoked.has(id)?[403,{error:'Sessione revocata.'}]:[200,{active:true,user_id:id,role:'driver'}];
 if(name==='lts-account-state')return [200,{user:{id:'account:'+id},state:input.state||state(i),revision:1,updatedAt:new Date().toISOString()}];
 if(name!=='lts-checkpoint')return [503,{error:'Non disponibile nella prova.'}];
 const out=await handleCheckpoint(new Request(API+name,{method:'POST',headers:{Authorization:authorization,Origin:'https://pasqualemilano0-rgb.github.io'},body:text}),{getClients:clients});
 return [out.status,await out.json()];
}
export const app={clientOn:false,html:null};
export const server=createServer(async(req,res)=>{
 const path=decodeURIComponent(new URL(req.url,'http://x').pathname);
 if(app.route&&await app.route(path,req,res))return;
 const file=resolve(root,path.slice(BASE.length)||'index.html');
 if(!path.startsWith(BASE)||!file.startsWith(root+sep))return res.writeHead(404).end();
 try{let body=await readFile(file);
  if(app.clientOn&&file.endsWith('runtime-config.mjs')){body=String(body).replace('"checkpoint": {\n    "enabled": false','"checkpoint": {\n    "enabled": true');assert.match(body,/"checkpoint": \{\s*"enabled": true/);}
  if(app.html&&file.endsWith('.html'))body=app.html(String(body));
  res.writeHead(200,{'Content-Type':{'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.html':'text/html;charset=utf-8','.svg':'image/svg+xml','.png':'image/png'}[extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(body);
 }catch{res.writeHead(404).end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
export const origin='http://127.0.0.1:'+server.address().port;
export const sessionKey=(await readFile(resolve(root,'account-access.mjs'),'utf8')).match(/SESSION_KEY\s*=\s*'([^']+)'/)[1];
