# Esportazione, ripristino e rollback — Cloudflare Code Mode (LTS V1.1)

Procedure documentate per salvare la configurazione Cloudflare senza segreti e tornare a uno stato noto. Nessuna procedura di questo documento è stata eseguita in produzione nell'ambito della PR V1.1.

## 1. Regole

- Le esportazioni vanno **solo** nel repository privato `pasqualemilano0-rgb/LTS` (es. `ops/cloudflare-exports/AAAA-MM-GG/`), mai nel repository pubblico, mai in chat.
- Le esportazioni contengono configurazione, non dati: niente contenuto KV con dati personali, niente valori dei secret (Cloudflare non li restituisce; il sanificatore li rimuove comunque).
- Ogni ripristino è una modifica: serve ticket, checklist pre/post deploy e finestra di scrittura.

## 2. Esportazione sicura (sola lettura)

Con Code Mode `execute` (approvato manualmente, solo `GET`):

```js
async () => {
  const get = (path) => cloudflare.request({ method: 'GET', path });
  const accountId = (await get('/accounts')).result[0].id;
  const scripts = (await get(`/accounts/${accountId}/workers/scripts`)).result || [];
  const workers = [];
  for (const s of scripts) {
    const schedules = await get(`/accounts/${accountId}/workers/scripts/${s.id}/schedules`);
    const settings = await get(`/accounts/${accountId}/workers/scripts/${s.id}/settings`);
    const subdomain = await get(`/accounts/${accountId}/workers/scripts/${s.id}/subdomain`);
    workers.push({
      name: s.id,
      crons: (schedules.result?.schedules || []).map((x) => x.cron),
      compatibilityDate: settings.result?.compatibility_date,
      bindings: (settings.result?.bindings || []).map((b) => ({ type: b.type, name: b.name, namespace_id: b.namespace_id })),
      observability: settings.result?.observability,
      workersDev: subdomain.result?.enabled,
    });
  }
  const kvNamespaces = ((await get(`/accounts/${accountId}/storage/kv/namespaces`)).result || []).map((k) => ({ id: k.id, title: k.title }));
  const zones = ((await get('/zones')).result || []).map((z) => ({ name: z.name, status: z.status, plan: z.plan?.name }));
  return { workers, kvNamespaces, zones };
}
```

Il codice sorgente dei Worker si esporta separatamente (`GET …/workers/scripts/{name}/content`) solo quando serve un rollback del codice; per i Worker presenti nel repository fa fede il sorgente Git.

Salvare il risultato in un file locale **fuori dal repository pubblico**, quindi:

```bash
node scripts/cloudflare-export-sanitize.mjs raw-export.json > export.sanitized.json
node scripts/cloudflare-governance-check.mjs drift --export export.sanitized.json
rm raw-export.json            # il file grezzo non va conservato
```

Per Supabase, in sola lettura via MCP: `list_edge_functions` (slug, `verify_jwt`, versione), `get_advisors` (security), `list_migrations`. Aggiungere al file come `edgeFunctions: [{slug, verifyJwt}]` per il controllo di drift.

## 3. Rollback per tipo di modifica

| Modifica | Rollback | Note |
| --- | --- | --- |
| Codice Worker | Dashboard → Worker → Deployments → versione precedente → Deploy; oppure `wrangler rollback <version-id>` (con conferma) | Annotare prima l'ID versione in servizio |
| Variabili Worker | Ripristinare i valori dall'esportazione sanificata | `PUBLISH_ENABLED=no` è lo stato di blocco sicuro del publisher |
| Secret Worker | **Non ripristinabile dall'export** (valori non esportati). Reinserimento manuale dal titolare | Nessuna rotazione senza autorizzazione |
| Cron | Ripristinare l'elenco esportato | Publisher `8,38 * * * *`, Booking `*/15 * * * *`, monitor `2,17,32,47 * * * *` |
| KV binding | Ripristinare `namespace_id` dall'export | Mai sovrascrivere i dati KV di produzione |
| Dati KV Porti | Backup `backup:v1:*` → ripristino prima in namespace temporaneo isolato, poi confronto | Procedura già collaudata (docs/porti/FASE3_CLOUDFLARE_PUBLISHER.md) |
| DNS/regole di zona (se introdotte) | Reimpostare dai valori esportati | Verificare SSL e propagazione |
| Edge Function Supabase | Ridistribuire la versione precedente dal sorgente autorevole | `verify_jwt` deve tornare al valore della baseline |
| Migrazione Supabase | Script `supabase/rollback/*.down.sql` corrispondente | Solo con backup e autorizzazione |
| Questa PR (V1.1) | Revert del commit/PR | Nessuna risorsa Cloudflare o Supabase da ripristinare: la PR non tocca la produzione |

## 4. Arresto di emergenza (senza perdita di dati)

1. Publisher Porti: `PUBLISH_ENABLED=no` (blocca nuovi commit, lascia gli snapshot esistenti).
2. Revocare l'accesso OAuth di Code Mode se si sospetta un uso improprio.
3. Non eliminare Worker o namespace durante un incidente: prima esportare e analizzare.
4. Registrare l'evento in `cloudflare-audit-register.jsonl` (senza dettagli sfruttabili).

## 5. Verifica del ripristino

Ripetere la checklist post-deploy (`cloudflare-audit-checklist.md` §B) e `drift --export` sulla nuova esportazione: l'esito atteso è "nessuna differenza" rispetto al punto di ripristino.
