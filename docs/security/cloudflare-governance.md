# Governance di sicurezza — Cloudflare Code Mode (LTS V1.1)

Regole permanenti per l'uso di Cloudflare Code Mode in LTS Registro Viaggi. Si applicano a persone, Claude Code e Codex.

## 1. Principi

1. **Sola lettura per impostazione predefinita.** OAuth con soli permessi `Read`; `execute` sempre con conferma; guardia `scripts/cloudflare-mcp-readonly-guard.mjs` fail-closed.
2. **Nessun segreto nel repository** (pubblico). Niente token, API key, secret Worker, e-mail o ID account in file, commit, PR, issue o log. Gitleaks (LTS Security API Shield V1.0) e `findSecretPatterns` lo verificano.
3. **Nessun costo aggiuntivo.** Solo funzioni incluse nel piano gratuito; ogni servizio a pagamento è escluso e sostituito da un'alternativa documentata (`cloudflare-cost-control.md`).
4. **Modifiche solo con autorizzazione esplicita del titolare**, ticket e piano di rollback. Nessun merge o deploy automatico.
5. **Evidenza, non supposizione.** Una verifica non eseguita si dichiara "non eseguita"; un'assenza di errori non è un successo.

## 2. Controlli automatici (gratuiti, offline)

| # | Controllo | Dove | Esito bloccante |
| --- | --- | --- | --- |
| 1 | Configurazioni di sicurezza (CSP, chiavi browser, workflow, wrangler) | `cloudflare-governance-check.mjs check` | `critical`/`high` |
| 2 | Permessi MCP effettivi lato client (`.mcp.json`, `.claude/settings.json`, hook) | idem + test | sì |
| 3 | Costi e quote del piano gratuito | `… cost` | `high` |
| 4 | Modifiche non autorizzate (drift) rispetto a `cloudflare-baseline.json` | `… drift --export file` | `critical`/`high` |
| 5 | Registro audit append-only senza segreti | `… check` | sì |
| 8 | Integrazione CI esistente | `tests/qa-cloudflare-code-mode-governance.test.mjs` nel job `webapp-regression` (glob `tests/*.test.mjs`), senza nuovi job né nuovi workflow | sì |
| 9 | Regressioni | intera suite `node --test tests/*.test.mjs` + browser CI esistenti | sì |

I controlli 6 (checklist), 7 (esportazione/ripristino) e 10 (rollback) sono procedure: `cloudflare-audit-checklist.md`, `cloudflare-rollback.md`.

Comandi:

```bash
node scripts/cloudflare-governance-check.mjs            # tutti i controlli del repository
node scripts/cloudflare-governance-check.mjs cost       # stima quote piano gratuito
node scripts/cloudflare-governance-check.mjs drift --export /percorso/privato/export.sanitized.json
node --test tests/qa-cloudflare-code-mode-governance.test.mjs
```

## 3. Guardia read-only di `execute`

Consentito: `GET`; `POST` solo verso `/graphql` (GraphQL Analytics, senza `mutation`).
Negato: `PUT`, `PATCH`, `DELETE`, `POST` verso altri endpoint, metodi non letterali, `body` su chiamate non GraphQL, `.post()/.put()/.patch()/.delete()`, codice vuoto o payload non valido.

**Finestra di scrittura autorizzata** (solo con ticket approvato): il titolare avvia il client con `LTS_CLOUDFLARE_WRITE_WINDOW=<ISO8601 entro 2 ore>`; la guardia passa da "deny" a "ask" e ogni singola chiamata va confermata. Alla scadenza torna automaticamente al blocco. La guardia è una difesa in profondità: il limite autorevole resta l'assenza di permessi `Edit` nel consenso OAuth.

## 4. Matrice di protezione e alternative gratuite

| Area | Stato LTS | Servizio Cloudflare | Disponibilità gratuita | Alternativa adottata |
| --- | --- | --- | --- | --- |
| DNS | Nessuna zona Cloudflare; dominio `github.io` | DNS/DNSSEC | Gratuito, ma richiede dominio proprio | Non applicabile; se si adotta un dominio: DNSSEC + proxy |
| SSL/TLS | HTTPS GitHub Pages e `workers.dev` (gestiti, HSTS preload per `github.io`) | Full (strict), HSTS | Gratuito con zona | Monitor uptime verifica HTTPS e origine dei redirect |
| WAF / firewall | Non applicabile senza zona | Custom rules / Managed rules | Free: poche regole custom; managed ruleset a pagamento | Validazione input e autorizzazione nelle Edge Functions e nel Worker |
| DDoS | Protezione L3/L4/L7 automatica su `workers.dev`; GitHub per Pages | DDoS automatico | Incluso | — |
| Rate limiting | Applicativo: tabella `lts_auth_rate_limits`, quote API (API Shield V1.0) | Rate limiting rules | Free: 1 regola, solo con zona | Limiti persistenti in Postgres con 429/Retry-After, fail-closed |
| Bot | Nessuna zona | Bot Fight Mode (free), Super Bot Fight Mode (a pagamento) | Solo con zona | Anti-Clone V1.0 (origin guard), MFA admin, sessioni revocabili |
| API Shield | Non disponibile | Schema validation, mTLS, discovery | Enterprise/a pagamento | **Escluso.** Alternativa: allowlist endpoint (CSP + baseline), validazione schema nel codice, JWT/sessione/ruolo/MFA, quote |
| Esposizione API | Endpoint pubblici dichiarati in `runtime-config.mjs` | — | — | Controllo host/TLS automatico; RLS deny-by-default |
| Cache/CDN | CDN GitHub; il service worker non mette in cache dati privati/booking | Cache rules | Gratuito con zona | Test offline/SW esistenti |
| Security headers / CSP | CSP `<meta>` su tutte le pagine con script; anti-framing JS | Transform rules / `_headers` | Con zona/Pages | Controllo CSP automatico; `frame-ancestors` ignorato nei `<meta>` → `frame-guard.mjs` |
| Autenticazione | Supabase + Edge Functions; MFA admin | Access (Zero Trust, free fino a 50 utenti) | Gratuito ma richiede zona/app | Non adottato ora; valutabile per pagine QA/stage |
| Chiavi API | Solo chiave pubblicabile nel browser; segreti nei Worker/Supabase | Secrets Store | — | Gitleaks + pattern; nessuna rotazione senza autorizzazione |

## 5. Compatibilità con gli standard LTS esistenti

- **LTS Security Anti-Clone V1.0** (PR #248): nessun file in comune; i controlli CSP/endpoint verificano la stessa allowlist su cui si appoggia l'origin guard.
- **LTS Security API Shield V1.0** (PR #249): nessun file in comune; Gitleaks resta lo scanner autorevole dei segreti, questo standard aggiunge controlli di configurazione. Il nuovo test entra nella CI tramite il glob esistente: nessuna modifica a `ci-continuity-candidate.yml` (evita conflitti con #249).
- CircleCI resta invariato (non riattivato né modificato).

## 6. Rilevamento delle modifiche non autorizzate

1. Esportare in sola lettura (procedura in `cloudflare-rollback.md` §2), sanificare, salvare **solo nel repository privato**.
2. `node scripts/cloudflare-governance-check.mjs drift --export <file>`.
3. Ogni rilievo `high`/`critical` → incidente: congelare le modifiche, confrontare con i ticket, annotare nel registro audit, rollback se non autorizzato.
4. Una modifica approvata aggiorna `cloudflare-baseline.json` nella stessa PR del ticket (mai separatamente).

I nomi di risorse non pubbliche compaiono nella baseline solo come impronta SHA-256 (16 caratteri) e il controllo non li ristampa mai in chiaro.

## 7. Registro centralizzato degli audit

`docs/security/cloudflare-audit-register.jsonl`: una riga JSON per audit, in ordine cronologico, **solo aggiunte**. Campi obbligatori: `date`, `standard`, `scope`, `tool`, `mode` (`read-only` | `approved-change`), `result`, `summary`; `approval` obbligatorio per `approved-change`. Vietati segreti, e-mail, token, dettagli sfruttabili: le evidenze complete vanno nel repository privato.

## 8. Ruoli

- **Titolare**: unico autorizzato a concedere OAuth, aprire finestre di scrittura, approvare ticket, merge e deploy.
- **Agente (Claude Code/Codex)**: audit, diagnostica, preparazione PR, esportazioni in sola lettura. Non esegue deploy, rotazioni, eliminazioni o modifiche di permessi.
