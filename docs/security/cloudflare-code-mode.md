# LTS Cloudflare Code Mode Standard V1.1

Standard operativo permanente di LTS Registro Viaggi per interventi infrastrutturali Cloudflare, audit di sicurezza, diagnostica e verifiche pre/post deploy.

> Repository pubblico: questo documento è sanificato. Inventario, baseline, esportazioni e audit dettagliati sono solo nel repository privato `pasqualemilano0-rgb/LTS` (`docs/security/cloudflare-code-mode/`).

## 1. Che cos'è

Cloudflare Code Mode è il server MCP ufficiale `https://mcp.cloudflare.com/mcp` (sorgente `github.com/cloudflare/mcp`). In modalità predefinita espone:

| Strumento | Funzione | Politica LTS |
| --- | --- | --- |
| `search` | Interroga la specifica OpenAPI nel sandbox (nessuna chiamata all'account) | Consentito senza conferma |
| `docs` | Cerca nella documentazione Cloudflare | Consentito senza conferma |
| `whoami` | Identità e account della sessione | Consentito senza conferma |
| `execute` | Esegue JavaScript con `cloudflare.request({method, path, query, body})` autenticato | Sempre con conferma + guardia strutturale read-only (Claude Code); **disabilitato in Codex** |

Il server non offre una modalità read-only lato server e annota `execute` come distruttivo: la barriera primaria è il **consenso OAuth con soli permessi Read**. La variante `?codemode=false` (migliaia di strumenti per endpoint, anche di scrittura) non è ammessa: l'URL deve essere esattamente quello ufficiale, senza parametri.

## 2. Architettura LTS e applicabilità

| Componente | Piattaforma | Conseguenza |
| --- | --- | --- |
| Web app, amministrazione, Porti, documenti | GitHub Pages (`*.github.io`) | Nessuna zona Cloudflare davanti all'app: WAF, DNS, SSL/TLS di zona, rate limiting rules, Bot Fight Mode e API Shield **non coprono l'app** e non vanno dichiarati attivi |
| Servizi Booking/Porti, pubblicazione snapshot, monitor | Cloudflare Workers su `workers.dev` + KV | DDoS automatico incluso; controlli su cron, quote, esposizione `workers.dev` |
| Autenticazione, dati, documenti | Supabase (Edge Functions, Postgres con RLS) | Nessuna chiave privilegiata nel browser |

Alternative gratuite per i controlli non applicabili: `cloudflare-governance.md` §4.

## 3. File dello standard

| File | Ruolo |
| --- | --- |
| `.mcp.json` | Solo `cloudflare-api` → URL ufficiale, trasporto HTTP, nessun header/token |
| `.claude/settings.json` | Permessi (search/docs/whoami liberi; execute, deploy, secret, modifica guardie con conferma; scritture del connettore negate) e hook `PreToolUse` |
| `.codex/config.toml` | Codex: solo `search`, `docs`, `whoami`; `execute` disabilitato |
| `scripts/cloudflare-mcp-readonly-guard.mjs` | Guardia strutturale MCP (lexer JavaScript, allowlist strumenti, fail-closed) |
| `scripts/lts-infra-command-guard.mjs` | Guardia dei percorsi CLI (wrangler, `cf`, curl verso l'API, Supabase CLI, manomissione) |
| `scripts/cloudflare-governance-check.mjs` | Controlli di configurazione, riservatezza, costi, drift, registro audit |
| `scripts/cloudflare-export-sanitize.mjs` | Sanificazione deterministica delle esportazioni |
| `docs/security/cloudflare-baseline.json` | Policy pubblica (server ammessi, limiti gratuiti, allowlist CSP) |
| `docs/security/cloudflare-audit-register.jsonl` | Registro audit append-only, sanificato |
| `tests/qa-cloudflare-code-mode-governance.test.mjs` | Contratto in CI (job esistente `webapp-regression`) |

## 4. Attivazione — Claude Code

1. Avviare `claude` dalla radice del repository e approvare il server di progetto `cloudflare-api` (`claude mcp list` per verificarlo).
2. Al primo uso si apre il consenso OAuth Cloudflare: selezionare **solo gruppi Read** (§6).
3. Eseguire `whoami` e le letture di verifica (§6); registrare l'esito nel registro audit.
4. Skill ufficiali: vedi §7.
5. Sessioni cloud: il consenso OAuth interattivo non è disponibile nel container; usare il connettore Cloudflare di claude.ai autorizzato in sola lettura oppure il computer del titolare.

Gli hook si applicano anche in modalità di permessi permissiva: una decisione `deny` della guardia prevale sulle regole `allow`.

## 5. Attivazione — Codex

`.codex/config.toml` viene caricato solo per progetti marcati *trusted* in Codex. Verificato con Codex CLI 0.172.0 (`codex mcp get cloudflare-api` → `enabled_tools: search, docs, whoami`, `disabled_tools: execute`).

```bash
codex mcp list
codex mcp login cloudflare-api   # consenso OAuth nel browser, solo permessi Read
```

Codex non esegue gli hook di Claude Code: per questo `execute` resta disabilitato in Codex. Gli audit sull'account si eseguono da Claude Code; abilitare `execute` in Codex richiede ticket del titolare.

## 6. Permessi minimi e verifica

Gruppi da concedere, tutti **Read**: Account Settings, Workers Scripts, Workers KV Storage, Workers Routes, Workers Observability, Account Analytics, Zone, DNS, Zone Settings, SSL and Certificates, Firewall Services. Nessun permesso `Edit`, nessun API token globale, nessun token in variabili d'ambiente o file.

**Esito del collaudo del 30/11/2026 (connettore Code Mode di claude.ai).** Le letture sono concesse; Billing Read no (403). Una sonda `GET` su un endpoint che accetta solo *Workers Scripts Write* o *Queues Write* ha risposto 404 invece di 403: il consenso include **almeno uno scope di scrittura** e quindi non rispetta questo standard. Va revocato e riautorizzato con soli gruppi Read. Gli altri scope di scrittura non sono verificabili senza scritture.

**Connettori già autorizzati.** Il connettore Cloudflare "Developer Platform" di claude.ai (deprecato) espone anche strumenti di scrittura: il consenso concesso non risulta limitato alla lettura. In Claude Code quegli strumenti sono negati (`permissions.deny` e guardia); altrove no. Revocarlo o ri-autorizzarlo con soli permessi Read.

Verifica (solo letture, mai "provare" una scrittura): `whoami`, poi una `GET` per ciascun gruppo concesso (es. elenco Worker, namespace KV, zone) annotando `200`/`403`. Uno *step-up* di permessi richiesto dal server (`insufficient_scope`) va **rifiutato** salvo ticket approvato. Revoca: dashboard Cloudflare → profilo → applicazioni autorizzate.

## 7. Skill ufficiali Cloudflare

Il plugin `cloudflare@cloudflare` (marketplace `cloudflare/skills`) contiene le skill (wrangler, workers-best-practices, durable-objects, cf-cli, ...) **e registra un secondo server MCP `cloudflare` sullo stesso URL**: è un duplicato di `cloudflare-api`. Opzioni:

- consigliata: installare solo le skill a livello utente, senza server aggiuntivo: `npx skills add https://github.com/cloudflare/skills` (destinazione `~/.claude/skills/` o `~/.codex/skills/`);
- in alternativa il plugin (`/plugin marketplace add cloudflare/skills`, `/plugin install cloudflare@cloudflare`): i suoi strumenti `mcp__plugin_cloudflare_cloudflare__*` sono comunque coperti dalla guardia, ma va concesso un solo consenso OAuth Read.

Le skill sono conoscenza, non permessi: non sostituiscono i controlli.

## 8. Coordinamento tra strumenti

| Strumento | Ruolo |
| --- | --- |
| Claude Code + Code Mode | Audit, diagnostica, esportazioni read-only con guardia strutturale |
| Codex | Ricerca API/documentazione, revisione codice; nessun `execute` |
| ChatGPT / altri assistenti | Analisi e revisione su materiale sanificato; nessun accesso diretto all'account |
| GitHub | PR, CI esistente, revisione; nessun merge senza titolare |
| Supabase MCP | Advisor, elenco funzioni, `SELECT` sui cataloghi; nessuna migrazione o deploy senza ticket |

`AGENTS.md` e `CLAUDE.md` descrivono le regole ma **non sono controlli**: i controlli effettivi sono OAuth Read, hook, permessi, test CI.
