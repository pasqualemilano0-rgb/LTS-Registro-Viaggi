# LTS Smart Checkpoint GPS — V1.0, proposta tecnica

Stato: **progetto da validare / OFF**. Destinazione: LTS Registro Viaggi (raccolta di eventi logistici) → LTS Smart Planning (lettura aggregata per memoria predittiva). Non è un sistema di localizzazione continua. Nessun dipendente o dato reale coinvolto in questa fase.

## 1. Obiettivo operativo
Misurare le durate delle operazioni che oggi vengono inserite manualmente o stimate, migliorando la programmazione futura senza ricostruire gli spostamenti della persona.

| Evento esplicito, solo a veicolo fermo | Utilità |
| --- | --- |
| Arrivo deposito/porto/terminal/cliente | Inizio permanenza |
| Inizio servizio (facoltativo) | Distinguere coda da lavorazione |
| Fine servizio (facoltativo) | Misurare carico/scarico effettivo |
| Partenza dalla struttura | Fine permanenza; inizio tratta successiva |
| Arrivo alla struttura successiva | Durata trascorsa della tratta, non tempo di guida certificato |

Per viaggi IMPORT/EXPORT e diretto/sgancio/aggancio, gli eventi vengono associati all'operazione, alla tappa e alla struttura corrette. Nessun evento può creare o modificare automaticamente un viaggio, la tariffa, le ore di guida, i riposi o una programmazione confermata. Durata trascorsa ≠ guida effettiva: pause, soste e mancanza di osservazioni vanno dichiarate, mai ricostruite dal solo orario di arrivo/partenza.

## 2. Interfaccia e protezione dei dati fin dalla progettazione
- Pulsante esplicito «Registra arrivo»/«Registra partenza», associato al viaggio selezionato. Nessuna interazione richiesta durante la guida.
- Solo se la funzione è attiva e l'autista avvia volontariamente l'evento operativo, acquisizione **puntuale**, in HTTPS, con permesso del sistema operativo e timeout. Indicatore visibile durante l'acquisizione. Nessuna richiesta GPS automatica all'avvio o al login.
- Mai watchPosition persistente, polling GPS, eventi periodici, tracciamento in background, a schermo spento o fuori servizio; nessuna posizione durante le pause.
- Confrontare in memoria del dispositivo, solo quando esistono coordinate di una struttura note e verificate, la posizione con la zona configurata e l'accuratezza del rilevamento. Raggio e accuratezza da determinare nel futuro collaudo; non distinguere o sanzionare una persona sulla base di coordinate potenzialmente imprecise. Nessun reverse geocoding o servizio di mappe a pagamento.
- Conservare **solo** identificativo di struttura e viaggio/tappa, tipo evento, data/ora, stato indicativo «coerente / da verificare / manuale». Non salvare o trasmettere coordinate esatte dell'autista, cronologia GPS, indirizzo privato, velocità, screenshot, identificatori del dispositivo o accuracy puntuale. Eliminare i dati GPS grezzi subito dopo il confronto locale, senza telemetria, log o cache.
- Se GPS negato, non disponibile, fuori zona, poco preciso o manca sede verificata: consentire registrazione manuale e segnalare l'incertezza. Nessun blocco del Registro Viaggi, nessun invito insistente a concedere permessi e nessun giudizio sul lavoratore.
- Permettere correzione/annullamento dell'evento, mostrando la fonte e tracciando la versione, non location grezza. Un orario non verificato resta non verificato.

## 3. Architettura da proporre, senza attivazione
- Analizzare i contratti esistenti in app.mjs, shared/domain.mjs, shared/sync-merge.mjs, client-store e funzioni/migrazioni Supabase. Non modificare la logica di autenticazione, MFA, ruoli, Registro Viaggi, tariffe o sync esistenti più di quanto strettamente necessario.
- Feature flag OFF per default **sia lato client sia lato server**: niente GPS, richiesta permessi, chiamate o nuove scritture quando OFF. Il server non deve accettare dati checkpoint senza abilitazione e autorizzazione. Usare configurazione esplicita, senza allargamenti dei permessi.
- Contratto proposto, da verificare: UUID idempotente, identificativo viaggio e tappa/struttura autorizzati, tipo evento, timestamp evento UTC (con fuso locale per visualizzazione), orario ricezione server, modalità manuale/GPS-coerente/da-verificare, revisione e tombstone. Identità ricavata dalla sessione autorizzata, non dal client. Non pubblicare identificativi reali.
- Offline: coda locale isolata per account, priva di coordinate. Retry con stesso UUID, deduplicazione server, conflitti, eventi fuori ordine, modifiche/cancellazioni e sessione revocata. Discrepanze orologio da segnalare per revisione, non trattare come violazioni. Non dedurre date mancanti o inventare misure.
- Accesso minimo: RLS/controlli server con driver limitato ai propri viaggi autorizzati, ruoli esistenti e admin autorizzato; nessun pubblico/anonimo; niente service-role lato client. Non esporre eventi dettagliati mediante feed pubblici, snapshot, export o report generici.
- Smart Planning riceve esclusivamente statistiche autorizzate in sola lettura (sede, tipo operazione, fascia, flusso, n, mediana/P80/P90 e durata effettiva ove misurabile). Nessuna coordinata, percorso individuale, nome o identificativo autista in questo flusso; soglie e aggregazioni per ridurre reidentificazione. Osservazioni sintetiche, annullate, dubbie e incomplete escluse dalle stime confermate.
- D1, Cloudflare, Cron e funzionalità esterne invariati. Nessun nuovo servizio o costo. Stimare consumo quote esistenti prima di qualsiasi proposta di attivazione.

## 4. Gate privacy/lavoro (obbligatori prima di abilitare su lavoratori)
Il responsabile aziendale, con consulenza privacy/lavoristica e DPO se nominato, deve verificare finalità e base giuridica, necessità e proporzionalità, eventuale applicabilità dell'art. 4 dello Statuto dei lavoratori e relative garanzie (accordo sindacale o autorizzazione dell'Ispettorato quando richiesti), valutazione d'impatto e obblighi GDPR. Il semplice permesso GPS o adesione del dipendente non sostituisce queste verifiche. Definire informativa preventiva comprensibile, visibilità del controllo, responsabilità/accessi, diritti, rettifica, tempi di conservazione strettamente necessari e cancellazione verificabile. Nessun utilizzo disciplinare o controllo produttività individuale in questa proposta. Non attivare il pilota reale fino all'approvazione documentata del titolare e delle garanzie applicabili.

Riferimenti istituzionali:
- [Art. 4, L. 300/1970 (Normattiva)](https://www.normattiva.it/atto/caricaDettaglioAtto?atto.articolo.numero=4&atto.codiceRedazionale=070U0300&atto.dataPubblicazioneGazzetta=1970-05-27)
- [Guida INL 2026 sui controlli a distanza](https://www.ispettorato.gov.it/files/2026/12/Guida_controlli_a_distanza_2026.pdf)
- [Garante, localizzazione GPS autotrasporto, provv. gennaio 2025](https://www.garanteprivacy.it/home/docweb/-/docweb-display/docweb/10112287)
- [Garante, timbratura puntuale e conservazione della sola sede](https://garanteprivacy.it/web/guest/home/docweb/-/docweb-display/docweb/5498412) (caso specifico, non autorizzazione generale).
- [W3C Geolocation](https://www.w3.org/TR/2026/REC-geolocation-20260324/) (PWA non garantisce rilevamento a schermo spento o in background; non tentare aggiramenti).

## 5. Collaudo esclusivamente sintetico
- Mock Geolocation su PC/Chromium/WebKit, Android/iPhone emulati: OFF zero richieste, ON simulato solo tap, permesso negato/revocato, timeout, accuracy insufficiente, sede senza coordinate, punti fuori zona, multigiorno e passaggio di fuso/ora legale; nessun dato GPS grezzo in storage, rete, log, sync, backup, export, crash report.
- Retry offline, duplicazioni, due dispositivi, cambio account, RLS cross-account, credenziali scadute/revocate, correzioni e cancellazioni, ripristino/backward compatibility. Zero accesso non autorizzato e zero perdita dei viaggi preesistenti.
- Test con 25 profili fittizi e percorsi sintetici, confronto ETA precedente/nuovo su dati di prova isolati. Misurare copertura e qualità, non spacciare simulazioni per dati reali.
- Pilota reale: **NO-GO** fino ai gate sezione 4 e una futura autorizzazione esplicita separata. Non abilitare, non eseguire GPS sui telefoni reali, non deployare. Nessuna modifica al Registro in produzione, Smart Planning, D1, Cron, Cloudflare o costi.

## 6. Handoff
Fase A: analisi repository e decisioni tecniche (documento e threat model). Fase B: implementazione locale/PR in bozza con flag OFF e test sintetici, senza attivazione. Fase C: verifica indipendente tecnica e adempimenti privacy/lavoro, separata autorizzazione del titolare, poi eventuale collaudo ristretto. Fase D: eventuale integrazione aggregata in Smart Planning V6.4 in PR separata. Restituire SHA, file modificati, test eseguiti (distinti da non eseguiti), risultati e GO/NO-GO per il solo candidato tecnico.