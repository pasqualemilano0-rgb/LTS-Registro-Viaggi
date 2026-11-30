#!/usr/bin/env node
/**
 * LTS Cloudflare Code Mode — structural read-only guard (Claude Code PreToolUse hook).
 *
 * Primary barrier: the OAuth consent grants READ permission groups only.
 * This hook is defense in depth on the client and is fail-closed:
 *
 *  1. Tool allowlist. Every MCP tool whose server name contains "cloudflare"
 *     (project server, Cloudflare plugin, claude.ai connector) is classified:
 *     read-only tools pass to the normal permission flow, `execute` is
 *     validated, everything else (per-endpoint tools of `?codemode=false`,
 *     create/update/delete/query tools, unknown tools) is denied.
 *  2. Structural validation of `execute` code. The code is tokenized by a
 *     real JavaScript lexer (strings, templates with nested expressions,
 *     comments). It is accepted only if:
 *       - `cloudflare` is used exclusively as `cloudflare.request({ ... })`
 *         with a single object-literal argument (no alias, no destructuring,
 *         no `.call/.apply/.bind`, no optional chaining, no computed access);
 *       - the options object has only static keys among method/path/query/body,
 *         no spread, no shorthand, no computed keys, no duplicates, no headers;
 *       - `method` is the plain literal 'GET', or 'POST' only for the GraphQL
 *         Analytics endpoint with a static `query` that is not a mutation;
 *       - reflection and escape hatches are absent (eval, Function, constructor,
 *         prototype, globalThis, this, import, fetch, Reflect, Proxy, with, ...);
 *       - member access with brackets uses numeric literals only;
 *       - there are no regex literals, tagged templates, unicode-escaped or
 *         non-ASCII identifiers, private names or unterminated tokens.
 *     Anything the validator does not understand is denied.
 *  3. Owner write window. Only an explicit, time-boxed authorization
 *     (LTS_CLOUDFLARE_WRITE_WINDOW = ISO timestamp, at most 2 hours ahead, set
 *     by the owner when starting the client) downgrades a write from "deny"
 *     to "ask". Nothing is ever auto-approved by this hook.
 *
 * No network access, no credentials, no logging of the inspected code.
 */
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export const WRITE_WINDOW_ENV='LTS_CLOUDFLARE_WRITE_WINDOW';
export const MAX_WRITE_WINDOW_MS=2*60*60*1000;
const MAX_CODE_LENGTH=100000;
const MAX_TOKENS=20000;
const MAX_DEPTH=64;

/* ------------------------------------------------------------- tools */
// Server-side tools that never call the account API with write effects.
const READ_ONLY_TOOLS=new Set([
  'docs','search','whoami','search_cloudflare_documentation','migrate_pages_to_workers_guide',
  'workers_list','workers_get_worker','workers_get_worker_code','kv_namespaces_list','kv_namespace_get',
  'd1_databases_list','d1_database_get','r2_buckets_list','r2_bucket_get','hyperdrive_configs_list','hyperdrive_config_get',
  'accounts_list',
]);
const EXECUTE_INPUT_KEYS=new Set(['code','account_id','truncate']);

/** Splits an MCP tool name "mcp__<server>__<tool>" (server may contain "__" for plugins). */
export function parseToolName(name){
  const m=/^mcp__(.+)__([A-Za-z0-9_-]+)$/.exec(String(name||''));
  return m?{server:m[1],tool:m[2]}:null;
}
export function isCloudflareTool(name){
  const parsed=parseToolName(name);
  return Boolean(parsed&&/cloudflare/i.test(parsed.server));
}

/* ------------------------------------------------------------- lexer */
class GuardError extends Error{constructor(code){super(code);this.code=code;}}
const fail=code=>{throw new GuardError(code);};

const PUNCTUATORS=['>>>=','...','===','!==','**=','<<=','>>=','>>>','&&=','||=','??=',
  '=>','==','!=','<=','>=','&&','||','??','?.','++','--','+=','-=','*=','/=','%=','&=','|=','^=','**','<<','>>',
  '{','}','(',')','[',']',';',',','<','>','+','-','*','/','%','&','|','^','!','~','?',':','=','.','@','#'];
const KEYWORDS_BEFORE_EXPRESSION=new Set(['return','typeof','case','do','else','in','of','new','delete','void','throw','instanceof','yield','await']);

function regexAllowedAfter(prev){
  if(!prev) return true;
  // After "}" a slash may start a regex (block end) or divide (object literal): treat as regex, i.e. deny.
  if(prev.type==='punct') return prev.value!==')'&&prev.value!==']';
  if(prev.type==='ident') return KEYWORDS_BEFORE_EXPRESSION.has(prev.value);
  return false;
}

function readString(src,i,quote){
  let j=i+1,cooked='',escaped=false;
  while(j<src.length){
    const c=src[j];
    if(c==='\\'){escaped=true;cooked+=src[j+1]??'';j+=2;continue;}
    if(c===quote) return {end:j+1,raw:src.slice(i,j+1),cooked,escaped};
    if(c==='\n'||c==='\r') fail('UNTERMINATED_STRING');
    cooked+=c;j++;
  }
  fail('UNTERMINATED_STRING');
}

/** Tokenizes JavaScript. Stops at an unmatched "}" when `inTemplate` (returns its index). */
export function tokenize(src,start=0,inTemplate=false,depth=0){
  if(depth>MAX_DEPTH) fail('NESTING_TOO_DEEP');
  const tokens=[];let i=start,braces=0;
  const push=t=>{tokens.push(t);if(tokens.length>MAX_TOKENS) fail('CODE_TOO_COMPLEX');};
  const prevSignificant=()=>tokens[tokens.length-1];
  while(i<src.length){
    const c=src[i];
    if(/\s/.test(c)){i++;continue;}
    if(c==='/'&&src[i+1]==='/'){while(i<src.length&&src[i]!=='\n')i++;continue;}
    if(c==='/'&&src[i+1]==='*'){const end=src.indexOf('*/',i+2);if(end<0)fail('UNTERMINATED_COMMENT');i=end+2;continue;}
    if(c==='\\') fail('UNICODE_ESCAPE_NOT_ALLOWED');
    if(/[A-Za-z_$]/.test(c)){
      let j=i+1;while(j<src.length&&/[A-Za-z0-9_$]/.test(src[j]))j++;
      if(src[j]==='\\') fail('UNICODE_ESCAPE_NOT_ALLOWED');
      push({type:'ident',value:src.slice(i,j)});i=j;continue;
    }
    if(/[0-9]/.test(c)||(c==='.'&&/[0-9]/.test(src[i+1]||''))){
      let j=i+1;while(j<src.length&&/[0-9A-Za-z_.]/.test(src[j]))j++;
      push({type:'num',value:src.slice(i,j)});i=j;continue;
    }
    if(c==='"'||c==="'"){const s=readString(src,i,c);push({type:'str',value:s.cooked,raw:s.raw,escaped:s.escaped});i=s.end;continue;}
    if(c==='`'){
      const quasis=[],exprs=[];let j=i+1,chunk='';
      for(;;){
        if(j>=src.length) fail('UNTERMINATED_TEMPLATE');
        const d=src[j];
        if(d==='\\'){chunk+=d+(src[j+1]??'');j+=2;continue;}
        if(d==='`'){quasis.push(chunk);j++;break;}
        if(d==='$'&&src[j+1]==='{'){
          quasis.push(chunk);chunk='';
          const inner=tokenize(src,j+2,true,depth+1);
          exprs.push(inner.tokens);j=inner.end+1;continue;
        }
        chunk+=d;j++;
      }
      push({type:'tmpl',quasis,exprs});i=j;continue;
    }
    if(c.charCodeAt(0)>127) fail('NON_ASCII_SOURCE_NOT_ALLOWED');
    const p=PUNCTUATORS.find(x=>src.startsWith(x,i));
    if(!p) fail('UNKNOWN_CHARACTER');
    if(p==='/'||p==='/='){
      if(regexAllowedAfter(prevSignificant())) fail('REGEX_LITERAL_NOT_ALLOWED');
    }
    if(p==='#'||p==='@') fail('PRIVATE_OR_DECORATOR_NOT_ALLOWED');
    if(inTemplate){
      if(p==='{')braces++;
      if(p==='}'){if(braces===0)return {tokens,end:i};braces--;}
    }
    push({type:'punct',value:p});i+=p.length;
  }
  if(inTemplate) fail('UNTERMINATED_TEMPLATE');
  return {tokens,end:i};
}

/* --------------------------------------------------------- validator */
const FORBIDDEN_IDENTIFIERS=new Set([
  'eval','Function','AsyncFunction','GeneratorFunction','constructor','prototype','__proto__',
  '__defineGetter__','__defineSetter__','__lookupGetter__','__lookupSetter__','Reflect','Proxy',
  'globalThis','global','self','window','frames','this','arguments','import','require','module','exports','process',
  'fetch','XMLHttpRequest','WebSocket','EventSource','navigator','caches','Worker','SharedWorker','importScripts',
  'setTimeout','setInterval','with','call','apply','bind','defineProperty','defineProperties',
  'getOwnPropertyDescriptor','getOwnPropertyDescriptors','getPrototypeOf','setPrototypeOf','Symbol',
  'WebAssembly','Atomics','SharedArrayBuffer','debugger','request','headers','env','connect','sockets',
]);
const OPTION_KEYS=new Set(['method','path','query','body']);
const GRAPHQL_PATHS=new Set(['/graphql','/client/v4/graphql']);

const isMemberBase=t=>t&&((t.type==='ident'&&!KEYWORDS_BEFORE_EXPRESSION.has(t.value))||t.type==='str'||t.type==='tmpl'||t.type==='num'||(t.type==='punct'&&[')',']'].includes(t.value)));

function matching(tokens,openIndex){
  const open=tokens[openIndex].value,close={'{':'}','(':')','[':']'}[open];
  let depth=0;
  for(let k=openIndex;k<tokens.length;k++){
    const t=tokens[k];
    if(t.type!=='punct')continue;
    if(t.value==='{'||t.value==='('||t.value==='[')depth++;
    if(t.value==='}'||t.value===')'||t.value===']'){depth--;if(depth===0){if(t.value!==close)fail('UNBALANCED');return k;}}
  }
  fail('UNBALANCED');
}

/** Splits object-literal body tokens into top-level comma-separated entries. */
function splitEntries(tokens){
  const entries=[];let current=[],depth=0;
  for(const t of tokens){
    if(t.type==='punct'&&['{','(','['].includes(t.value))depth++;
    if(t.type==='punct'&&['}',')',']'].includes(t.value))depth--;
    if(depth===0&&t.type==='punct'&&t.value===','){entries.push(current);current=[];continue;}
    current.push(t);
  }
  if(current.length)entries.push(current);
  return entries;
}

function parseObjectLiteral(tokens){
  const entries=new Map();
  for(const entry of splitEntries(tokens)){
    const [key,colon,...value]=entry;
    if(!key) fail('EMPTY_OPTION');
    if(key.type==='punct') fail(key.value==='...'?'SPREAD_NOT_ALLOWED':key.value==='['?'COMPUTED_KEY_NOT_ALLOWED':'INVALID_OPTION_KEY');
    if(!(key.type==='ident'||(key.type==='str'&&!key.escaped))) fail('INVALID_OPTION_KEY');
    if(!colon||colon.type!=='punct'||colon.value!==':') fail('SHORTHAND_OR_METHOD_NOT_ALLOWED');
    if(!value.length) fail('EMPTY_OPTION_VALUE');
    const name=key.value;
    if(entries.has(name)) fail('DUPLICATE_OPTION');
    entries.set(name,value);
  }
  return entries;
}

function staticString(value){
  if(value.length!==1) return null;
  const t=value[0];
  if(t.type==='str'&&!t.escaped) return t.value;
  if(t.type==='tmpl'&&t.exprs.length===0&&!t.quasis[0].includes('\\')) return t.quasis[0];
  return null;
}

function validateRequest(tokens,callOpen,requests){
  const close=matching(tokens,callOpen);
  const args=tokens.slice(callOpen+1,close);
  if(!args.length||args[0].type!=='punct'||args[0].value!=='{') fail('REQUEST_ARGUMENT_MUST_BE_OBJECT_LITERAL');
  const objectEnd=matching(args,0);
  if(objectEnd!==args.length-1) fail('REQUEST_TAKES_ONE_ARGUMENT');
  const options=parseObjectLiteral(args.slice(1,objectEnd));
  for(const key of options.keys()) if(!OPTION_KEYS.has(key)) fail('OPTION_NOT_ALLOWED');
  if(!options.has('method')) fail('METHOD_REQUIRED');
  if(!options.has('path')) fail('PATH_REQUIRED');
  const method=staticString(options.get('method'));
  if(method===null) fail('METHOD_MUST_BE_STATIC_LITERAL');
  const pathValue=options.get('path');
  if(method==='GET'){
    if(options.has('body')) fail('BODY_NOT_ALLOWED_ON_GET');
    requests.push({method:'GET',kind:'read'});
  }else if(method==='POST'){
    const path=staticString(pathValue);
    if(!GRAPHQL_PATHS.has(path)) {requests.push({method:'POST',kind:'write'});return close;}
    if(options.has('query')) fail('QUERY_NOT_ALLOWED_ON_GRAPHQL');
    const body=options.get('body');
    if(!body||body[0].type!=='punct'||body[0].value!=='{'||matching(body,0)!==body.length-1) fail('GRAPHQL_BODY_MUST_BE_OBJECT_LITERAL');
    const fields=parseObjectLiteral(body.slice(1,-1));
    for(const key of fields.keys()) if(!['query','variables'].includes(key)) fail('GRAPHQL_FIELD_NOT_ALLOWED');
    const query=staticString(fields.get('query')||[]);
    if(query===null) fail('GRAPHQL_QUERY_MUST_BE_STATIC');
    const text=query.replace(/#[^\n]*/g,'').trim();
    if(!/^(query\b|\{)/.test(text)||/\b(mutation|subscription)\b/.test(text)) fail('GRAPHQL_MUTATION_NOT_ALLOWED');
    requests.push({method:'POST',kind:'graphql-read'});
  }else if(['PUT','PATCH','DELETE'].includes(method)){
    requests.push({method,kind:'write'});
  }else fail('METHOD_NOT_RECOGNIZED');
  return close;
}

function walk(tokens,requests,depth=0){
  if(depth>MAX_DEPTH) fail('NESTING_TOO_DEEP');
  for(let k=0;k<tokens.length;k++){
    const t=tokens[k],prev=tokens[k-1],next=tokens[k+1];
    if(t.type==='tmpl'){
      // `tag\`...\`` is a call with a computed target: refuse every tagged template.
      if(isMemberBase(prev)&&prev.type!=='str'&&prev.type!=='num') fail('TAGGED_TEMPLATE_NOT_ALLOWED');
      for(const expr of t.exprs) walk(expr,requests,depth+1);
      continue;
    }
    if(t.type==='punct'&&t.value==='?.'&&next&&next.type==='punct'&&['(','['].includes(next.value)) fail('OPTIONAL_CALL_OR_COMPUTED_ACCESS_NOT_ALLOWED');
    if(t.type==='punct'&&t.value==='['&&isMemberBase(prev)){
      const end=matching(tokens,k);
      const inner=tokens.slice(k+1,end);
      if(!(inner.length===1&&inner[0].type==='num')) fail('COMPUTED_MEMBER_ACCESS_NOT_ALLOWED');
      k=end;continue;
    }
    if(t.type!=='ident') continue;
    if(t.value==='cloudflare'){
      if(prev&&prev.type==='punct'&&(prev.value==='.'||prev.value==='?.')) fail('CLOUDFLARE_PROPERTY_NOT_ALLOWED');
      const dot=tokens[k+1],name=tokens[k+2],open=tokens[k+3];
      if(!(dot?.type==='punct'&&dot.value==='.'&&name?.type==='ident'&&name.value==='request'&&open?.type==='punct'&&open.value==='('))
        fail('CLOUDFLARE_MUST_BE_CALLED_AS_REQUEST');
      const close=validateRequest(tokens,k+3,requests);
      // The options were checked structurally; their values still go through the global rules.
      walk(tokens.slice(k+4,close),requests,depth+1);
      k=close;continue;
    }
    if(FORBIDDEN_IDENTIFIERS.has(t.value)) fail('FORBIDDEN_IDENTIFIER:'+t.value);
  }
}

/** Analyse Code Mode JavaScript. Returns {ok, requests} or {ok:false, error}. */
export function analyseCode(code){
  if(typeof code!=='string'||!code.trim()) return {ok:false,error:'EMPTY_OR_INVALID_CODE'};
  if(code.length>MAX_CODE_LENGTH) return {ok:false,error:'CODE_TOO_LARGE'};
  try{
    const {tokens}=tokenize(code);
    const requests=[];
    walk(tokens,requests);
    return {ok:true,requests};
  }catch(error){
    if(error instanceof GuardError) return {ok:false,error:error.code};
    return {ok:false,error:'ANALYSIS_FAILED'};
  }
}

export function writeWindowOpen(env=process.env,now=Date.now()){
  const value=env?.[WRITE_WINDOW_ENV];
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
  const until=Date.parse(value);
  return Number.isFinite(until)&&until>now&&until-now<=MAX_WRITE_WINDOW_MS;
}

const deny=reason=>({decision:'deny',reason:'LTS read-only guard: '+reason});
const writeDecision=(what,env,now)=>writeWindowOpen(env,now)
  ?{decision:'ask',reason:`LTS: ${what} inside an owner-authorized write window. Confirm only if it matches the approved ticket, the pre-deploy checklist and the rollback plan.`}
  :deny(`${what} blocked by policy (docs/security/cloudflare-governance.md). Use GET or the read-only GraphQL Analytics API.`);

/** Decide on one PreToolUse payload. decision: pass | allow-readonly | ask | deny. */
export function decide(payload,{env=process.env,now=Date.now()}={}){
  const toolName=String(payload?.tool_name||'');
  if(!isCloudflareTool(toolName)) return {decision:'pass',reason:'Not a Cloudflare MCP tool.'};
  const {tool}=parseToolName(toolName);
  if(READ_ONLY_TOOLS.has(tool)) return {decision:'pass',reason:'Read-only Cloudflare tool.'};
  if(tool!=='execute'){
    if(/^(get|list)_/.test(tool)) return deny('per-endpoint tools (codemode=false) are not part of the approved configuration.');
    return /^(post|put|patch|delete)_|create|delete|update|edit|query|deploy|put|set_|submit/i.test(tool)
      ?writeDecision(`tool "${tool}"`,env,now)
      :deny(`unrecognized Cloudflare tool "${tool}".`);
  }
  const input=payload?.tool_input;
  if(!input||typeof input!=='object'||Array.isArray(input)) return deny('invalid tool input.');
  for(const key of Object.keys(input)) if(!EXECUTE_INPUT_KEYS.has(key)) return deny(`unexpected input field "${key}".`);
  if(input.account_id!==undefined&&(typeof input.account_id!=='string'||!/^[0-9a-f]{32}$/.test(input.account_id))) return deny('account_id must be a 32-character hexadecimal ID.');
  if(input.truncate!==undefined&&typeof input.truncate!=='boolean') return deny('truncate must be boolean.');
  const result=analyseCode(input.code);
  if(!result.ok) return deny(result.error+'.');
  if(!result.requests.length) return {decision:'allow-readonly',reason:'No Cloudflare API request.'};
  if(result.requests.some(r=>r.kind==='write')) return writeDecision('Cloudflare write request',env,now);
  return {decision:'allow-readonly',reason:'Read-only Cloudflare API call.'};
}

/** Map a decision to the Claude Code PreToolUse hook JSON contract (never "allow"). */
export function hookOutput(result){
  if(result.decision==='pass'||result.decision==='allow-readonly') return null; // normal permission flow continues
  return {hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:result.decision,permissionDecisionReason:result.reason}};
}

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
  let out;
  try{out=hookOutput(decide(JSON.parse(readFileSync(0,'utf8')||'{}')));}
  catch{out=hookOutput(deny('invalid hook payload.'));}
  if(out) process.stdout.write(JSON.stringify(out));
  process.exit(0);
}
