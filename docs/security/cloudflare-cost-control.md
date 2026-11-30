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

## 2. Limiti del piano Workers Free (fonte: developers.cloudflare.com, 30/11/2026)

| Risorsa | Limite gratuito | Stato LTS |
| --- | --- | --- |
| Richieste Worker | 100.000/giorno | Cron: poche centinaia di invocazioni/giorno; traffico non misurato |
| Cron trigger per account | **5** | Stima 4/5 (3 verificati + 1 dichiarato nel sorgente, da verificare): **margine stretto** |
| CPU per invocazione | 10 ms | Da verificare in Observability |
| KV scritture | 1.000/giorno | Stima ~43% (non verificata) |
| KV letture / list | 100.000 / 1.000 al giorno | Non misurato |
| Worker per account | 100 | Ampio margine |
| Workers Logs | 200.000 eventi/giorno, 3 giorni | Vedi §4 |
| D1 / R2 | 10 database / R2 non attivo | Nessun uso; **non attivare R2** (richiede metodo di pagamento) |

Dettaglio per risorsa: baseline privata. Calcolo: `node scripts/cloudflare-governance-check.mjs cost --baseline <privata>`. Valori reali: GraphQL Analytics in sola lettura via Code Mode (`POST /graphql` con query statica, ammessa dalla guardia), dataset `workersInvocationsAdaptive` e `kvOperationsAdaptiveGroups`.

## 3. Regole preventive (applicate dai controlli)

1. Nessun nuovo cron senza verificare il totale per account: il controllo `cost` segnala da 4 cron e fallisce oltre 5; il controllo CI fallisce se la configurazione Worker nel repository aggiunge cron.
2. Nessuna scrittura KV periodica senza stima giornaliera (soglia 80% della quota).
3. Vietati nel repository i binding a pagamento o fatturabili (R2, Browser Run, AI, Vectorize, Hyperdrive, Logpush, Tail consumers, Analytics Engine, Containers, Pipelines) e `cpu_ms` oltre il limite gratuito.
4. Esclusi perché a pagamento: dominio, Argo, Load Balancing, Waiting Room, API Shield, Bot Management, Super Bot Fight Mode, Advanced Rate Limiting, Log Explorer.
5. Supabase: restare nel piano attuale; "Leaked password protection" (a pagamento) sostituita da verifica HIBP k-anonymity nel recupero password; consigliata anche lato server.
6. Una sola esecuzione di `list` per namespace durante gli audit (quota list 1.000/giorno).

## 4. Nuovo modello di prezzo Observability (1° dicembre 2026)

Dal 1° dicembre 2026 Workers Logs/Traces passano al modello unificato Cloudflare Observability con quote incluse condivise a livello di account. Non verificato in questa PR: comportamento oltre soglia sul piano Free e ingestione reale. Azioni:

- controllare nel dashboard (Observability → Usage) l'ingestione dopo il 1° dicembre;
- mantenere log minimi (eventi sintetici già in uso);
- se l'account risultasse su Workers Paid, l'eccedenza è fatturabile: ridurre `head_sampling_rate` con ticket.

## 5. Piano verificato?

**No.** Il connettore disponibile non espone le sottoscrizioni e l'OAuth Code Mode non è ancora autorizzato. Dopo il consenso: `GET /accounts/{account_id}/subscriptions` (sola lettura), poi aggiornare la baseline privata (`cloudflare.plan.verified`).

## 6. Piano di ottimizzazione (senza eliminazioni)

Il piano dettagliato è nel repository privato. Principi: esportare prima di tutto; disattivare l'esposizione `workers.dev` delle risorse di prova (reversibile) prima di qualunque eliminazione; liberare cron non necessari; eliminazioni solo con ticket del titolare dopo un periodo di osservazione.
