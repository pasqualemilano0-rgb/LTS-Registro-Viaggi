#!/usr/bin/env node
/**
 * LTS Cloudflare Code Mode Standard V1.1 — governance checks.
 *
 * Offline, free and deterministic. Runs in the existing CI through
 * tests/qa-cloudflare-code-mode-governance.test.mjs (node --test tests/*.test.mjs)
 * and manually before/after any infrastructure change.
 *
 *   node scripts/cloudflare-governance-check.mjs                     # all repository checks (CI)
 *   node scripts/cloudflare-governance-check.mjs cost --baseline P   # account quota estimate (private baseline)
 *   node scripts/cloudflare-governance-check.mjs drift --baseline P --export sanitized.json
 *
 * The account inventory (private baseline) lives only in the private
 * repository; this public repository holds the policy file only.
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

const SAMPLE_CLOUDFLARE_TOOLS=['mcp__cloudflare-api__execute','mcp__plugin_cloudflare_cloudflare__execute','mcp__Cloudflare_Developer_Platform__kv_namespace_create'];
const KNOWN_CONNECTOR_WRITES=['kv_namespace_create','kv_namespace_delete','kv_namespace_update','d1_database_create','d1_database_delete','d1_database_query','r2_bucket_create','r2_bucket_delete','hyperdrive_config_edit','hyperdrive_config_delete'];
const PROTECTED_EDITS=['.claude/**','.mcp.json','.codex/**','scripts/cloudflare-mcp-readonly-guard.mjs','scripts/lts-infra-command-guard.mjs'];
export function checkClaudeSettings(root=ROOT,baseline=loadBaseline(root)){
  const out=[];
  const path='.claude/settings.json';
  if(!existsSync(join(root,path))) return [finding('mcp-permissions','high','.claude/settings.json missing')];
  let s;
  try{s=readJson(root,path);}catch{return [finding('mcp-permissions','high','.claude/settings.json is not valid JSON')];}
  const allow=s?.permissions?.allow||[], ask=s?.permissions?.ask||[], deny=s?.permissions?.deny||[];
  const freeTools=new Set(baseline.mcp.claudeAllowedTools);
  for(const rule of allow){
    const m=/^mcp__(.+)__([A-Za-z0-9_-]+)$/.exec(rule);
    if(/cloudflare/i.test(rule)&&!(m&&freeTools.has(m[2])))
      out.push(finding('mcp-permissions','critical',`"${rule}" must not be pre-approved: only ${[...freeTools].join('/')} may run without a prompt`));
    if(/\*|wrangler|supabase|\bcf\b|curl/i.test(rule))
      out.push(finding('mcp-permissions','critical',`"${rule}" must not be pre-approved`));
  }
  if(!ask.includes('mcp__cloudflare-api__execute')) out.push(finding('mcp-permissions','high','mcp__cloudflare-api__execute must require approval ("ask")'));
  for(const cmd of ['wrangler deploy','wrangler secret','wrangler kv','supabase functions deploy','supabase db push'])
    if(!ask.some(rule=>rule.includes(cmd))) out.push(finding('mcp-permissions','medium',`"${cmd}" should require approval`));
  for(const file of PROTECTED_EDITS)
    for(const tool of ['Edit','Write'])
      if(!ask.includes(`${tool}(**/${file})`)) out.push(finding('mcp-permissions','high',`${tool} of ${file} must require approval`));
  for(const tool of KNOWN_CONNECTOR_WRITES)
    if(!deny.includes('mcp__Cloudflare_Developer_Platform__'+tool)) out.push(finding('mcp-permissions','high',`connector write tool ${tool} must be denied`));
  const hooks=s?.hooks?.PreToolUse||[];
  const hookFor=script=>hooks.filter(h=>(h.hooks||[]).some(x=>x.type==='command'&&x.command===`node "$CLAUDE_PROJECT_DIR/scripts/${script}"`));
  const mcpHook=hookFor('cloudflare-mcp-readonly-guard.mjs')[0];
  if(!mcpHook) out.push(finding('mcp-permissions','high','PreToolUse MCP read-only guard hook missing'));
  else{
    let re;try{re=new RegExp('^(?:'+mcpHook.matcher+')$');}catch{re=null;}
    if(!re||SAMPLE_CLOUDFLARE_TOOLS.some(name=>!re.test(name))) out.push(finding('mcp-permissions','high','MCP guard matcher must cover project, plugin and connector Cloudflare tools'));
  }
  if(!hookFor('lts-infra-command-guard.mjs').some(h=>h.matcher==='Bash')) out.push(finding('mcp-permissions','high','PreToolUse Bash infrastructure guard hook missing'));
  for(const script of ['cloudflare-mcp-readonly-guard.mjs','lts-infra-command-guard.mjs'])
    if(!existsSync(join(root,'scripts',script))) out.push(finding('mcp-permissions','high',`scripts/${script} missing`));
  if(s?.enableAllProjectMcpServers===true) out.push(finding('mcp-permissions','medium','enableAllProjectMcpServers must stay off in shared settings'));
  if(s?.disableAllHooks===true) out.push(finding('mcp-permissions','critical','disableAllHooks would switch off the read-only guards'));
  if(s?.permissions?.defaultMode==='bypassPermissions') out.push(finding('mcp-permissions','critical','bypassPermissions must not be the shared default'));
  return out;
}

/** Minimal TOML reader for the [mcp_servers.*] tables of .codex/config.toml. */
export function parseCodexMcp(text){
  const servers={};let current=null;
  for(const raw of text.split('\n')){
    const line=raw.replace(/#.*$/,'').trim();
    if(!line) continue;
    const table=/^\[([^\]]+)\]$/.exec(line);
    if(table){const m=/^mcp_servers\.("?)([A-Za-z0-9_-]+)\1(\..+)?$/.exec(table[1]);current=m?(servers[m[2]]??={__subtables:[]}):null;if(m&&m[3])current.__subtables.push(m[3]);continue;}
    if(!current) continue;
    const kv=/^([A-Za-z0-9_]+)\s*=\s*(.+)$/.exec(line);
    if(!kv) continue;
    try{current[kv[1]]=JSON.parse(kv[2]);}catch{current[kv[1]]=kv[2];}
  }
  return servers;
}
export function checkCodexConfig(root=ROOT,baseline=loadBaseline(root)){
  const path='.codex/config.toml';
  if(!existsSync(join(root,path))) return [finding('codex','high','.codex/config.toml missing')];
  const out=[];
  const text=read(root,path);
  const servers=parseCodexMcp(text);
  const allowed=baseline.mcp.allowedServers,policy=baseline.mcp.codex;
  for(const [name,server] of Object.entries(servers)){
    if(!(name in allowed)){out.push(finding('codex','high',`unapproved Codex MCP server "${name}"`));continue;}
    if(server.url!==allowed[name]) out.push(finding('codex','high',`Codex server "${name}" must use ${allowed[name]}`));
    for(const key of ['bearer_token_env_var','bearer_token','http_headers','env_http_headers','env','command','args'])
      if(key in server) out.push(finding('codex','critical',`Codex server "${name}" must not define ${key}`));
    if(server.__subtables.length) out.push(finding('codex','critical',`Codex server "${name}" must not define sub-tables (headers/env)`));
    const enabled=Array.isArray(server.enabled_tools)?server.enabled_tools:null,disabled=Array.isArray(server.disabled_tools)?server.disabled_tools:[];
    if(!enabled||enabled.some(t=>!policy.enabledTools.includes(t))) out.push(finding('codex','high','Codex enabled_tools must be limited to '+policy.enabledTools.join('/')));
    for(const t of policy.disabledTools) if(!disabled.includes(t)) out.push(finding('codex','high',`Codex must disable "${t}" (no hook guard in Codex)`));
  }
  if(!servers['cloudflare-api']) out.push(finding('codex','high','Codex cloudflare-api server not configured'));
  if(findSecretPatterns(text).length) out.push(finding('codex','critical','.codex/config.toml contains a secret-like value'));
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
  // Observability is metered from 2026-12-01: the sampling rate must be explicit and traces off unless approved.
  if(cfg.observability?.enabled){
    const rate=cfg.observability.head_sampling_rate;
    if(typeof rate!=='number'||rate<=0||rate>1) out.push(finding('wrangler','high',`${path}: observability enabled without an explicit head_sampling_rate in (0,1]`));
    if(cfg.observability.traces?.enabled) out.push(finding('wrangler','high',`${path}: Workers traces add billable ingestion and need an approved ticket`));
  }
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
/** Validates the private baseline shape (kept in the private repository). */
export function validatePrivateBaseline(b){
  const errors=[];
  if(!b||typeof b!=='object') return ['not an object'];
  if(!Array.isArray(b?.cloudflare?.workers)) errors.push('cloudflare.workers must be an array');
  else for(const w of b.cloudflare.workers){
    if(typeof w.name!=='string'||!w.name) errors.push('worker without name');
    if(!Array.isArray(w.crons)) errors.push(`worker ${w.name}: crons must be an array`);
  }
  if(!Array.isArray(b?.cloudflare?.kvNamespaces)) errors.push('cloudflare.kvNamespaces must be an array');
  if(!Number.isInteger(b?.cloudflare?.zones?.expectedCount)) errors.push('cloudflare.zones.expectedCount must be an integer');
  if(!Number.isInteger(b?.cloudflare?.kvWriteEstimate?.writesPerDay)) errors.push('cloudflare.kvWriteEstimate.writesPerDay must be an integer');
  if(!b?.supabase?.edgeFunctions||typeof b.supabase.edgeFunctions!=='object') errors.push('supabase.edgeFunctions must be an object');
  if(findSecretPatterns(JSON.stringify(b)).length) errors.push('contains secret-like values');
  return errors;
}

/**
 * Account-level free-plan check. Needs the private baseline. Uses measured values
 * (`measurements`, e.g. from a read-only Analytics audit) when present, otherwise estimates.
 */
export function estimateCosts(policy,priv){
  const out=[];
  const limits=policy.freePlanLimits,guards=policy.costGuards,obsLimits=limits.observability;
  const errors=validatePrivateBaseline(priv);
  if(errors.length) return {findings:[finding('cost','high','private baseline invalid: '+errors.join('; '))],summary:null};
  const m=priv.measurements||{};
  const crons=priv.cloudflare.workers.flatMap(w=>w.crons.map(expr=>({worker:w.name,expr})));
  const cronTriggers=Number.isInteger(m.cronTriggers)?m.cronTriggers:crons.length;
  const cronInvocations=crons.reduce((sum,c)=>sum+cronRunsPerDay(c.expr),0);
  const requests=Number.isInteger(m.workerInvocationsPerDay)?m.workerInvocationsPerDay:cronInvocations;
  const kvWrites=Number.isInteger(m.kvWritesPerDayPeak)?m.kvWritesPerDayPeak:
    Number.isInteger(m.kvWritesPerDay)?m.kvWritesPerDay:priv.cloudflare.kvWriteEstimate.writesPerDay;
  const cronsVerified=Number.isInteger(m.cronTriggers)||priv.cloudflare.workers.every(w=>w.cronsVerified===true);
  const pct=(v,l)=>Math.round(v/l*1000)/10;

  if(Number.isInteger(m.cronTriggers)&&m.cronTriggers!==crons.length)
    out.push(finding('cost','medium',`measured cron triggers (${m.cronTriggers}) differ from the baseline (${crons.length}): update the private baseline`));
  if(cronTriggers>limits.cronTriggersPerAccount) out.push(finding('cost','high',`cron triggers ${cronTriggers} exceed the free limit ${limits.cronTriggersPerAccount}`));
  else if(cronTriggers>=guards.warnAtCronTriggers) out.push(finding('cost','medium',`cron triggers ${cronTriggers}/${limits.cronTriggersPerAccount}: close to the free limit`));
  if(!cronsVerified) out.push(finding('cost','medium','cron triggers of some Workers are not verified: the total may be higher'));

  const kvPct=pct(kvWrites,limits.kvWritesPerDay);
  if(kvPct>guards.kvWriteBudgetPercent) out.push(finding('cost','high',`KV writes ${kvWrites}/day (${kvPct}%) exceed the ${guards.kvWriteBudgetPercent}% budget of the free quota`));
  else if(kvPct>=guards.kvWriteWarnPercent) out.push(finding('cost','medium',`KV writes ${kvWrites}/day (${kvPct}% of the free quota): no new periodic KV writes without a reduction plan`));

  const reqPct=pct(requests,limits.workerRequestsPerDay);
  if(reqPct>=guards.requestWarnPercent) out.push(finding('cost','high',`Worker requests ${requests}/day (${reqPct}%) above ${guards.requestWarnPercent}% of the free quota`));
  if(pct(cronInvocations,limits.workerRequestsPerDay)>guards.cronRequestBudgetPercent) out.push(finding('cost','medium','cron invocations above the request budget'));
  if(priv.cloudflare.workers.length>limits.workersPerAccount*guards.workerCountWarnPercent/100) out.push(finding('cost','medium','worker count close to the free limit'));

  // Observability (new pricing from 2026-12-01): Free stops ingesting at the daily allowance.
  const obs=priv.cloudflare.observability||null;
  let obsSummary=null;
  if(obs){
    const allowanceMB=obsLimits.includedIngestionGBPerDay*1024;
    const ingestion=Number.isFinite(obs.ingestionMBPerDay)?obs.ingestionMBPerDay:null;
    const estimate=ingestion??(requests*(obs.eventsPerInvocation??3)*(obs.bytesPerEvent??2048)*(obs.headSamplingRate??1)/1048576);
    const obsPct=pct(estimate,allowanceMB);
    if(obs.headSamplingRate>guards.maxHeadSamplingRate) out.push(finding('cost','high','head_sampling_rate above 1 is invalid'));
    if(obsPct>guards.observabilityIngestionBudgetPercent) out.push(finding('cost','high',`Observability ingestion ~${estimate.toFixed(1)} MB/day (${obsPct}%) above ${guards.observabilityIngestionBudgetPercent}% of the free daily allowance: logs would be dropped`));
    else if(obsPct>=guards.observabilityIngestionWarnPercent) out.push(finding('cost','medium',`Observability ingestion ${obsPct}% of the free daily allowance`));
    if(ingestion===null) out.push(finding('cost','info','Observability ingestion is an estimate: read Billable Usage after 2026-12-01'));
    if(Number.isInteger(obs.tracesEnabledWorkers)&&obs.tracesEnabledWorkers>0) out.push(finding('cost','medium',`Workers traces enabled on ${obs.tracesEnabledWorkers} Worker(s): add billable ingestion, require an approved ticket`));
    obsSummary={workersEnabled:obs.workersEnabled,tracesEnabledWorkers:obs.tracesEnabledWorkers??null,headSamplingRate:obs.headSamplingRate,ingestionMBPerDay:Math.round(estimate*100)/100,ingestionMeasured:ingestion!==null,allowanceMBPerDay:allowanceMB,usagePercent:obsPct};
  }else out.push(finding('cost','medium','Observability usage not recorded in the private baseline'));

  if(priv.cloudflare.plan?.verified!==true) out.push(finding('cost','medium','Cloudflare plan not verified'));
  else if(!/free/i.test(priv.cloudflare.plan.value||'')) out.push(finding('cost','high','Cloudflare plan is not Free: usage beyond allowances is billable'));
  return {findings:out,summary:{
    source:m.source||'estimate',measuredAt:m.measuredAt||null,
    cronTriggers,cronTriggerLimit:limits.cronTriggersPerAccount,cronsVerified,
    workerRequestsPerDay:requests,requestLimitPerDay:limits.workerRequestsPerDay,requestUsagePercent:reqPct,
    kvWritesPerDay:kvWrites,kvWriteLimitPerDay:limits.kvWritesPerDay,kvWriteUsagePercent:kvPct,
    workers:priv.cloudflare.workers.length,workerLimit:limits.workersPerAccount,
    observability:obsSummary,
    plan:priv.cloudflare.plan?.value||null,planVerified:priv.cloudflare.plan?.verified===true,
  }};
}

/** Repository-side cost guard (CI): the committed Worker configuration adds no crons or paid bindings. */
export function checkRepositoryCosts(root=ROOT){
  const cfg=readJson(root,'cloudflare/public-snapshot-publisher/wrangler.jsonc');
  const out=[];
  if((cfg.triggers?.crons||[]).length) out.push(finding('cost','high','repository Worker config adds cron triggers'));
  return out;
}

/* ---------------------------------------------------------------- drift */
/**
 * Compare a sanitized export (cloudflare-export-sanitize.mjs output or its .data)
 * against the PRIVATE baseline. Export shape (all optional):
 * {workers:[{name,crons:[...]}], kvNamespaces:[{title,id}], zones:[{name}], edgeFunctions:[{slug,verifyJwt}]}
 * Names that are not in the baseline are reported as fingerprints only.
 */
export function detectDrift(priv,exported){
  const errors=validatePrivateBaseline(priv);
  if(errors.length) return [finding('drift','high','private baseline invalid: '+errors.join('; '))];
  const data=exported?.data||exported||{};
  const out=[];
  const known=new Map(priv.cloudflare.workers.map(w=>[w.name,w]));
  if(Array.isArray(data.workers)){
    const seen=new Set();
    for(const w of data.workers){
      seen.add(w.name);
      const base=known.get(w.name);
      if(!base){out.push(finding('drift','high',`unapproved Worker present (fingerprint ${fingerprint(w.name)})`));continue;}
      if(Array.isArray(w.crons)){
        const a=[...w.crons].sort().join('|'),b=[...base.crons].sort().join('|');
        if(a!==b) out.push(finding('drift',base.role==='production'?'high':'medium',`Worker ${w.name}: cron changed`));
      }
      if(base.workersDev!==undefined&&w.workersDev!==undefined&&w.workersDev!==base.workersDev) out.push(finding('drift','medium',`Worker ${w.name}: workers.dev exposure changed`));
    }
    for(const [name,w] of known) if(!seen.has(name)) out.push(finding('drift',w.role==='production'?'critical':'info',`Worker ${name} missing`+(w.role==='production'?'':' (expected after approved cleanup)')));
  }
  if(Array.isArray(data.kvNamespaces)){
    const kv=new Map(priv.cloudflare.kvNamespaces.map(k=>[k.title,k]));
    for(const k of data.kvNamespaces) if(!kv.has(k.title)) out.push(finding('drift','medium',`unapproved KV namespace (fingerprint ${fingerprint(k.title)})`));
    for(const [title,k] of kv) if(!data.kvNamespaces.some(x=>x.title===title)) out.push(finding('drift',k.role==='production'?'critical':'info',`KV namespace ${title} missing`));
  }
  if(Array.isArray(data.zones)&&data.zones.length!==priv.cloudflare.zones.expectedCount)
    out.push(finding('drift','medium',`zone count ${data.zones.length} differs from baseline ${priv.cloudflare.zones.expectedCount}: review DNS/WAF/SSL checklist`));
  if(Array.isArray(data.edgeFunctions)){
    const expected=priv.supabase.edgeFunctions;
    for(const fn of data.edgeFunctions){
      const e=expected[fn.slug];
      if(!e){out.push(finding('drift','high',`unapproved Edge Function ${fn.slug}`));continue;}
      if(e.verifyJwt===true&&fn.verifyJwt!==true) out.push(finding('drift','critical',`Edge Function ${fn.slug}: verify_jwt disabled`));
      if(e.verifyJwt===false&&fn.verifyJwt===true) out.push(finding('drift','medium',`Edge Function ${fn.slug}: verify_jwt enabled (may break public login/onboarding)`));
    }
    for(const slug of Object.keys(expected)) if(!data.edgeFunctions.some(f=>f.slug===slug)) out.push(finding('drift','high',`Edge Function ${slug} missing`));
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

/* ------------------------------------------------------ confidentiality */
export const PUBLIC_STANDARD_FILES=['AGENTS.md','CLAUDE.md','README.md','.mcp.json','.codex/config.toml','.claude/settings.json',
  'docs/security/cloudflare-code-mode.md','docs/security/cloudflare-audit-checklist.md','docs/security/cloudflare-governance.md',
  'docs/security/cloudflare-rollback.md','docs/security/cloudflare-cost-control.md','docs/security/cloudflare-baseline.json',
  'docs/security/cloudflare-audit-register.jsonl'];
// Fragments assembled at runtime so this file never contains the identifiers it looks for.
const QA_PROJECT_REF=['syw','xretbfgwxwhvdcknq'].join('');
const CONFIDENTIAL_PATTERNS=[
  ['internal-32-hex-id',/\b[0-9a-f]{32}\b/],
  ['qa-or-stage-resource-name',/\b[a-z0-9]+(?:-[a-z0-9]+)*-(?:qa|stage|demo|tmp|watchdog|ota)(?:-[a-z0-9]+)*\b/],
  ['temporary-kv-title',/\bLTS_[A-Z0-9_]*(?:TMP|STAGE|QA|OTA)[A-Z0-9_]*\b/],
  ['qa-supabase-project-ref',new RegExp(QA_PROJECT_REF)],
  ['worker-version-uuid',/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/],
];
/** Public standard files must not expose internal identifiers, QA resources or secrets. */
export function checkPublicConfidentiality(root=ROOT,files=PUBLIC_STANDARD_FILES){
  const out=[];
  for(const file of files){
    if(!existsSync(join(root,file))) continue;
    const text=read(root,file);
    for(const [label,re] of CONFIDENTIAL_PATTERNS) if(re.test(text)) out.push(finding('confidentiality','high',`${file}: ${label} in a public file (move it to the private repository)`));
    for(const label of findSecretPatterns(text)) out.push(finding('confidentiality','critical',`${file}: ${label}`));
  }
  return out;
}

/* ------------------------------------------------------------- runners */
export function runAll(root=ROOT){
  const baseline=loadBaseline(root);
  const findings=[
    ...checkMcpConfig(root,baseline),
    ...checkClaudeSettings(root,baseline),
    ...checkCodexConfig(root,baseline),
    ...checkWranglerConfig(root),
    ...checkRepositoryCosts(root),
    ...checkCsp(root,baseline),
    ...checkRuntimeConfig(root,baseline),
    ...checkWorkflows(root),
    ...checkAuditRegister(root),
    ...checkPublicConfidentiality(root),
  ];
  return {findings};
}
export const blocking=findings=>findings.filter(f=>f.severity==='critical'||f.severity==='high');

function argValue(args,name){const i=args.indexOf(name);return i>=0?args[i+1]:undefined;}
function readJsonFile(path){try{return JSON.parse(readFileSync(path,'utf8'));}catch{console.error('NOT_VALID_JSON: '+name(path));process.exit(2);}}
const name=p=>String(p).split('/').pop();

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
  const [mode='check',...rest]=process.argv.slice(2);
  let result;
  if(mode==='check') result=runAll();
  else if(mode==='cost'||mode==='drift'){
    const basePath=argValue(rest,'--baseline');
    if(!basePath){console.error(`Usage: ${mode} --baseline <private-baseline.json>${mode==='drift'?' --export <sanitized.json>':''}`);process.exit(2);}
    const priv=readJsonFile(basePath);
    if(mode==='cost') result=estimateCosts(loadBaseline(),priv);
    else{
      const exp=argValue(rest,'--export');
      if(!exp){console.error('Usage: drift --baseline <private-baseline.json> --export <sanitized.json>');process.exit(2);}
      result={findings:detectDrift(priv,readJsonFile(exp))};
    }
  }
  else{console.error('Usage: check | cost --baseline <file> | drift --baseline <file> --export <file>');process.exit(2);}
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
  process.exit(blocking(result.findings).length?1:0);
}
