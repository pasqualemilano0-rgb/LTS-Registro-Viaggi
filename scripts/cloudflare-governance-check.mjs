#!/usr/bin/env node
/**
 * LTS Cloudflare Code Mode Standard V1.1 — governance checks.
 *
 * Offline, free and deterministic. Runs in the existing CI through
 * tests/qa-cloudflare-code-mode-governance.test.mjs (node --test tests/*.test.mjs)
 * and manually before/after any infrastructure change.
 *
 *   node scripts/cloudflare-governance-check.mjs            # all repository checks
 *   node scripts/cloudflare-governance-check.mjs cost       # free-plan quota estimate
 *   node scripts/cloudflare-governance-check.mjs drift --export sanitized.json
 *
 * Never contacts Cloudflare, Supabase or GitHub and never reads credentials.
 * Output contains check names and findings only, never file contents.
 */
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {findSecretPatterns} from './cloudflare-export-sanitize.mjs';

export const ROOT=join(dirname(fileURLToPath(import.meta.url)),'..');
export const OFFICIAL_MCP_URL='https://mcp.cloudflare.com/mcp';
const AUDIT_REGISTER='docs/security/cloudflare-audit-register.jsonl';
const BASELINE='docs/security/cloudflare-baseline.json';

const read=(root,path)=>readFileSync(join(root,path),'utf8');
const readJson=(root,path)=>JSON.parse(read(root,path));
export const fingerprint=name=>createHash('sha256').update(String(name)).digest('hex').slice(0,16);
const finding=(check,severity,message)=>({check,severity,message});

export function loadBaseline(root=ROOT){return readJson(root,BASELINE);}

/* ---------------------------------------------------------------- MCP */
export function checkMcpConfig(root=ROOT,baseline=loadBaseline(root)){
  const out=[];
  if(!existsSync(join(root,'.mcp.json'))) return [finding('mcp-config','high','.mcp.json missing')];
  let cfg;
  try{cfg=readJson(root,'.mcp.json');}catch{return [finding('mcp-config','high','.mcp.json is not valid JSON')];}
  const servers=cfg?.mcpServers||{};
  const allowed=baseline.mcp.allowedServers;
  for(const [name,server] of Object.entries(servers)){
    if(!(name in allowed)){out.push(finding('mcp-config','high',`unapproved MCP server "${name}"`));continue;}
    if(server.url!==allowed[name]) out.push(finding('mcp-config','high',`MCP server "${name}" must use ${allowed[name]}`));
    if(server.type&&server.type!=='http') out.push(finding('mcp-config','high',`MCP server "${name}" must use the http transport`));
    for(const forbidden of ['headers','env','command','args','oauth','token','apiKey'])
      if(forbidden in server) out.push(finding('mcp-config','critical',`MCP server "${name}" must not define "${forbidden}" (credentials stay in the OAuth client)`));
  }
  if(!servers['cloudflare-api']) out.push(finding('mcp-config','high','cloudflare-api server not configured'));
  if(findSecretPatterns(read(root,'.mcp.json')).length) out.push(finding('mcp-config','critical','.mcp.json contains a secret-like value'));
  return out;
}

export function checkClaudeSettings(root=ROOT){
  const out=[];
  const path='.claude/settings.json';
  if(!existsSync(join(root,path))) return [finding('mcp-permissions','high','.claude/settings.json missing')];
  let s;
  try{s=readJson(root,path);}catch{return [finding('mcp-permissions','high','.claude/settings.json is not valid JSON')];}
  const allow=s?.permissions?.allow||[], ask=s?.permissions?.ask||[];
  for(const rule of allow){
    if(/cloudflare/i.test(rule)&&!/__(search|docs)$/.test(rule))
      out.push(finding('mcp-permissions','critical',`"${rule}" must not be pre-approved: only search/docs may run without a prompt`));
    if(/wrangler|supabase (functions deploy|db push|secrets)/i.test(rule))
      out.push(finding('mcp-permissions','critical',`"${rule}" must not be pre-approved`));
  }
  if(!ask.includes('mcp__cloudflare-api__execute')) out.push(finding('mcp-permissions','high','mcp__cloudflare-api__execute must require approval ("ask")'));
  for(const cmd of ['wrangler deploy','wrangler secret','wrangler kv','supabase functions deploy','supabase db push'])
    if(!ask.some(rule=>rule.includes(cmd))) out.push(finding('mcp-permissions','medium',`"${cmd}" should require approval`));
  const hooks=s?.hooks?.PreToolUse||[];
  const guard=hooks.find(h=>/cloudflare/.test(h.matcher||'')&&/execute/.test(h.matcher||'')&&
    (h.hooks||[]).some(x=>x.type==='command'&&/cloudflare-mcp-readonly-guard\.mjs/.test(x.command||'')));
  if(!guard) out.push(finding('mcp-permissions','high','PreToolUse read-only guard hook missing for Cloudflare execute'));
  if(!existsSync(join(root,'scripts/cloudflare-mcp-readonly-guard.mjs'))) out.push(finding('mcp-permissions','high','read-only guard script missing'));
  if(s?.enableAllProjectMcpServers===true) out.push(finding('mcp-permissions','medium','enableAllProjectMcpServers must stay off in shared settings'));
  return out;
}

/* ------------------------------------------------------------ Wrangler */
const PAID_OR_RISKY_BINDINGS=['browser','ai','vectorize','hyperdrive','r2_buckets','logpush','tail_consumers','analytics_engine_datasets','dispatch_namespaces','containers','pipelines'];
export function checkWranglerConfig(root=ROOT,path='cloudflare/public-snapshot-publisher/wrangler.jsonc'){
  const out=[];
  const cfg=readJson(root,path);
  for(const [name,value] of Object.entries(cfg.vars||{})){
    if(/(TOKEN|SECRET|PASSWORD|PRIVATE|API_?KEY|CREDENTIAL)/i.test(name)) out.push(finding('wrangler','critical',`${path}: "${name}" looks like a secret in plain vars; use a Worker secret`));
    if(findSecretPatterns(value).length) out.push(finding('wrangler','critical',`${path}: var "${name}" contains a secret-like value`));
  }
  if(!/^\d{4}-\d{2}-\d{2}$/.test(cfg.compatibility_date||'')) out.push(finding('wrangler','medium',`${path}: compatibility_date missing`));
  // Repository copy is the safe default; production values are set in the dashboard (see rollback doc).
  if(cfg.vars?.PUBLISH_ENABLED!=='no') out.push(finding('wrangler','high',`${path}: repository default must keep PUBLISH_ENABLED="no"`));
  if((cfg.triggers?.crons||[]).length) out.push(finding('wrangler','high',`${path}: repository default must keep crons empty`));
  for(const key of PAID_OR_RISKY_BINDINGS) if(key in cfg) out.push(finding('wrangler','high',`${path}: "${key}" may require a paid plan or adds billable usage`));
  if(cfg.limits?.cpu_ms>10) out.push(finding('wrangler','high',`${path}: cpu_ms above the Workers Free limit`));
  if(cfg.routes||cfg.route) out.push(finding('wrangler','medium',`${path}: zone routes need an approved change ticket`));
  if(findSecretPatterns(read(root,path)).length) out.push(finding('wrangler','critical',`${path}: secret-like value`));
  return out;
}

/* ----------------------------------------------------------------- CSP */
export function parseCsp(html){
  const m=/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i.exec(html);
  if(!m) return null;
  const directives={};
  for(const part of m[1].split(';')){
    const [name,...values]=part.trim().split(/\s+/);
    if(name) directives[name.toLowerCase()]=values;
  }
  return directives;
}
export function checkCsp(root=ROOT,baseline=loadBaseline(root),files=null){
  const out=[];
  const html=files||trackedHtml(root);
  const allowedConnect=new Set(baseline.csp.allowedConnectSources);
  const exceptions=baseline.csp.pagesWithoutCsp||{};
  for(const file of html){
    const csp=parseCsp(read(root,file));
    if(!csp){ if(!(file in exceptions)) out.push(finding('csp','high',`${file}: Content-Security-Policy meta missing`)); continue; }
    if(!csp['default-src']) out.push(finding('csp','high',`${file}: default-src missing`));
    const scripts=csp['script-src']||csp['default-src']||[];
    if(scripts.includes("'unsafe-eval'")) out.push(finding('csp','high',`${file}: script-src allows 'unsafe-eval'`));
    if(scripts.includes("'unsafe-inline'")) out.push(finding('csp','high',`${file}: script-src allows 'unsafe-inline'`));
    if(scripts.some(s=>s==='*'||s==='https:'||s==='http:'||s==='data:')) out.push(finding('csp','high',`${file}: script-src wildcard`));
    if(!(csp['base-uri']||[]).includes("'none'")) out.push(finding('csp','medium',`${file}: base-uri 'none' missing`));
    const objectSrc=csp['object-src']||csp['default-src']||[];
    if(!objectSrc.includes("'none'")) out.push(finding('csp','medium',`${file}: object-src not 'none'`));
    for(const src of csp['connect-src']||[])
      if(!allowedConnect.has(src)) out.push(finding('csp','high',`${file}: connect-src "${src}" not in the approved baseline (unauthorized endpoint change?)`));
  }
  return out;
}
function trackedHtml(root){
  // Deterministic list without spawning git: walk known entry points.
  const candidates=['index.html','shell.html','recupera-password.html','amministratore/index.html','amministratore/offline.html',
    'amministratore/buste-paga/index.html','amministratore/buste-paga/anteprima/index.html','copilota/index.html','documenti/index.html',
    'porti/index.html','privacy/index.html','status/index.html','viaggi/index.html','viaggi/documenti/index.html'];
  return candidates.filter(f=>existsSync(join(root,f)));
}

/* ------------------------------------------------------- runtime config */
export function checkRuntimeConfig(root=ROOT,baseline=loadBaseline(root)){
  const out=[];
  const text=read(root,'runtime-config.mjs');
  const secrets=findSecretPatterns(text).filter(x=>x!=='email');
  if(secrets.length) out.push(finding('api-keys','critical','runtime-config.mjs contains '+secrets.join(',')));
  if(/service_role/i.test(text)) out.push(finding('api-keys','critical','runtime-config.mjs references a service_role key'));
  const keys=[...text.matchAll(/"publishableKey":\s*"([^"]+)"/g)].map(m=>m[1]);
  for(const key of keys) if(!key.startsWith('sb_publishable_')) out.push(finding('api-keys','critical','only Supabase publishable keys may ship to the browser'));
  const allowedHosts=new Set(baseline.csp.allowedConnectSources.filter(s=>/^(https|wss):/.test(s)).map(s=>new URL(s).host));
  for(const m of text.matchAll(/"((?:https|wss|http|ws):\/\/[^"]+)"/g)){
    const url=new URL(m[1]);
    if(!/^(https|wss):$/.test(url.protocol)) out.push(finding('api-exposure','high',`runtime endpoint without TLS: ${url.host}`));
    if(!allowedHosts.has(url.host)) out.push(finding('api-exposure','high',`runtime endpoint host not approved: ${url.host}`));
  }
  return out;
}

/* ------------------------------------------------------------ workflows */
export function checkWorkflows(root=ROOT,files=null){
  const out=[];
  const list=files||['ci-continuity-candidate.yml','iphone-reminders.yml','porti-auth-transport-diagnostic.yml',
    'qa-company-report-release.yml','qa-personal-documents-live.yml','tfg-public-monitor.yml']
    .map(f=>'.github/workflows/'+f).filter(f=>existsSync(join(root,f)));
  for(const file of list){
    const y=read(root,file);
    if(!/^permissions:/m.test(y)) out.push(finding('ci','high',`${file}: top-level permissions missing`));
    if(/pull_request_target/.test(y)) out.push(finding('ci','critical',`${file}: pull_request_target is not allowed`));
    if(/permissions:\s*write-all/.test(y)) out.push(finding('ci','critical',`${file}: write-all permissions`));
    for(const m of y.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm))
      if(!/@[0-9a-f]{40}$/.test(m[1])) out.push(finding('ci','high',`${file}: action not pinned to a commit SHA: ${m[1]}`));
    if(/CLOUDFLARE_API_TOKEN|CF_API_TOKEN|wrangler (deploy|secret)/.test(y)) out.push(finding('ci','high',`${file}: Cloudflare deploy/credential use needs an approved change ticket`));
    if(findSecretPatterns(y).filter(x=>x!=='email').length) out.push(finding('ci','critical',`${file}: secret-like value`));
  }
  return out;
}

/* ------------------------------------------------------- cost & quotas */
function expandField(field,min,max){
  const values=new Set();
  for(const part of field.split(',')){
    const [range,stepText]=part.split('/');
    const step=stepText?Number(stepText):1;
    let lo=min,hi=max;
    if(range!=='*'){
      const [a,b]=range.split('-').map(Number);
      lo=a;hi=Number.isFinite(b)?b:(stepText?max:a);
    }
    if(!Number.isInteger(lo)||!Number.isInteger(hi)||!Number.isInteger(step)||step<1||lo<min||hi>max) throw new Error('CRON_UNSUPPORTED');
    for(let v=lo;v<=hi;v+=step) values.add(v);
  }
  return values.size;
}
/** Runs per day for a 5-field cron with "*" day/month/weekday fields (others treated as daily upper bound). */
export function cronRunsPerDay(expr){
  const f=String(expr).trim().split(/\s+/);
  if(f.length!==5) throw new Error('CRON_UNSUPPORTED');
  return expandField(f[0],0,59)*expandField(f[1],0,23);
}
export function estimateCosts(baseline=loadBaseline()){
  const out=[];
  const limits=baseline.cloudflare.freePlanLimits;
  const crons=baseline.cloudflare.workers.public.flatMap(w=>w.crons.map(expr=>({worker:w.name,expr})));
  const cronInvocations=crons.reduce((sum,c)=>sum+cronRunsPerDay(c.expr),0);
  const kvWrites=baseline.cloudflare.kvWriteEstimate.writesPerDay;
  if(crons.length>limits.cronTriggersPerAccount) out.push(finding('cost','high',`cron triggers ${crons.length} exceed the free limit ${limits.cronTriggersPerAccount}`));
  else if(crons.length>=limits.cronTriggersPerAccount-1) out.push(finding('cost','medium',`cron triggers ${crons.length}/${limits.cronTriggersPerAccount}: close to the free limit`));
  if(kvWrites>limits.kvWritesPerDay*0.8) out.push(finding('cost','high',`estimated KV writes ${kvWrites}/day exceed 80% of the free quota`));
  if(cronInvocations>limits.workerRequestsPerDay*0.1) out.push(finding('cost','medium',`cron invocations ${cronInvocations}/day use more than 10% of the request quota`));
  if(baseline.cloudflare.workers.total>limits.workersPerAccount*0.8) out.push(finding('cost','medium','worker count close to the free limit'));
  return {findings:out,summary:{
    cronTriggers:crons.length,cronTriggerLimit:limits.cronTriggersPerAccount,
    cronInvocationsPerDay:cronInvocations,requestLimitPerDay:limits.workerRequestsPerDay,
    kvWritesPerDayEstimate:kvWrites,kvWriteLimitPerDay:limits.kvWritesPerDay,
    kvWriteUsagePercent:Math.round(kvWrites/limits.kvWritesPerDay*100),
    workers:baseline.cloudflare.workers.total,workerLimit:limits.workersPerAccount,
    estimateVerified:baseline.cloudflare.kvWriteEstimate.verified===true,
    planVerified:baseline.cloudflare.plan.verified===true,
  }};
}

/* ---------------------------------------------------------------- drift */
/**
 * Compare a sanitized export (cloudflare-export-sanitize.mjs output or its .data)
 * against the approved baseline. Expected export shape (all optional):
 * {workers:[{name,crons:[...]}], kvNamespaces:[{title,id}], zones:[{name}], edgeFunctions:[{slug,verifyJwt}]}
 */
export function detectDrift(baseline,exported){
  const data=exported?.data||exported||{};
  const out=[];
  const pub=new Map(baseline.cloudflare.workers.public.map(w=>[w.name,w]));
  const fps=new Set(baseline.cloudflare.workers.nonPublicFingerprints);
  if(Array.isArray(data.workers)){
    const seen=new Set();
    for(const w of data.workers){
      seen.add(w.name);
      const known=pub.get(w.name);
      if(!known&&!fps.has(fingerprint(w.name))){out.push(finding('drift','high',`unapproved Worker present (fingerprint ${fingerprint(w.name)})`));continue;}
      if(known&&Array.isArray(w.crons)){
        const a=[...w.crons].sort().join('|'),b=[...known.crons].sort().join('|');
        if(a!==b) out.push(finding('drift','high',`Worker ${w.name}: cron changed`));
      }else if(!known&&Array.isArray(w.crons)&&w.crons.length){
        out.push(finding('drift','medium',`non-public Worker ${fingerprint(w.name)} has cron triggers (quota impact)`));
      }
    }
    for(const name of pub.keys()) if(!seen.has(name)) out.push(finding('drift','high',`approved Worker ${name} missing`));
    const missingPrivate=[...fps].filter(fp=>![...seen].some(n=>fingerprint(n)===fp)).length;
    if(missingPrivate) out.push(finding('drift','info',`${missingPrivate} non-public Worker(s) no longer present (expected after approved cleanup)`));
  }
  if(Array.isArray(data.kvNamespaces)){
    const pubKv=new Set(baseline.cloudflare.kvNamespaces.public.map(k=>k.title));
    const kvFps=new Set(baseline.cloudflare.kvNamespaces.nonPublicFingerprints);
    for(const kv of data.kvNamespaces)
      if(!pubKv.has(kv.title)&&!kvFps.has(fingerprint(kv.title))) out.push(finding('drift','medium',`unapproved KV namespace (fingerprint ${fingerprint(kv.title)})`));
    for(const title of pubKv) if(!data.kvNamespaces.some(k=>k.title===title)) out.push(finding('drift','critical',`production KV namespace ${title} missing`));
  }
  if(Array.isArray(data.zones)&&data.zones.length!==baseline.cloudflare.zones.expectedCount)
    out.push(finding('drift','medium',`zone count ${data.zones.length} differs from baseline ${baseline.cloudflare.zones.expectedCount}: review DNS/WAF/SSL checklist`));
  if(Array.isArray(data.edgeFunctions)){
    const expected=baseline.supabase.edgeFunctions;
    for(const fn of data.edgeFunctions){
      const e=expected[fn.slug];
      if(!e){out.push(finding('drift','high',`unapproved Edge Function ${fn.slug}`));continue;}
      if(e.verifyJwt===true&&fn.verifyJwt!==true) out.push(finding('drift','critical',`Edge Function ${fn.slug}: verify_jwt disabled`));
      if(e.verifyJwt===false&&fn.verifyJwt===true) out.push(finding('drift','medium',`Edge Function ${fn.slug}: verify_jwt enabled (may break public login/onboarding)`));
    }
  }
  return out;
}

/* ------------------------------------------------------- audit register */
const AUDIT_FIELDS=['date','standard','scope','tool','mode','result','summary'];
export function checkAuditRegister(root=ROOT,text=null){
  const out=[];
  const body=text??(existsSync(join(root,AUDIT_REGISTER))?read(root,AUDIT_REGISTER):null);
  if(body===null) return [finding('audit-register','high','audit register missing')];
  const lines=body.split('\n').filter(Boolean);
  if(!lines.length) out.push(finding('audit-register','high','audit register is empty'));
  let previous='';
  lines.forEach((line,i)=>{
    let entry;
    try{entry=JSON.parse(line);}catch{out.push(finding('audit-register','high',`line ${i+1}: invalid JSON`));return;}
    for(const f of AUDIT_FIELDS) if(!(f in entry)) out.push(finding('audit-register','high',`line ${i+1}: field "${f}" missing`));
    if(!/^\d{4}-\d{2}-\d{2}/.test(entry.date||'')) out.push(finding('audit-register','high',`line ${i+1}: invalid date`));
    if(entry.date<previous) out.push(finding('audit-register','medium',`line ${i+1}: entries must be chronological (append-only)`));
    previous=entry.date||previous;
    if(!['read-only','approved-change'].includes(entry.mode)) out.push(finding('audit-register','high',`line ${i+1}: mode must be read-only or approved-change`));
    if(entry.mode==='approved-change'&&!entry.approval) out.push(finding('audit-register','high',`line ${i+1}: approved-change requires an approval reference`));
    const leaks=findSecretPatterns(line);
    if(leaks.length) out.push(finding('audit-register','critical',`line ${i+1}: secret-like content (${leaks.join(',')})`));
  });
  return out;
}

/* ------------------------------------------------------------- runners */
export function runAll(root=ROOT){
  const baseline=loadBaseline(root);
  const findings=[
    ...checkMcpConfig(root,baseline),
    ...checkClaudeSettings(root),
    ...checkWranglerConfig(root),
    ...checkCsp(root,baseline),
    ...checkRuntimeConfig(root,baseline),
    ...checkWorkflows(root),
    ...checkAuditRegister(root),
  ];
  const cost=estimateCosts(baseline);
  return {findings:[...findings,...cost.findings],cost:cost.summary};
}
export const blocking=findings=>findings.filter(f=>f.severity==='critical'||f.severity==='high');

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
  const [mode='check',...rest]=process.argv.slice(2);
  let result;
  if(mode==='cost') result=estimateCosts(loadBaseline());
  else if(mode==='drift'){
    const i=rest.indexOf('--export');
    if(i<0||!rest[i+1]){console.error('Usage: drift --export <sanitized.json>');process.exit(2);}
    let exported;
    try{exported=JSON.parse(readFileSync(rest[i+1],'utf8'));}catch{console.error('EXPORT_NOT_VALID_JSON');process.exit(2);}
    result={findings:detectDrift(loadBaseline(),exported)};
  }
  else if(mode==='check') result=runAll();
  else{console.error('Usage: check | cost | drift --export <file>');process.exit(2);}
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
  process.exit(blocking(result.findings).length?1:0);
}
