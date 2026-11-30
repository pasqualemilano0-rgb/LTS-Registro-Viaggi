# Esportazione, ripristino e rollback — Cloudflare Code Mode (LTS V1.1)

Procedure per salvare la configurazione Cloudflare senza segreti e tornare a uno stato noto. Nessuna procedura di questo documento è stata eseguita in produzione nell'ambito della PR V1.1.

## 1. Regole

- Le esportazioni vanno **solo** nel repository privato `pasqualemilano0-rgb/LTS` (`docs/security/cloudflare-code-mode/exports/AAAA-MM-GG/`), mai nel repository pubblico, in chat o in log.
- Si esporta configurazione, non dati: niente contenuto KV, niente valori dei secret (Cloudflare non li restituisce; il sanificatore li rimuove comunque).
- Ogni ripristino è una modifica: ticket, checklist pre/post deploy, finestra di scrittura.

## 2. Esportazione sicura (sola lettura)

Codice per `execute` (approvazione manuale; accettato dalla guardia strutturale perché usa solo `GET` letterali):

```js
async () => {
  const workers = [];
  const scripts = (await cloudflare.request({ method: 'GET', path: `/accounts/${accountId}/workers/scripts` })).result || [];
  for (const s of scripts) {
    const schedules = await cloudflare.request({ method: 'GET', path: `/accounts/${accountId}/workers/scripts/${s.id}/schedules` });
    const settings = await cloudflare.request({ method: 'GET', path: `/accounts/${accountId}/workers/scripts/${s.id}/settings` });
    const subdomain = await cloudflare.request({ method: 'GET', path: `/accounts/${accountId}/workers/scripts/${s.id}/subdomain` });
    workers.push({
      name: s.id,
      crons: (schedules.result?.schedules || []).map((x) => x.cron),
      compatibilityDate: settings.result?.compatibility_date,
      bindings: (settings.result?.bindings || []).map((b) => ({ type: b.type, name: b.name, namespace_id: b.namespace_id })),
      observability: settings.result?.observability,
      workersDev: subdomain.result?.enabled,
    });
  }
  const kv = (await cloudflare.request({ method: 'GET', path: `/accounts/${accountId}/storage/kv/namespaces` })).result || [];
  const zones = (await cloudflare.request({ method: 'GET', path: '/zones' })).result || [];
  return {
    workers,
    kvNamespaces: kv.map((k) => ({ id: k.id, title: k.title })),
    zones: zones.map((z) => ({ name: z.name, status: z.status, plan: z.plan?.name })),
  };
}
```

Salvare il risultato in un file locale **fuori dal repository pubblico**, poi:

```bash
node scripts/cloudflare-export-sanitize.mjs raw-export.json > export.sanitized.json
node scripts/cloudflare-governance-check.mjs drift --baseline <privata>/private-baseline.json --export export.sanitized.json
rm raw-export.json            # il file grezzo non si conserva
```

Supabase (sola lettura via MCP): `list_edge_functions` (slug, `verify_jwt`), `get_advisors` (security), `list_migrations`; aggiungere `edgeFunctions: [{slug, verifyJwt}]` al file esportato per il controllo di drift.

## 3. Rollback per tipo di modifica

| Modifica | Rollback | Note |
| --- | --- | --- |
| Codice Worker | Dashboard → Worker → Deployments → versione precedente; oppure `wrangler rollback <version-id>` (finestra + conferma) | Annotare prima l'ID della versione in servizio (solo nel repository privato) |
| Variabili Worker | Valori dall'esportazione sanificata | Il publisher Porti ha uno stato di blocco sicuro (`PUBLISH_ENABLED=no`) |
| Secret Worker | Non ripristinabile dall'export: reinserimento manuale del titolare | Nessuna rotazione senza autorizzazione |
| Cron | Elenco dall'esportazione / baseline privata | Verificare il totale ≤ 5 per account |
| Binding KV | `namespace_id` dall'esportazione | Mai sovrascrivere dati KV di produzione |
| Dati KV Porti | Backup `backup:v1:*` → ripristino prima in namespace temporaneo isolato, poi confronto | Procedura già collaudata (`docs/porti/FASE3_CLOUDFLARE_PUBLISHER.md`) |
| Esposizione `workers.dev` | Riattivare/disattivare dal dashboard | Reversibile, nessuna perdita di dati |
| DNS/regole di zona (se introdotte) | Valori esportati | Verificare SSL |
| Edge Function Supabase | Ridistribuire la versione precedente dal sorgente autorevole | `verify_jwt` come da baseline privata |
| Migrazione Supabase | `supabase/rollback/*.down.sql` corrispondente | Solo con backup e autorizzazione |
| **PR #250** | Revert dei commit della PR | Nessuna risorsa Cloudflare o Supabase da ripristinare: la PR non tocca la produzione |

Attenzione: la copia del publisher nel repository (`cloudflare/public-snapshot-publisher/wrangler.jsonc`) è volutamente in stato di blocco (`PUBLISH_ENABLED="no"`, nessun cron). Un `wrangler deploy` da questa copia **fermerebbe la pubblicazione**: per questo la guardia CLI lo nega e i valori di produzione si ripristinano dall'esportazione.

## 4. Arresto di emergenza (senza perdita di dati)

1. Publisher Porti: `PUBLISH_ENABLED=no` (blocca nuovi commit, conserva gli snapshot).
2. Revocare l'autorizzazione OAuth di Code Mode in caso di sospetto uso improprio.
3. Non eliminare Worker o namespace durante un incidente: prima esportare e analizzare.
4. Annotare l'evento nel registro audit (sanificato) e i dettagli nel repository privato.

## 5. Verifica del ripristino

Ripetere la checklist post-deploy (`cloudflare-audit-checklist.md` §B) e il controllo di drift sulla nuova esportazione: esito atteso "nessuna differenza" rispetto al punto di ripristino.
