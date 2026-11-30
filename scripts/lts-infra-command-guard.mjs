#!/usr/bin/env node
/**
 * LTS infrastructure command guard (Claude Code PreToolUse hook for Bash).
 *
 * Covers the CLI paths that bypass the MCP guard: wrangler, the Cloudflare CLI
 * `cf`, raw HTTP to api.cloudflare.com / mcp.cloudflare.com, the Supabase CLI,
 * self-authorization through LTS_CLOUDFLARE_WRITE_WINDOW and tampering with
 * the guards or the agent settings.
 *
 * Fail-closed for anything that mentions these tools: only an allowlist of
 * read-only subcommands passes; obfuscation (eval, sh -c, $(), base64, ...)
 * combined with an infrastructure keyword is denied. Write commands are denied
 * unless the owner opened a time-boxed write window, in which case they are
 * downgraded to "ask". Nothing is ever auto-approved.
 *
 * Limits (documented in docs/security/cloudflare-governance.md): a shell
 * command line cannot be fully parsed; the authoritative barrier remains the
 * absence of write credentials (read-only OAuth, no edit token in the env).
 */
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {writeWindowOpen} from './cloudflare-mcp-readonly-guard.mjs';

const MAX_COMMAND_LENGTH=20000;
const INFRA=/\b(wrangler|supabase|cf)\b|api\.cloudflare\.com|mcp\.cloudflare\.com|\bCLOUDFLARE_API_(TOKEN|KEY)\b|\bCF_API_TOKEN\b|\bSUPABASE_(ACCESS_TOKEN|SERVICE_ROLE_KEY|SECRET_KEY)\b/;
const PROTECTED_FILES=/(\.claude\/settings(\.local)?\.json|\.mcp\.json|\.codex\/config\.toml|scripts\/cloudflare-mcp-readonly-guard\.mjs|scripts\/lts-infra-command-guard\.mjs|docs\/security\/cloudflare-baseline\.json)/;
const FILE_WRITE=/(^|[^<>&0-9])>{1,2}(?!&)|\btee\b|\bsed\b[^|;&]*\s-i|\bperl\b[^|;&]*\s-[a-z]*i|\b(mv|cp|rm|truncate|chmod|chown|ln|install|dd|patch)\b|\bgit\s+(checkout|restore|reset|apply|am|stash|rm|mv)\b/;
const OBFUSCATION=/\beval\b|\b(ba|z|da|k)?sh\s+-c\b|\$\(|`|\bbase64\b|\bxxd\b|\bpython[0-9.]*\s+-c\b|\bnode\s+(-e|--eval|-p|--print)\b|\bperl\s+-e\b|\bxargs\b|\bsource\b|(^|\s)\.\s/;

const WRANGLER_READ=[
  /^(--version|-v|version|help|--help|whoami|types|check)\b/,
  /^deployments\s+(list|status|view)\b/,/^versions\s+(list|view)\b/,
  /^kv\s+namespace\s+list\b/,/^kv\s+key\s+(list|get)\b/,
  /^d1\s+(list|info)\b/,/^r2\s+bucket\s+(list|info)\b/,/^secret\s+list\b/,/^tail\b/,
  /^deploy\b(?!.*--dry-run=)(?=.*\s--dry-run(\s|$))/,
];
const SUPABASE_READ=[
  /^(--version|-v|help|--help|status)\b/,/^projects\s+list\b/,/^functions\s+list\b/,
  /^migration\s+list\b/,/^secrets\s+list\b/,/^inspect\b/,/^branches\s+list\b/,
];
const CF_WRITE_VERB=/\b(create|delete|remove|update|edit|put|patch|post|deploy|purge|upload|set|add|rotate|enable|disable|import)\b/i;

/** Splits a command line into simple segments on ; && || | & and newlines (quotes are kept). */
export function segments(command){
  const out=[];let cur='',quote=null;
  for(let i=0;i<command.length;i++){
    const c=command[i];
    if(quote){cur+=c;if(c==='\\'&&quote==='"'){cur+=command[++i]??'';continue;}if(c===quote)quote=null;continue;}
    if(c==='"'||c==="'"){quote=c;cur+=c;continue;}
    if(c===';'||c==='\n'||c==='|'||c==='&'){if(cur.trim())out.push(cur.trim());cur='';continue;}
    cur+=c;
  }
  if(cur.trim())out.push(cur.trim());
  return out;
}

const PREFIX=/^(?:(?:[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S*)\s+)|(?:sudo|env|command|exec|time|nohup|nice|stdbuf|builtin)\s+(?:-\S+\s+)*|timeout\s+(?:-\S+\s+)*\S+\s+|(?:npx|bunx)\s+(?:-\S+\s+)*|(?:pnpm|yarn)\s+(?:dlx\s+|exec\s+)?(?:-\S+\s+)*|npm\s+exec\s+(?:-\S+\s+)*(?:--\s+)?)+/;

/** Returns {tool, args} for the program in command position (prefixes and paths removed). */
export function commandPosition(segment){
  const rest=segment.trim().replace(PREFIX,'');
  const m=/^(\S+)\s*([\s\S]*)$/.exec(rest);
  if(!m) return {tool:'',args:''};
  const tool=m[1].replace(/^['"]|['"]$/g,'').split('/').pop().replace(/@[\w.^~-]+$/,'');
  return {tool,args:m[2].replace(/^(--?[a-z][a-z-]*(=\S+)?\s+)*/,'').trim()};
}

function classifyHttp(segment){
  const method=/(?:-X|--request)\s*=?\s*['"]?([A-Za-z]+)/.exec(segment)?.[1]?.toUpperCase();
  if((method&&method!=='GET'&&method!=='HEAD')||/\s(-d|--data[a-z-]*|-F|--form[a-z-]*|-T|--upload-file|--json)(\s|=|$)/.test(' '+segment+' ')||/^\s*\S*\s+(POST|PUT|PATCH|DELETE)\b/.test(segment))
    return {kind:'write',why:'non-GET request to the Cloudflare API'};
  return {kind:'pass'};
}

function classifySegment(segment){
  if(/\bLTS_CLOUDFLARE_WRITE_WINDOW\b/.test(segment)) return {kind:'deny',why:'agents must not open or modify the owner write window'};
  if(PROTECTED_FILES.test(segment)&&FILE_WRITE.test(segment)) return {kind:'deny',why:'guards, MCP configuration and agent settings can only be changed through a reviewed edit'};
  const {tool,args}=commandPosition(segment);
  // A shell or interpreter that reads its program from a pipe or stdin cannot be verified.
  if(['sh','bash','zsh','dash','ksh','fish'].includes(tool)&&(args===''||/^(-s|-i|-)(\s|$)/.test(args))) return {kind:'deny',why:'a shell reading commands from a pipe is not verifiable'};
  if(!INFRA.test(segment)) return {kind:'pass'};
  const infraTool=['wrangler','supabase','cf'].includes(tool);
  const cfApi=/api\.cloudflare\.com|mcp\.cloudflare\.com/.test(segment);
  if((infraTool||cfApi)&&(OBFUSCATION.test(segment)||/\s-exec(dir)?\s/.test(segment))) return {kind:'deny',why:'indirect or obfuscated execution combined with infrastructure tooling'};
  if(/\b(sh|bash|zsh|dash|ksh)\b|\beval\b|\$\(|`|-exec\b|\bxargs\b/.test(segment)&&/\b(wrangler|supabase)\b|\bcf\s+[a-z]|api\.cloudflare\.com/.test(segment))
    return {kind:'deny',why:'indirect or obfuscated execution combined with infrastructure tooling'};
  if(/\b(CLOUDFLARE_API_(TOKEN|KEY)|CF_API_TOKEN|SUPABASE_(ACCESS_TOKEN|SERVICE_ROLE_KEY|SECRET_KEY))=/.test(segment)) return {kind:'deny',why:'inline credentials are not allowed'};
  if(tool==='wrangler') return args===''||WRANGLER_READ.some(re=>re.test(args))?{kind:'pass'}:{kind:'write',why:'wrangler command outside the read-only allowlist'};
  if(tool==='supabase') return args===''||SUPABASE_READ.some(re=>re.test(args))?{kind:'pass'}:{kind:'write',why:'supabase command outside the read-only allowlist'};
  if(tool==='cf'){
    if(CF_WRITE_VERB.test(args)||/(\s|^)(-d|--data|--body|--file)\b/.test(args)) return {kind:'write',why:'Cloudflare CLI write operation'};
    if(args===''||/\b(list|get|view|show|whoami|help|--help|version|--version|describe|search|docs)\b/.test(args)) return {kind:'pass'};
    return {kind:'deny',why:'Cloudflare CLI command not recognized as read-only'};
  }
  if(cfApi){
    if(['curl','wget','http','https','xh'].includes(tool)) return classifyHttp(segment);
    if(['python','python3','node','deno','bun','perl','ruby','php'].includes(tool)) return {kind:'deny',why:'scripted access to the Cloudflare API is not verifiable'};
  }
  // Infrastructure names used as plain arguments (grep, git log, echo, cat ...) are harmless.
  return {kind:'pass'};
}

export function decideCommand(payload,{env=process.env,now=Date.now()}={}){
  if(payload?.tool_name!=='Bash') return {decision:'pass'};
  const command=payload?.tool_input?.command;
  if(typeof command!=='string') return {decision:'deny',reason:'LTS infra guard: invalid command.'};
  if(command.length>MAX_COMMAND_LENGTH&&INFRA.test(command)) return {decision:'deny',reason:'LTS infra guard: command too long to verify.'};
  let write=null;
  for(const segment of segments(command)){
    const r=classifySegment(segment);
    if(r.kind==='deny') return {decision:'deny',reason:'LTS infra guard: '+r.why+'.'};
    if(r.kind==='write') write=r.why;
  }
  if(!write) return {decision:'pass'};
  return writeWindowOpen(env,now)
    ?{decision:'ask',reason:`LTS: ${write} inside an owner-authorized write window. Confirm only with an approved ticket, checklist and rollback plan.`}
    :{decision:'deny',reason:`LTS infra guard: ${write} is blocked by policy (docs/security/cloudflare-governance.md).`};
}

export function hookOutput(result){
  if(result.decision==='pass') return null;
  return {hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:result.decision,permissionDecisionReason:result.reason}};
}

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
  let out;
  try{out=hookOutput(decideCommand(JSON.parse(readFileSync(0,'utf8')||'{}')));}
  catch{out={hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'LTS infra guard: invalid hook payload.'}};}
  if(out) process.stdout.write(JSON.stringify(out));
  process.exit(0);
}
