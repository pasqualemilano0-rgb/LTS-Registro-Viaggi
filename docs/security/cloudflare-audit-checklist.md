# Checklist audit e pre/post deploy — Cloudflare Code Mode (LTS V1.1)

Checklist **obbligatoria** prima e dopo ogni intervento infrastrutturale Cloudflare o Supabase, e per l'audit periodico (almeno mensile e dopo ogni incidente). Ogni voce si chiude con: ✅ superato · ❌ fallito · ⛔ non disponibile · ⏸ non eseguito. Non usare ✅ per voci non verificate.

## A. Pre-deploy (prima di qualunque modifica)

- [ ] Ticket/PR con autorizzazione esplicita del titolare, ambito e piano di rollback.
- [ ] `node scripts/cloudflare-governance-check.mjs` → nessun rilievo `critical`/`high`.
- [ ] `node scripts/cloudflare-governance-check.mjs cost --baseline <privata>` → cron ≤ 5 per account, KV writes stimate < 80% di 1.000/giorno, nessun binding a pagamento.
- [ ] `node --test tests/*.test.mjs` verde; CI della PR verde (`webapp-regression`, `booking-auth-transport`, `snapshot-publisher-contract`, `cloudflare-publisher-contract`, `browser-report-parity`).
- [ ] Gitleaks (API Shield V1.0) senza rilievi.
- [ ] Esportazione sanificata della configurazione attuale salvata nel repository privato (rollback point) con SHA-256 annotato.
- [ ] Permessi OAuth effettivi ancora solo Read (`whoami` + letture di prova); nessuno step-up accettato.
- [ ] Versione Worker attualmente in servizio annotata (ID versione) per `wrangler rollback`/rollback da dashboard.
- [ ] Finestra di scrittura (`LTS_CLOUDFLARE_WRITE_WINDOW`) aperta solo per la durata necessaria, massimo 2 ore.
- [ ] Nessun impatto atteso su: PWA/Android, offline, Booking TFG, Porti, registro, autenticazione, sincronizzazione, I miei documenti, tariffe, PDF.

## B. Post-deploy (entro 30 minuti)

- [ ] Esportazione sanificata nuova + `drift --baseline <privata> --export <file>` → solo le differenze approvate.
- [ ] Monitor uptime: evento `LTS_MONITOR_OK` successivo al deploy (Workers Observability), nessun `LTS_MONITOR_FAIL`.
- [ ] Porti: prossimo ciclo publisher `8,38` con commit o esito `unchanged` verificato; `status:*` `state=ok`.
- [ ] Booking backend: cron `*/15 * * * *` invariato salvo ticket.
- [ ] Login autista e amministratore (MFA) provati manualmente dal titolare se il deploy tocca autenticazione.
- [ ] Baseline privata aggiornata nello stesso intervento se la modifica è permanente.
- [ ] Riga aggiunta a `cloudflare-audit-register.jsonl` (`mode: approved-change`, `approval`).
- [ ] Finestra di scrittura chiusa (variabile rimossa).

## C. Audit periodico in sola lettura (Code Mode)

### DNS e SSL/TLS
- [ ] Elenco zone (`GET /zones`): atteso 0. Se > 0: DNSSEC attivo, record proxied, nessun record orfano verso servizi dismessi (subdomain takeover).
- [ ] Per ogni zona: SSL `strict`, `always_use_https` on, `min_tls_version` ≥ 1.2, HSTS.
### WAF, firewall, DDoS, rate limiting, bot
- [ ] Zone presenti: regole custom/rate limiting/Bot Fight Mode documentate; nessuna regola "allow all"/skip non motivata.
- [ ] `workers.dev`: risorse di prova ancora raggiungibili? Proporre al titolare prima la disattivazione `workers.dev` (reversibile), poi l'eventuale eliminazione con ticket.
### Worker, KV, quote
- [ ] Inventario Worker/KV/D1/R2 vs baseline (drift).
- [ ] Cron di tutti i Worker (anche non pubblici) e totale ≤ 5.
- [ ] Variabili in chiaro: nessun valore sensibile; i segreti sono di tipo `secret_text` (solo nomi esportati).
- [ ] Analytics GraphQL: richieste/giorno, errori, KV operazioni/giorno vs limiti gratuiti.
### API, Supabase, Edge Functions
- [ ] `get_advisors` security (produzione e QA): nessun nuovo `WARN`/`ERROR`.
- [ ] `verify_jwt` delle Edge Functions uguale alla baseline; le funzioni con `verify_jwt=false` verificano JWT/sessione/ruolo nel codice.
- [ ] RLS attiva su tutte le tabelle `public` (deny-by-default).
- [ ] CORS limitato all'origine `https://pasqualemilano0-rgb.github.io` (monitor uptime).
### Client
- [ ] CSP presente e senza `unsafe-eval`/script inline; `connect-src` nella allowlist.
- [ ] Solo chiave Supabase pubblicabile nel browser.
- [ ] Anti-Clone V1.0 e API Shield V1.0: test presenti e verdi.
### Strumenti agente
- [ ] `.mcp.json`, `.codex/config.toml`, `.claude/settings.json` conformi (`node scripts/cloudflare-governance-check.mjs`).
- [ ] Test anti-bypass delle guardie verdi (`node --test tests/qa-cloudflare-code-mode-governance.test.mjs`).
- [ ] Nessun secondo server Cloudflare MCP attivo oltre a quello approvato (plugin incluso: un solo consenso OAuth Read).

## D. Collaudo funzionale LTS (regressione)

PWA e Android · modalità offline · Booking TFG · Porti · registro viaggi · autenticazione · sincronizzazione · I miei documenti · tariffe · generazione PDF · database Supabase · Edge Functions · Anti-Clone · protezione API. Fonte: suite `tests/` e CI esistente; i collaudi fisici Android e i login reali sono a carico del titolare e vanno dichiarati come tali.
