# LTS Cloudflare Code Mode Standard V1.1

Standard operativo permanente di LTS Registro Viaggi per interventi infrastrutturali Cloudflare, audit di sicurezza, diagnostica e verifiche pre/post deploy.

> Repository pubblico: questo documento non contiene credenziali, ID account, e-mail o inventari completi. Esportazioni ed elenchi completi vanno solo nel repository privato `pasqualemilano0-rgb/LTS`.

## 1. Che cos'è

Cloudflare Code Mode è il server MCP ufficiale `https://mcp.cloudflare.com/mcp` (sorgente: `github.com/cloudflare/mcp`). Copre l'intera API Cloudflare con tre strumenti:

| Strumento | Funzione | Politica LTS |
| --- | --- | --- |
| `search` | Cerca endpoint nella specifica OpenAPI (nessuna chiamata all'account) | Consentito senza conferma |
| `docs` | Cerca nella documentazione Cloudflare | Consentito senza conferma |
| `execute` | Esegue JavaScript in un sandbox Cloudflare con una funzione di richiesta autenticata | **Sempre con conferma** + guardia read-only |

Il connettore precedente "Workers Bindings" è deprecato da Cloudflare: usarlo solo per letture di inventario finché Code Mode non è autorizzato.

## 2. Architettura LTS rilevante

| Componente | Piattaforma | Note di sicurezza |
| --- | --- | --- |
| Web app, area amministratore, Porti, documenti | GitHub Pages (`*.github.io`) | Nessuna zona Cloudflare davanti: HTTPS e protezione DDoS di GitHub; CSP via `<meta>`; anti-framing via `frame-guard.mjs` |
| Backend Booking/Porti | Worker `container-booking-backend` su `workers.dev` | Cron ogni 15 minuti, KV `CONTAINER_BOOKING_SCHEDULES` |
| Pubblicazione snapshot Porti | Worker `lts-porti-public-snapshot-publisher` | Cron `8,38 * * * *`; la copia in repository resta `PUBLISH_ENABLED="no"`, `crons=[]` |
| Monitor disponibilità | Worker `lts-registro-uptime-independent` | Cron ogni 15 minuti, sola lettura |
| Autenticazione, dati, documenti | Supabase (Edge Functions, Postgres con RLS) | Nessuna chiave privilegiata nel browser |

Conseguenza: WAF, regole DNS, SSL/TLS di zona, rate limiting rules, Bot Fight Mode e API Shield **non si applicano** finché non esiste un dominio personalizzato instradato da Cloudflare. Le alternative gratuite adottate sono descritte in `cloudflare-governance.md` §4.

## 3. Configurazione inclusa nel repository

| File | Contenuto |
| --- | --- |
| `.mcp.json` | Solo `cloudflare-api` → `https://mcp.cloudflare.com/mcp`, trasporto HTTP, **nessun header, token o variabile** |
| `.claude/settings.json` | `search`/`docs` consentiti; `execute`, `wrangler deploy/secret/kv/delete/rollback`, `supabase functions deploy`, `db push`, `secrets` richiedono conferma; hook `PreToolUse` read-only |
| `scripts/cloudflare-mcp-readonly-guard.mjs` | Blocca in modo fail-closed ogni chiamata `execute` non in sola lettura |
| `scripts/cloudflare-governance-check.mjs` | Controlli offline: MCP, permessi, wrangler, CSP, chiavi, CI, costi, drift, registro audit |
| `scripts/cloudflare-export-sanitize.mjs` | Sanificazione deterministica delle esportazioni |
| `docs/security/cloudflare-baseline.json` | Configurazione approvata (sanificata) per il rilevamento delle modifiche |
| `docs/security/cloudflare-audit-register.jsonl` | Registro centralizzato degli audit, append-only, senza segreti |
| `tests/qa-cloudflare-code-mode-governance.test.mjs` | Contratto eseguito dalla CI esistente (`node --test tests/*.test.mjs`) |

## 4. Attivazione — Claude Code

1. Avviare Claude Code dalla radice del repository e approvare il server di progetto `cloudflare-api` quando richiesto (oppure `claude mcp list` per verificarlo).
2. Al primo utilizzo di uno strumento Cloudflare si apre il consenso OAuth nel browser: **selezionare soltanto gruppi di permessi in lettura** (vedi §6). Non concedere permessi `Edit`.
3. Skill ufficiali (facoltative, gratuite): `/plugin marketplace add cloudflare/skills` e poi `/plugin install cloudflare@cloudflare`. Il plugin registra anche i propri server MCP: mantenere attivo solo il server Code Mode e i server di documentazione; l'hook del repository riconosce anche il nome `mcp__plugin_…cloudflare…__execute`.
4. Nelle sessioni cloud Claude Code l'OAuth interattivo non è disponibile: usare il connettore Cloudflare di claude.ai (Impostazioni → Connettori) con consenso in sola lettura, oppure lavorare dal computer del titolare.

## 5. Attivazione — Codex

```bash
codex mcp add cloudflare-api --url https://mcp.cloudflare.com/mcp
codex mcp login cloudflare-api     # consenso OAuth nel browser, solo permessi in lettura
codex mcp list
```

Skill ufficiali: in Codex `/plugins` → **Cloudflare**, oppure `npx skills add https://github.com/cloudflare/skills`. Codex non esegue gli hook di Claude Code: in Codex ogni chiamata `execute` va approvata manualmente e le istruzioni di `AGENTS.md` (sola lettura salvo ticket approvato) sono vincolanti.

## 6. Permessi minimi (OAuth, fase iniziale in sola lettura)

Gruppi da concedere, tutti **Read**: Account Settings, Workers Scripts, Workers KV Storage, Workers Routes, Workers Observability, Account Analytics, Zone, DNS, Zone Settings, SSL and Certificates, Firewall Services, Page Rules / Rules, Logs (lettura). Nessun permesso `Edit`, nessun accesso a Billing in scrittura, nessun API token globale.

Verifica dei permessi effettivi (obbligatoria dopo ogni consenso), solo con `GET`:

```js
// execute — sola lettura
async () => {
  const me = await cloudflare.request({ method: 'GET', path: '/user' });
  const accounts = await cloudflare.request({ method: 'GET', path: '/accounts' });
  return { user: Boolean(me?.result?.id), accounts: (accounts?.result || []).length };
}
```

Poi provare una lettura per ciascun gruppo concesso e annotare nel registro audit quali risposte sono `200` e quali `403`. Una scrittura non va mai "provata" per verificare il blocco: il blocco è garantito dall'assenza dei permessi `Edit` e, lato client, dalla guardia read-only. Revoca: Cloudflare Dashboard → profilo → applicazioni/accessi autorizzati.

## 7. Casi d'uso standard

- Audit di sicurezza periodico (checklist `cloudflare-audit-checklist.md`).
- Diagnostica Worker: stato versioni, cron, osservabilità (`LTS_MONITOR_OK/FAIL`, `PUBLIC_PORTI_PUBLISH`).
- Verifiche pre/post deploy e controllo delle modifiche non autorizzate (`cloudflare-governance.md`).
- Esportazione sicura della configurazione (`cloudflare-rollback.md`).
- Controllo preventivo di costi e quote (`cloudflare-cost-control.md`).

Ogni modifica (deploy, secret, cron, KV, DNS, regole) resta un'**operazione eccezionale**: richiede ticket approvato dal titolare, finestra di scrittura temporanea e piano di rollback.
