/**
 * LTS Smart Scadenze V1.0 — scheduled dispatcher (server-to-server only).
 * Invoked twice a day by pg_cron + pg_net (supabase/activation/document-expiry-cron.sql).
 * Deploy with verify_jwt disabled: authentication is the x-lts-dispatch header,
 * compared in constant time with the Edge secret LTS_EXPIRY_DISPATCH_SECRET
 * (>= 32 characters). Browsers are refused (no CORS, any Origin => 403).
 * Fail-closed: missing secret, release flag off or database error => nothing sent.
 * The response carries only counters, never identifiers or personal data.
 */
import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {readReleaseFlags} from './release-flags.mjs';
import {loadVapid} from './web-push.mjs';
import {runExpiryDispatch,validDispatchSecret} from './dispatch-core.mjs';

const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
function key(current,legacy){
 const raw=Deno.env.get(current);
 if(raw)try{const val=JSON.parse(raw);if(typeof val?.default==='string'&&val.default.length>10)return val.default;}catch{}
 return Deno.env.get(legacy)||null;
}
Deno.serve(async req=>{
 if(req.headers.get('origin'))return json({error:'forbidden'},403);
 if(req.method!=='POST')return json({error:'method'},405);
 if(!await validDispatchSecret(req.headers.get('x-lts-dispatch'),Deno.env.get('LTS_EXPIRY_DISPATCH_SECRET')||''))
  return json({error:'unauthorized'},401);
 try{
  const url=Deno.env.get('SUPABASE_URL'),secret=key('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY');
  if(!url||!secret)return json({error:'unavailable'},503);
  const db=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const flags=await readReleaseFlags(db,name=>Deno.env.get(name));
  if(flags.LTS_DRIVER_DOCS_ENABLED!=='yes')return json({ok:true,disabled:true});
  const vapid=await loadVapid({privateJwk:Deno.env.get('LTS_PUSH_PRIVATE_JWK'),
   publicKey:Deno.env.get('LTS_PUSH_PUBLIC_KEY'),subject:Deno.env.get('LTS_PUSH_SUBJECT')});
  return json({ok:true,...await runExpiryDispatch({db,vapid})});
 }catch{
  return json({error:'unavailable'},503);
 }
});
