# Governance di sicurezza — Cloudflare Code Mode (LTS V1.1)

Regole permanenti per l'uso di Cloudflare Code Mode in LTS Registro Viaggi. Si applicano a persone, Claude Code, Codex e altri assistenti.

## 1. Principi

1. **Sola lettura per impostazione predefinita.** Barriera primaria: OAuth con soli permessi Read. Barriere secondarie: guardie fail-closed, permessi, test CI.
2. **Nessun segreto o identificativo interno nel repository pubblico.** Inventari, baseline e audit dettagliati: solo repository privato `LTS`.
3. **Nessun costo aggiuntivo** e nessun aggiramento dei limiti gratuiti.
4. **Modifiche solo con autorizzazione esplicita del titolare**, ticket e piano di rollback. Nessun merge o deploy automatico; nessuna escalation automatica di permessi.
5. **Evidenza, non supposizione**: una verifica non eseguita è "non eseguita".

## 2. Controlli automatici (gratuiti, offline)

| # | Controllo | Comando | Dove gira |
| --- | --- | --- | --- |
| 1 | Configurazioni di sicurezza (MCP, Codex, wrangler, CSP, chiavi browser, workflow) | `node scripts/cloudflare-governance-check.mjs` | CI (job `webapp-regression`) |
| 2 | Permessi MCP lato client (allowlist, hook, regole deny/ask) | idem + test | CI |
| 3 | Riservatezza dei file pubblici dello standard | idem | CI |
| 4 | Costi e quote dell'account | `… cost --baseline <privata>` | locale, titolare |
| 5 | Modifiche non autorizzate (drift) | `… drift --baseline <privata> --export <sanificato>` | locale, titolare |
| 6 | Registro audit append-only senza segreti | `… check` | CI |
| 7 | Anti-bypass delle guardie | `tests/qa-cloudflare-code-mode-governance.test.mjs` | CI |
| 8 | Regressioni | `node --test tests/*.test.mjs` + job browser esistenti | CI |

Nessun job, workflow o servizio nuovo: il test entra tramite il glob `tests/*.test.mjs` già eseguito. CircleCI invariato.

## 3. Guardie

### 3.1 MCP (`scripts/cloudflare-mcp-readonly-guard.mjs`)

Hook `PreToolUse` su ogni strumento MCP il cui server contiene "cloudflare" (progetto, plugin, connettore claude.ai):

- strumenti di sola lettura noti (`search`, `docs`, `whoami`, elenchi del connettore) → flusso di permessi normale;
- strumenti per endpoint (`?codemode=false`), di creazione/modifica/eliminazione/query o sconosciuti → **negati**;
- `execute` → validazione strutturale con lexer JavaScript reale. Accettato solo se:
  - `cloudflare` compare esclusivamente come `cloudflare.request({...})` con un solo oggetto letterale (niente alias, destrutturazione, `.call/.apply/.bind`, optional chaining, accesso calcolato);
  - opzioni solo tra `method`, `path`, `query`, `body`, chiavi statiche, niente spread/shorthand/duplicati/`headers`;
  - `method` letterale `'GET'`; `'POST'` solo verso `/graphql` o `/client/v4/graphql` con `query` statica non `mutation`/`subscription`;
  - assenti eval, `Function`, `constructor`, `prototype`, `globalThis`, `this`, `import`, `fetch`, `Reflect`, `Proxy`, `with`, regex letterali, template taggati, identificatori con escape unicode o non ASCII;
  - input solo `code`, `account_id` (32 esadecimali), `truncate`.
  Tutto ciò che non è riconosciuto viene negato.

### 3.2 CLI (`scripts/lts-infra-command-guard.mjs`)

Hook `PreToolUse` su Bash, valutato sul programma in posizione di comando (gestiti `env`, `sudo`, `timeout`, `npx`, percorsi):

- `wrangler`, `supabase`, `cf`: solo sottocomandi di lettura in allowlist (es. `whoami`, `versions list`, `deploy --dry-run`, `functions list`); il resto è negato;
- `curl`/`wget`/`http` verso `api.cloudflare.com`/`mcp.cloudflare.com`: solo GET/HEAD senza corpo; interpreti (python, node, ...) verso l'API negati;
- negati: credenziali inline, esecuzione indiretta (`sh -c`, `eval`, `$( )`, `-exec`, `xargs`) con strumenti infrastrutturali, shell che leggono da pipe, impostazione di `LTS_CLOUDFLARE_WRITE_WINDOW`, scrittura/cancellazione via shell di guardie, `.mcp.json`, `.codex/`, `.claude/settings*.json`.

Limite noto: una riga di shell non è analizzabile in modo completo (es. script di terzi che chiamano l'API). Per questo la barriera autorevole resta l'assenza di credenziali di scrittura.

### 3.3 Finestra di scrittura del titolare

Solo con ticket approvato il titolare avvia il client con `LTS_CLOUDFLARE_WRITE_WINDOW=<ISO8601, massimo 2 ore>`: le scritture passano da "deny" a "ask" (conferma per ogni chiamata), mai ad "allow". Un agente non può aprirla (la guardia CLI lo nega e l'hook legge l'ambiente del processo client). La finestra non concede permessi Cloudflare: servono comunque permessi Edit concessi esplicitamente dal titolare.

### 3.4 Anti-escalation

- `allow` contiene solo `search`, `docs`, `whoami`; il controllo CI fallisce se vi compaiono `execute`, wildcard, wrangler, supabase o curl.
- Modifiche a `.claude/**`, `.mcp.json`, `.codex/**` e alle guardie richiedono conferma; via shell sono negate.
- Gli step-up OAuth (`insufficient_scope`) vanno rifiutati salvo ticket.

## 4. Matrice di protezione e alternative gratuite

| Area | Stato LTS | Servizio Cloudflare | Gratuito? | Alternativa adottata |
| --- | --- | --- | --- | --- |
| DNS | Nessuna zona: dominio `github.io` | DNS/DNSSEC | Sì, con dominio proprio | Non applicabile |
| SSL/TLS | HTTPS GitHub Pages e `workers.dev` | Full (strict), HSTS | Con zona | Monitor uptime verifica HTTPS e redirect |
| WAF / firewall | Non applicabile | Custom/Managed rules | Parziale, con zona | Validazione input e autorizzazione in Edge Functions e Worker |
| DDoS | Automatico su `workers.dev`; GitHub per Pages | Incluso | Sì | — |
| Rate limiting | Applicativo (Postgres, 429/Retry-After) | Rate limiting rules | 1 regola, con zona | API Shield V1.0 (quote persistenti) |
| Bot | Non applicabile | Bot Fight Mode | Con zona | Anti-Clone V1.0, MFA admin, sessioni revocabili |
| API Shield | Non applicabile | Schema validation, mTLS | A pagamento | **Escluso**: allowlist endpoint (CSP + controlli), JWT/sessione/ruolo/MFA, quote |
| Esposizione API | Endpoint in `runtime-config.mjs` | — | — | Controllo host/TLS automatico; RLS deny-by-default |
| Cache/CDN | CDN GitHub; SW senza dati privati | Cache rules | Con zona | Test offline/SW esistenti |
| Security headers / CSP | CSP `<meta>`; anti-framing JS | Transform rules | Con zona | Controllo CSP automatico; `frame-guard.mjs` |
| Chiavi API | Solo chiave pubblicabile nel browser | Secrets Store | — | Gitleaks (API Shield V1.0) + controlli pattern |

## 5. Compatibilità con gli standard LTS

- **Anti-Clone V1.0** (#248) e **API Shield V1.0** (#249): nessun file in comune con il codice di #249; con #248 l'unico file comune è `tests/qa-frame-guard-browser.mjs` (correzione del server di test in righe diverse, merge senza conflitti verificato con `git merge-tree`).
- Gitleaks di #249 resta lo scanner autorevole dei segreti.

## 6. Drift e registro audit

1. Esportare in sola lettura (`cloudflare-rollback.md` §2), sanificare, salvare nel repository privato.
2. `drift --baseline <privata> --export <file>`; ogni rilievo `high`/`critical` è un incidente.
3. Una modifica approvata aggiorna la baseline privata nello stesso intervento.
4. Registro pubblico `docs/security/cloudflare-audit-register.jsonl`: una riga per audit, cronologica, campi `date`, `standard`, `scope`, `tool`, `mode` (`read-only` | `approved-change` + `approval`), `result`, `summary`; nessun dettaglio sfruttabile né identificativo interno (verificato in CI). I dettagli vanno nel repository privato.

## 7. Ruoli

- **Titolare**: unico a concedere OAuth, aprire finestre di scrittura, approvare ticket, merge e deploy.
- **Agenti**: audit, diagnostica, PR, esportazioni read-only. Nessun deploy, rotazione, eliminazione o modifica di permessi.
