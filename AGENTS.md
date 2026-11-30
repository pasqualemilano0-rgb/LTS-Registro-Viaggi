# Istruzioni per agenti — LTS Registro Viaggi

Queste istruzioni valgono per Claude Code, Codex e ogni altro agente che lavora su questo repository. Si aggiungono, senza sostituirle, alle istruzioni del repository privato `pasqualemilano0-rgb/LTS` (in particolare la regola di pubblicazione minima).

## Repository pubblico

- Il repository è **pubblico** e servito da GitHub Pages: non inserire credenziali, token, segreti, e-mail, ID account Cloudflare, dati personali, esportazioni o inventari completi. Questi vanno solo nel repository privato `LTS`.
- Nessun merge, deploy, rotazione di chiavi, migrazione o modifica di permessi senza autorizzazione esplicita del titolare.
- Nessun nuovo servizio a pagamento, nessun nuovo ambiente, nessuna riattivazione di CircleCI.

## Cloudflare Code Mode — standard operativo (LTS V1.1)

Cloudflare Code Mode (`https://mcp.cloudflare.com/mcp`, server `cloudflare-api` in `.mcp.json`) è lo **strumento standard** per:
interventi infrastrutturali Cloudflare pertinenti, audit di sicurezza, diagnostica e verifiche pre/post deploy.

Regole obbligatorie:

1. OAuth con soli permessi **in lettura**; `search` e `docs` liberi, `execute` sempre con conferma.
2. In `execute` usare solo `GET` (o `POST /graphql` senza `mutation`). L'hook `scripts/cloudflare-mcp-readonly-guard.mjs` blocca il resto; non disattivarlo né aggirarlo.
3. Le scritture sono eccezioni: ticket approvato dal titolare, checklist `docs/security/cloudflare-audit-checklist.md`, finestra `LTS_CLOUDFLARE_WRITE_WINDOW` ≤ 2 ore, piano `docs/security/cloudflare-rollback.md`.
4. Prima e dopo ogni intervento: `node scripts/cloudflare-governance-check.mjs` (e `cost`, `drift --export`); aggiungere una riga a `docs/security/cloudflare-audit-register.jsonl`.
5. Rispettare i limiti del piano gratuito: `docs/security/cloudflare-cost-control.md`.
6. Dichiarare sempre lo stato reale delle verifiche: superato, fallito, non disponibile, non eseguito.

Riferimenti: `docs/security/cloudflare-code-mode.md`, `docs/security/cloudflare-governance.md`.

## Compatibilità da preservare

PWA e Android, modalità offline, Booking TFG, Porti, registro viaggi, autenticazione e MFA, sincronizzazione, I miei documenti, tariffe, PDF, Supabase (RLS deny-by-default, Edge Functions), LTS Security Anti-Clone V1.0, LTS Security API Shield V1.0.

## Verifiche locali

```bash
find . -type f -name '*.mjs' ! -path './node_modules/*' -print0 | xargs -0 -n 1 node --check
node --test tests/*.test.mjs
python3 -m unittest discover -s tests -p 'test_*.py'
node scripts/cloudflare-governance-check.mjs
```
