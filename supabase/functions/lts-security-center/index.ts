import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {createSecurityHandler} from './security-handler.mjs';

function key(current:string,legacy:string){
 const raw=Deno.env.get(current);
 if(raw)try{const value=JSON.parse(raw);if(typeof value?.default==='string'&&value.default.length>10)return value.default;}catch{}
 return Deno.env.get(legacy)||null;
}
function clients(){
 const url=Deno.env.get('SUPABASE_URL');
 const publishable=key('SUPABASE_PUBLISHABLE_KEYS','SUPABASE_ANON_KEY');
 const secret=key('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY');
 if(!url||!publishable||!secret)return null;
 const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
 return {auth:createClient(url,publishable,options),db:createClient(url,secret,options)};
}
const allowedOrigin=Deno.env.get('LTS_SECURITY_ALLOWED_ORIGIN')||'https://pasqualemilano0-rgb.github.io';
Deno.serve(createSecurityHandler({getClients:clients,allowedOrigin}));
