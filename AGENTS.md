# Istruzioni per agenti — LTS Registro Viaggi

Queste istruzioni valgono per Claude Code, Codex, ChatGPT e ogni altro agente che lavora su questo repository. Si aggiungono, senza sostituirle, alle istruzioni del repository privato `pasqualemilano0-rgb/LTS` (in particolare la regola di pubblicazione minima).

Le istruzioni non sono un controllo di sicurezza: i controlli effettivi sono il consenso OAuth in sola lettura, gli hook `PreToolUse`, i permessi in `.claude/settings.json`, la configurazione `.codex/config.toml` e i test CI.

## Repository pubblico

- Il repository è **pubblico** e servito da GitHub Pages: non inserire credenziali, token, segreti, e-mail, ID account o di risorse, nomi di risorse di prova, inventari, esportazioni o audit dettagliati. Questi vanno solo in `LTS` (`docs/security/cloudflare-code-mode/`).
- Nessun merge, deploy, rotazione di chiavi, migrazione, eliminazione di risorse o modifica di permessi senza autorizzazione esplicita del titolare.
- Nessun nuovo servizio a pagamento, nessun nuovo ambiente, nessuna riattivazione di CircleCI, nessuna riscrittura della cronologia Git.

## Cloudflare Code Mode — standard operativo (LTS V1.1)

Cloudflare Code Mode (`https://mcp.cloudflare.com/mcp`, server `cloudflare-api`) è lo **strumento standard** per interventi infrastrutturali Cloudflare pertinenti, audit di sicurezza, diagnostica e verifiche pre/post deploy.

Regole obbligatorie:

1. OAuth con soli permessi **Read**; rifiutare richieste di step-up dei permessi senza ticket del titolare.
2. Claude Code: `search`, `docs`, `whoami` liberi; `execute` con conferma e guardia strutturale `scripts/cloudflare-mcp-readonly-guard.mjs` (solo `cloudflare.request` con `method: 'GET'` letterale, o `POST` GraphQL di sola lettura).
3. Codex: `execute` disabilitato in `.codex/config.toml` (Codex non esegue gli hook). Gli audit sull'account si fanno da Claude Code.
4. CLI: la guardia `scripts/lts-infra-command-guard.mjs` consente solo comandi di lettura di wrangler, `cf`, Supabase CLI e richieste GET all'API Cloudflare.
5. Non disattivare, aggirare o modificare guardie, hook, `.mcp.json`, `.codex/` o `.claude/settings.json` senza revisione del titolare; non impostare `LTS_CLOUDFLARE_WRITE_WINDOW`.
6. Le scritture sono eccezioni: ticket approvato, checklist `docs/security/cloudflare-audit-checklist.md`, finestra di scrittura aperta dal titolare (≤ 2 ore), piano `docs/security/cloudflare-rollback.md`.
7. Prima e dopo ogni intervento: `node scripts/cloudflare-governance-check.mjs` (e `cost`/`drift` con la baseline privata); una riga sanificata in `docs/security/cloudflare-audit-register.jsonl`.
8. Rispettare i limiti del piano gratuito: `docs/security/cloudflare-cost-control.md`.
9. Dichiarare sempre lo stato reale delle verifiche: superato, fallito, non disponibile, non eseguito.

Coordinamento: Claude Code (audit con guardia), Codex (ricerca API e revisione, senza `execute`), ChatGPT e altri assistenti (analisi su materiale sanificato, nessun accesso all'account), GitHub (PR e CI esistente), Supabase MCP (advisor, elenchi, `SELECT` sui cataloghi; nessuna migrazione o deploy senza ticket).

Riferimenti: `docs/security/cloudflare-code-mode.md`, `docs/security/cloudflare-governance.md`.

## Compatibilità da preservare

Registro viaggi, Control Center, Booking TFG, Porti, I miei documenti, autenticazione e MFA, sincronizzazione, tariffe, report aziendali, PDF, PWA e Android, modalità offline, Service Worker, Supabase (RLS deny-by-default, Edge Functions), LTS Security Anti-Clone V1.0, LTS Security API Shield V1.0.

## Verifiche locali

```bash
find . -type f -name '*.mjs' ! -path './node_modules/*' -print0 | xargs -0 -n 1 node --check
node --test tests/*.test.mjs
python3 -m unittest discover -s tests -p 'test_*.py'
node scripts/cloudflare-governance-check.mjs
```
