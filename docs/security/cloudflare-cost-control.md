# Controllo preventivo di costi e quote — Cloudflare Code Mode (LTS V1.1)

Obiettivo: **costo aggiuntivo zero**. Solo funzioni incluse nei piani gratuiti; i limiti non vanno aggirati (niente account multipli o frazionamento artificiale del traffico).

## 1. Costo dello standard V1.1

| Elemento | Costo |
| --- | --- |
| Server MCP Cloudflare Code Mode | Gratuito (le chiamate rientrano nei limiti API dell'account) |
| Skill ufficiali `cloudflare/skills` | Gratuite, open source (Apache-2.0) |
| Guardie, controlli, sanificatore | Script Node locali |
| CI | Nessun job nuovo (test nel job esistente) |
| CircleCI | Invariato, non riattivato |
| Servizi di revisione PR a pagamento | Esclusi |

## 2. Limiti del piano Workers Free e uso reale

Piano Cloudflare: **Workers Free**, confermato da schermata Abbonamenti del dashboard fornita dal titolare il 30/11/2026 (prodotto attivo). Le API di fatturazione restano inaccessibili (HTTP 403); il totale delle fatture non è verificato. Piano Supabase: **Free** (verificato via Supabase MCP). Uso misurato il 29/11/2026 (audit operativo; valori assoluti e dettaglio per risorsa solo nella baseline privata):

| Risorsa | Limite gratuito | Uso | Stato |
| --- | --- | --- | --- |
| Richieste Worker | 100.000/giorno | ~0,2% (massimo ~1% negli ultimi 8 giorni) | ampio margine |
| Cron trigger per account | **5** | 3 (60%) | margine: 2 cron; soglia di attenzione a 4 |
| Scritture KV | 1.000/giorno | **~58% media, ~60% picco** | **attenzione**: nessuna nuova scrittura periodica senza piano di riduzione |
| Letture / list KV | 100.000 / 1.000 al giorno | ~0,9% / ~14,4% | entro le quote di riferimento |
| Worker per account | 100 | ~13% | ampio margine |
| Observability (dal 1/12/2026) | 0,5 GB/giorno, 7 giorni | ~0,3% (stima) | Abilitata su 3 Worker; tracce attive su 1 (richiede ticket); ingestione effettiva non misurabile senza accesso Billing/Usage |
| Zone | — | 0 | nessuna protezione di zona attiva |
| D1 / R2 | 10 database / R2 non attivo | 0 / non attivo | **non attivare R2** (richiede metodo di pagamento) |

Calcolo: `node scripts/cloudflare-governance-check.mjs cost --baseline <privata>` (usa le misure se presenti, altrimenti stime). Misure: GraphQL Analytics in sola lettura via Code Mode (`POST /graphql` con query statica, ammessa dalla guardia), dataset `workersInvocationsAdaptive` e `kvOperationsAdaptiveGroups`.

## 3. Regole preventive (applicate dai controlli)

1. Nessun nuovo cron senza verificare il totale per account: il controllo `cost` segnala da 4 cron e fallisce oltre 5; il controllo CI fallisce se la configurazione Worker nel repository aggiunge cron.
2. Scritture KV: attenzione dal 50%, blocco dall'80% della quota giornaliera. Con l'uso attuale (~60%) ogni nuova scrittura periodica richiede un piano di riduzione (es. scrivere gli snapshot solo quando cambiano).
3. Vietati nel repository i binding a pagamento o fatturabili (R2, Browser Run, AI, Vectorize, Hyperdrive, Logpush, Tail consumers, Analytics Engine, Containers, Pipelines) e `cpu_ms` oltre il limite gratuito.
4. Esclusi perché a pagamento: dominio, Argo, Load Balancing, Waiting Room, API Shield, Bot Management, Super Bot Fight Mode, Advanced Rate Limiting, Log Explorer.
5. Supabase: restare nel piano attuale; "Leaked password protection" (a pagamento) sostituita da verifica HIBP k-anonymity nel recupero password; consigliata anche lato server.
6. Una sola esecuzione di `list` per namespace durante gli audit (quota list 1.000/giorno).

## 4. Observability (nuovo modello dal 1° dicembre 2026)

Dal 1° dicembre 2026 Workers Logs/Traces usano il modello unificato Cloudflare Observability. Piano **Free**: 0,5 GB/giorno di ingestione inclusa, conservazione 7 giorni; al raggiungimento del limite **l'ingestione si ferma fino alle 00:00 UTC, senza addebiti** (fonte: developers.cloudflare.com/observability/pricing). Il rischio sul piano Free è la perdita di log, non un costo.

Controlli preventivi:

1. Le configurazioni Worker nel repository con `observability.enabled` devono dichiarare `head_sampling_rate` esplicito in (0, 1]; le tracce (`observability.traces`) richiedono ticket (controllo CI `wrangler`).
2. Controllo `cost`: attenzione dal 25%, blocco dal 50% dell'allowance giornaliera stimata o misurata.
3. Dopo il 1° dicembre leggere *Billable Usage* nel dashboard e registrare il valore misurato (`ingestionMBPerDay`) nella baseline privata.
4. Se l'account passasse a Workers Paid l'eccedenza diventerebbe fatturabile: rivalutare il campionamento con ticket.

## 5. Piano

Workers Free attivo, confermato dal dashboard del titolare. L'accesso Billing Read via API non è stato verificato. Nessuna dichiarazione Release Ready finché i permessi OAuth effettivi non sono verificati.

## 6. Piano di ottimizzazione (senza eliminazioni)

Il piano dettagliato è nel repository privato. Principi: esportare prima di tutto; disattivare l'esposizione `workers.dev` delle risorse di prova (reversibile) prima di qualunque eliminazione; liberare cron non necessari; eliminazioni solo con ticket del titolare dopo un periodo di osservazione.
