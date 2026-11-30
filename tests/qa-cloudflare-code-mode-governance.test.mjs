/**
 * LTS Cloudflare Code Mode Standard V1.1 — offline governance contract.
 * Runs in the existing CI via `node --test tests/*.test.mjs`.
 * No network, no credentials, no Cloudflare/Supabase calls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,cpSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {
  ROOT,OFFICIAL_MCP_URL,runAll,blocking,loadBaseline,checkMcpConfig,checkClaudeSettings,checkWranglerConfig,
  checkCsp,checkRuntimeConfig,checkWorkflows,checkAuditRegister,estimateCosts,cronRunsPerDay,detectDrift,fingerprint,
} from '../scripts/cloudflare-governance-check.mjs';
import {analyseCode,decide,hookOutput,WRITE_WINDOW_ENV} from '../scripts/cloudflare-mcp-readonly-guard.mjs';
import {sanitize,sanitizeExport,findSecretPatterns,REDACTED} from '../scripts/cloudflare-export-sanitize.mjs';

const baseline=loadBaseline();
const EXEC='mcp__cloudflare-api__execute';
// Synthetic secret-shaped samples are assembled at runtime so the repository never stores one.
const fakeSupabaseSecret=()=>'sb_'+'secret_'+'Z9y8X7w6V5u4T3s2R1q0';
const fakeGithubToken=()=>'gh'+'p_'+'A'.repeat(36);

function sandbox(){
  const dir=mkdtempSync(join(tmpdir(),'lts-cf-gov-'));
  for(const p of ['.mcp.json','.claude','docs/security','scripts','runtime-config.mjs','cloudflare','.github','index.html','amministratore','documenti','porti','privacy','recupera-password.html','shell.html','status','viaggi','copilota'])
    cpSync(join(ROOT,p),join(dir,p),{recursive:true});
  return dir;
}

test('repository satisfies every blocking governance check',()=>{
  const result=runAll();
  assert.deepEqual(blocking(result.findings),[],JSON.stringify(blocking(result.findings)));
});

test('MCP: only the official Cloudflare Code Mode server, OAuth only, no inline credentials',()=>{
  const cfg=JSON.parse(readFileSync(join(ROOT,'.mcp.json'),'utf8'));
  assert.deepEqual(Object.keys(cfg.mcpServers),['cloudflare-api']);
  assert.equal(cfg.mcpServers['cloudflare-api'].url,OFFICIAL_MCP_URL);
  assert.equal(OFFICIAL_MCP_URL,'https://mcp.cloudflare.com/mcp');
  const dir=sandbox();
  try{
    writeFileSync(join(dir,'.mcp.json'),JSON.stringify({mcpServers:{'cloudflare-api':{type:'http',url:OFFICIAL_MCP_URL,headers:{Authorization:'Bearer x'}}}}));
    assert.ok(checkMcpConfig(dir,baseline).some(f=>f.severity==='critical'&&/headers/.test(f.message)));
    writeFileSync(join(dir,'.mcp.json'),JSON.stringify({mcpServers:{'cloudflare-api':{type:'http',url:'https://mcp.example.net/mcp'}}}));
    assert.ok(checkMcpConfig(dir,baseline).some(f=>/must use/.test(f.message)));
    writeFileSync(join(dir,'.mcp.json'),JSON.stringify({mcpServers:{'cloudflare-api':{type:'http',url:OFFICIAL_MCP_URL},other:{url:'https://x.test'}}}));
    assert.ok(checkMcpConfig(dir,baseline).some(f=>/unapproved MCP server/.test(f.message)));
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('MCP permissions: execute always asks, guard hook mandatory, deploy commands never pre-approved',()=>{
  assert.deepEqual(checkClaudeSettings(),[]);
  const dir=sandbox();
  try{
    const path=join(dir,'.claude/settings.json');
    const s=JSON.parse(readFileSync(path,'utf8'));
    writeFileSync(path,JSON.stringify({...s,permissions:{...s.permissions,allow:[...s.permissions.allow,EXEC]}}));
    assert.ok(checkClaudeSettings(dir).some(f=>f.severity==='critical'));
    writeFileSync(path,JSON.stringify({...s,permissions:{...s.permissions,allow:[...s.permissions.allow,'Bash(npx wrangler deploy:*)']}}));
    assert.ok(checkClaudeSettings(dir).some(f=>f.severity==='critical'));
    writeFileSync(path,JSON.stringify({...s,hooks:{}}));
    assert.ok(checkClaudeSettings(dir).some(f=>/guard hook missing/.test(f.message)));
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('read-only guard: GET and GraphQL analytics pass, writes and ambiguous calls are denied',()=>{
  const get="async()=>cloudflare.request({method:'GET',path:`/accounts/${id}/workers/scripts`})";
  const gql="async()=>cloudflare.request({method:'POST',path:'/graphql',body:{query:'query { viewer { zones { zoneTag } } }'}})";
  assert.equal(decide({tool_name:EXEC,tool_input:{code:get}}).decision,'allow-readonly');
  assert.equal(decide({tool_name:EXEC,tool_input:{code:gql}}).decision,'allow-readonly');
  assert.equal(hookOutput(decide({tool_name:EXEC,tool_input:{code:get}})),null);
  for(const code of [
    "cloudflare.request({method:'PUT',path:'/accounts/a/workers/scripts/x'})",
    "cloudflare.request({method:\"DELETE\",path:'/zones/z/dns_records/r'})",
    "cloudflare.request({'method':'patch',path:'/zones/z/settings/ssl'})",
    "cloudflare.request({method:m,path:'/zones'})",
    "client.post('/accounts/a/workers/scripts/x/secrets',{})",
    "cloudflare.request({method:'POST',path:'/graphql',body:{query:'mutation { x }'}})",
    "cloudflare.request({method:'POST',path:'/accounts/a/rules/lists'})",
    "cloudflare.request({path:'/zones/z/purge_cache',body:{purge_everything:true}})",
    '',
  ]){
    const result=decide({tool_name:EXEC,tool_input:{code}});
    assert.equal(result.decision,'deny',code);
    assert.equal(hookOutput(result).hookSpecificOutput.permissionDecision,'deny');
  }
  // Comments cannot smuggle or hide methods.
  assert.equal(decide({tool_name:EXEC,tool_input:{code:"// method:'DELETE'\ncloudflare.request({method:'GET',path:'/zones'})"}}).decision,'allow-readonly');
  assert.equal(decide({tool_name:'mcp__cloudflare-api__search',tool_input:{code:"method:'DELETE'"}}).decision,'pass');
  assert.equal(decide({tool_name:'mcp__plugin_cloudflare_cloudflare-api__execute',tool_input:{code:"x.delete('/k')"}}).decision,'deny');
  assert.deepEqual(analyseCode(get).writes,[]);
});

test('read-only guard: an owner write window downgrades to "ask", never to allow, and expires',()=>{
  const code="cloudflare.request({method:'PUT',path:'/accounts/a/workers/scripts/x/settings'})";
  const now=Date.parse('2026-12-01T10:00:00Z');
  assert.equal(decide({tool_name:EXEC,tool_input:{code}},{env:{[WRITE_WINDOW_ENV]:'2026-12-01T11:00:00Z'},now}).decision,'ask');
  assert.equal(decide({tool_name:EXEC,tool_input:{code}},{env:{[WRITE_WINDOW_ENV]:'2026-12-01T09:00:00Z'},now}).decision,'deny');
  assert.equal(decide({tool_name:EXEC,tool_input:{code}},{env:{[WRITE_WINDOW_ENV]:'2026-12-02T10:00:00Z'},now}).decision,'deny','windows longer than 2 hours are rejected');
  assert.equal(decide({tool_name:EXEC,tool_input:{code}},{env:{[WRITE_WINDOW_ENV]:'not-a-date'},now}).decision,'deny');
});

test('read-only guard CLI speaks the PreToolUse hook contract and fails closed',()=>{
  const script=join(ROOT,'scripts/cloudflare-mcp-readonly-guard.mjs');
  const env={...process.env};delete env[WRITE_WINDOW_ENV];
  const run=input=>spawnSync(process.execPath,[script],{input,encoding:'utf8',env});
  const denied=run(JSON.stringify({tool_name:EXEC,tool_input:{code:"cloudflare.request({method:'DELETE',path:'/x'})"}}));
  assert.equal(denied.status,0);
  assert.equal(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecision,'deny');
  const allowed=run(JSON.stringify({tool_name:EXEC,tool_input:{code:"cloudflare.request({method:'GET',path:'/zones'})"}}));
  assert.equal(allowed.status,0);assert.equal(allowed.stdout,'');
  const broken=run('{not json');
  assert.equal(JSON.parse(broken.stdout).hookSpecificOutput.permissionDecision,'deny');
});

test('wrangler config: repository keeps the safe publisher default and free-plan bindings only',()=>{
  assert.deepEqual(checkWranglerConfig(),[]);
  const dir=sandbox();
  try{
    const path=join(dir,'cloudflare/public-snapshot-publisher/wrangler.jsonc');
    const cfg=JSON.parse(readFileSync(path,'utf8'));
    writeFileSync(path,JSON.stringify({...cfg,vars:{...cfg.vars,GITHUB_TOKEN:'x'},r2_buckets:[{binding:'B'}],triggers:{crons:['* * * * *']}}));
    const f=checkWranglerConfig(dir);
    assert.ok(f.some(x=>x.severity==='critical'&&/GITHUB_TOKEN/.test(x.message)));
    assert.ok(f.some(x=>/r2_buckets/.test(x.message)));
    assert.ok(f.some(x=>/crons empty/.test(x.message)));
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('CSP and runtime config: unauthorized endpoints, unsafe-eval and privileged keys are detected',()=>{
  assert.deepEqual(blocking(checkCsp()),[]);
  assert.deepEqual(checkRuntimeConfig(),[]);
  const dir=sandbox();
  try{
    const index=join(dir,'index.html');
    writeFileSync(index,readFileSync(index,'utf8').replace("script-src 'self'","script-src 'self' 'unsafe-eval'").replace('connect-src \'self\'','connect-src \'self\' https://evil.example'));
    const f=checkCsp(dir,baseline,['index.html']);
    assert.ok(f.some(x=>/unsafe-eval/.test(x.message)));
    assert.ok(f.some(x=>/evil\.example/.test(x.message)));
    const rc=join(dir,'runtime-config.mjs');
    writeFileSync(rc,readFileSync(rc,'utf8').replace(/"publishableKey": "[^"]+"/,`"publishableKey": "${fakeSupabaseSecret()}"`).replace('https://otrqynkscpbeyuvdlgpg.supabase.co/functions/v1/lts-payroll','http://unknown.example/fn'));
    const r=checkRuntimeConfig(dir,baseline);
    assert.ok(r.some(x=>x.severity==='critical'));
    assert.ok(r.some(x=>/without TLS/.test(x.message)));
    assert.ok(r.some(x=>/not approved/.test(x.message)));
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('CI: existing workflows keep minimal permissions and SHA-pinned actions',()=>{
  assert.deepEqual(checkWorkflows(),[]);
  const dir=sandbox();
  try{
    writeFileSync(join(dir,'.github/workflows/bad.yml'),'name: x\non: pull_request_target\njobs:\n  a:\n    steps:\n      - uses: actions/checkout@v4\n');
    const f=checkWorkflows(dir,['.github/workflows/bad.yml']);
    assert.ok(f.some(x=>/pull_request_target/.test(x.message)));
    assert.ok(f.some(x=>/not pinned/.test(x.message)));
    assert.ok(f.some(x=>/permissions missing/.test(x.message)));
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('cost control: cron arithmetic and free-plan quota guard',()=>{
  assert.equal(cronRunsPerDay('*/15 * * * *'),96);
  assert.equal(cronRunsPerDay('8,38 * * * *'),48);
  assert.equal(cronRunsPerDay('2,17,32,47 * * * *'),96);
  assert.equal(cronRunsPerDay('2-57/5 * * * *'),288);
  assert.equal(cronRunsPerDay('19 */6 * * *'),4);
  assert.throws(()=>cronRunsPerDay('@hourly'));
  const cost=estimateCosts(baseline);
  assert.deepEqual(cost.findings,[]);
  assert.ok(cost.summary.cronTriggers<=cost.summary.cronTriggerLimit);
  assert.ok(cost.summary.kvWritesPerDayEstimate<cost.summary.kvWriteLimitPerDay);
  const extra=structuredClone(baseline);
  extra.cloudflare.workers.public.push({name:'n1',role:'x',crons:['0 * * * *','30 * * * *','45 * * * *']});
  assert.ok(estimateCosts(extra).findings.some(f=>f.severity==='high'&&/cron triggers/.test(f.message)));
  extra.cloudflare.kvWriteEstimate.writesPerDay=900;
  assert.ok(estimateCosts(extra).findings.some(f=>/KV writes/.test(f.message)));
});

test('drift detection: unapproved Workers, cron changes, missing KV and disabled verify_jwt',()=>{
  const clean={workers:[
    ...baseline.cloudflare.workers.public.map(w=>({name:w.name,crons:w.crons})),
  ],kvNamespaces:[{title:'CONTAINER_BOOKING_SCHEDULES'}],zones:[],
  edgeFunctions:Object.entries(baseline.supabase.edgeFunctions).map(([slug,v])=>({slug,verifyJwt:v.verifyJwt}))};
  assert.deepEqual(detectDrift(baseline,clean).filter(f=>f.severity!=='info'),[]);
  const bad=structuredClone(clean);
  bad.workers.push({name:'unexpected-worker',crons:[]});
  bad.workers[0].crons=['* * * * *'];
  bad.kvNamespaces=[];
  bad.zones=[{name:'example.test'}];
  bad.edgeFunctions.find(f=>f.slug==='lts-payroll').verifyJwt=false;
  const f=detectDrift(baseline,bad);
  assert.ok(f.some(x=>x.message.includes(fingerprint('unexpected-worker'))));
  assert.ok(!f.some(x=>x.message.includes('unexpected-worker')),'non-public names are never echoed');
  assert.ok(f.some(x=>/cron changed/.test(x.message)));
  assert.ok(f.some(x=>x.severity==='critical'&&/KV namespace/.test(x.message)));
  assert.ok(f.some(x=>x.severity==='critical'&&/lts-payroll: verify_jwt disabled/.test(x.message)));
  assert.ok(f.some(x=>/zone count/.test(x.message)));
});

test('baseline contains no secrets and never names non-public resources in clear text',()=>{
  const text=readFileSync(join(ROOT,'docs/security/cloudflare-baseline.json'),'utf8');
  assert.deepEqual(findSecretPatterns(text),[]);
  for(const fp of baseline.cloudflare.workers.nonPublicFingerprints) assert.match(fp,/^[0-9a-f]{16}$/);
  assert.equal(baseline.cloudflare.workers.public.length+baseline.cloudflare.workers.nonPublicFingerprints.length,baseline.cloudflare.workers.total);
  assert.equal(baseline.cloudflare.kvNamespaces.public.length+baseline.cloudflare.kvNamespaces.nonPublicFingerprints.length,baseline.cloudflare.kvNamespaces.total);
});

test('export sanitizer removes secrets deterministically and refuses incomplete output',()=>{
  const raw={account:{name:'acct',email:'owner'+'@'+'example.com'},
    workers:[{name:'w',bindings:[{type:'secret_text',name:'GITHUB_TOKEN',text:fakeGithubToken()},{type:'plain_text',name:'MODE',text:'no'}],
    settings:{api_key:'abc',token:{value:'nested'},note:'x '+fakeSupabaseSecret()}}]};
  const out=sanitize(raw);
  const s=JSON.stringify(out);
  assert.deepEqual(findSecretPatterns(s),[]);
  assert.equal(out.workers[0].bindings[0].name,'GITHUB_TOKEN');
  assert.equal(out.workers[0].bindings[0].text,REDACTED);
  assert.equal(out.workers[0].bindings[1].text,'no');
  assert.equal(out.workers[0].settings.api_key,REDACTED);
  assert.equal(out.workers[0].settings.token.value,REDACTED);
  assert.equal(out.workers[0].settings.note,REDACTED);
  assert.equal(out.account.email,REDACTED);
  const a=sanitizeExport(raw,{now:new Date(0)}),b=sanitizeExport(structuredClone(raw),{now:new Date(0)});
  assert.equal(a.sha256,b.sha256);
  assert.match(a.sha256,/^[0-9a-f]{64}$/);
});

test('audit register is append-only, secret-free and complete',()=>{
  assert.deepEqual(checkAuditRegister(),[]);
  const ok='{"date":"2026-11-30","standard":"s","scope":"x","tool":"t","mode":"read-only","result":"pass","summary":"ok"}';
  assert.ok(checkAuditRegister(ROOT,ok+'\n'+ok.replace('2026-11-30','2026-11-01')).some(f=>/chronological/.test(f.message)));
  assert.ok(checkAuditRegister(ROOT,ok.replace('"ok"',JSON.stringify('leak '+fakeGithubToken()))).some(f=>f.severity==='critical'));
  assert.ok(checkAuditRegister(ROOT,ok.replace('read-only','approved-change')).some(f=>/approval reference/.test(f.message)));
  assert.ok(checkAuditRegister(ROOT,'{"date":"2026-11-30"}').some(f=>/missing/.test(f.message)));
});

test('governance standard is documented and wired into agent instructions',()=>{
  for(const doc of ['cloudflare-code-mode','cloudflare-audit-checklist','cloudflare-governance','cloudflare-rollback','cloudflare-cost-control']){
    const text=readFileSync(join(ROOT,`docs/security/${doc}.md`),'utf8');
    assert.match(text,/Cloudflare Code Mode/);
    assert.deepEqual(findSecretPatterns(text).filter(x=>x!=='email'),[],doc);
  }
  const agents=readFileSync(join(ROOT,'AGENTS.md'),'utf8');
  assert.match(agents,/Cloudflare Code Mode/);
  assert.match(agents,/docs\/security\/cloudflare-governance\.md/);
  assert.match(readFileSync(join(ROOT,'CLAUDE.md'),'utf8'),/@AGENTS\.md/);
  assert.match(readFileSync(join(ROOT,'README.md'),'utf8'),/docs\/security\/cloudflare-code-mode\.md/);
});
