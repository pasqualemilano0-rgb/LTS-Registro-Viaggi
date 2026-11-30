# Controllo preventivo di costi e quote — Cloudflare Code Mode (LTS V1.1)

Obiettivo: **costo aggiuntivo zero**. Si usano solo funzioni incluse nei piani gratuiti; i limiti gratuiti non vanno aggirati (niente account multipli, niente frazionamento artificiale del traffico).

## 1. Costo dello standard V1.1

| Elemento | Costo |
| --- | --- |
| Server MCP Cloudflare Code Mode | Gratuito (le chiamate API rientrano nei limiti dell'account) |
| Skill ufficiali `cloudflare/skills` | Gratuite, open source |
| Guardia read-only, controlli di governance, sanificatore | Script Node locali, nessun servizio |
| CI | Nessun job nuovo: il test entra nel job esistente `webapp-regression` |
| CircleCI | Non riattivato, nessuna modifica |

## 2. Limiti del piano Workers Free (fonte: developers.cloudflare.com, 30/11/2026)

| Risorsa | Limite gratuito | Uso LTS stimato | Margine |
| --- | --- | --- | --- |
| Richieste Worker | 100.000/giorno | Cron: 240 invocazioni/giorno (+ traffico Porti/Booking non misurato) | da verificare con Analytics |
| Cron trigger per account | **5** | 3 noti (Booking, publisher, monitor); Worker non pubblici non verificati | **stretto** |
| CPU per invocazione | 10 ms | — | da verificare in Observability |
| KV scritture | 1.000/giorno | ~432/giorno (stima, non verificata) | ~57% libero |
| KV letture | 100.000/giorno | non misurato | — |
| KV list | 1.000/giorno | publisher usa `list` per i backup a ogni ciclo | da verificare |
| Worker per account | 100 | 13 | ampio |
| Workers Logs | 200.000 eventi/giorno, 3 giorni | non misurato | vedi §4 |
| D1 | 0 database | — | — |
| R2 | non attivato | — | l'attivazione richiede un metodo di pagamento: **non attivare** |

Calcolo ripetibile: `node scripts/cloudflare-governance-check.mjs cost` (stima da baseline). Valori reali: query GraphQL Analytics in sola lettura via Code Mode (`POST /graphql`, consentita dalla guardia) sui dataset `workersInvocationsAdaptive` e `kvOperationsAdaptiveGroups`.

## 3. Regole preventive

1. Nessun nuovo cron senza verificare il totale per account (≤ 5) — il controllo `cost` fallisce oltre il limite e avvisa al raggiungimento di 4.
2. Nessuna scrittura KV per ciclo senza stima giornaliera (≤ 80% della quota).
3. Vietati nel repository i binding che richiedono piano a pagamento o generano consumo fatturabile (R2, Browser Run, AI, Vectorize, Hyperdrive, Logpush, Tail consumers, Analytics Engine, Containers, Pipelines): il controllo `wrangler` li segnala come `high`.
4. Nessun dominio, Argo, Load Balancing, Waiting Room, API Shield, Bot Management, Super Bot Fight Mode, Advanced Rate Limiting, Log Explorer: a pagamento → esclusi; alternative in `cloudflare-governance.md` §4.
5. Supabase: restare nel piano attuale; "Leaked password protection" è una funzione a pagamento → alternativa gratuita: verifica HIBP k-anonymity già presente nel recupero password (consigliata anche lato server nel sorgente autorevole).

## 4. Attenzione: nuovo modello di prezzo Observability (1° dicembre 2026)

Dal **1° dicembre 2026** Workers Logs/Traces passano al modello unificato Cloudflare Observability. Sui piani Free non sono previsti addebiti automatici, ma la quota inclusa diventa condivisa a livello di account e il comportamento oltre soglia (eventi scartati) va verificato nel dashboard: non è stato verificato in questa PR. Azioni:

- Verificare nel dashboard (Observability → Usage) l'ingestione giornaliera dopo il 1° dicembre.
- Mantenere i log minimi: il publisher usa già eventi sintetici (`PUBLIC_PORTI_PUBLISH`), il monitor solo `LTS_MONITOR_OK/FAIL`.
- Se l'account risultasse su Workers Paid, l'eccedenza diventa fatturabile: in tal caso impostare `head_sampling_rate` < 1 con ticket approvato.

## 5. Stato del piano

Il tipo di piano dell'account (Free/Paid) **non è stato verificato** in questa PR: il connettore disponibile non espone le sottoscrizioni e l'OAuth Code Mode non è ancora autorizzato. Verifica in sola lettura dopo il consenso: `GET /accounts/{id}/subscriptions`, poi aggiornare `cloudflare.plan.verified` nella baseline.
