# LTS Smart Checkpoint GPS — V1.0, proposta tecnica

Stato: **candidato tecnico implementato, flag OFF client e server, nulla di attivato** (sezione 7). Audit di integrità V1.1: sezione 11. Destinazione: LTS Registro Viaggi (raccolta di eventi logistici) → LTS Smart Planning (lettura aggregata per memoria predittiva). Non è un sistema di localizzazione continua. Nessun dipendente o dato reale coinvolto in questa fase.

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

## 7. Candidato tecnico (fase B)

### Componenti
| Parte | File |
| --- | --- |
| Flag client | `runtime-config.mjs` → `checkpoint.enabled: false` |
| Regole e lettura puntuale | `shared/checkpoint.mjs` |
| Coda, sincronizzazione, scheda | `checkpoint-client.mjs`, caricato da `app.mjs` solo con flag `true` |
| Funzione server | `supabase/functions/lts-checkpoint/` (non distribuita) |
| Tabelle, RLS, aggregati | `supabase/migrations/20261222120000_lts_smart_checkpoint_v1.sql` (non applicata) e relativo rollback |

### Doppio interruttore
- **Client OFF:** nessun pulsante, il modulo non viene eseguito, nessun archivio locale, nessuna richiesta GPS o di rete. I due file sono solo nella precache offline.
- **Server OFF** (`lts_checkpoint_switch.enabled = false`, tabella assente o illeggibile): la funzione risponde solo «spento». Un trigger rifiuta le scritture anche con `service_role`, che non può accendere l'interruttore: lo fa solo il titolare del database, via SQL.
- Con client ON, il consenso del server è verificato prima di ogni lettura GPS. Offline vale l'ultimo consenso, al massimo 24 ore: lo spegnimento raggiunge quindi un telefono offline con questo ritardo, mentre il server blocca subito.

### Scelte
- La posizione esiste solo dentro `checkPosition()`, che restituisce un esito. Il server rifiuta qualunque campo non previsto. Le coordinate delle **sedi**, non dell'autista, arrivano al telefono per il confronto.
- Opzione posizione disattivata a ogni apertura; «veicolo fermo» va dichiarato. Se il telefono segnala oltre 1,5 m/s non si registra nulla. La velocità spesso manca: resta decisiva la dichiarazione.
- Accuratezza massima 100 m e raggio per sede: valori **provvisori**, da determinare nel collaudo autorizzato.
- Correzione di orario o sede ⇒ evento «Manuale», nuova versione, storico senza posizione. Annullamento definitivo; si può registrare un nuovo evento.
- Un solo evento attivo per viaggio, tappa e tipo. UUID idempotente e controllo di versione; in conflitto prevale il server, con avviso.
- Gli eventi già confermati restano sul telefono al massimo 30 giorni dall'evento.

### Contratto per Smart Planning (V6.4, PR separata)
**Oggi restituisce sempre zero righe** (sezione 11). Azione `aggregates`, solo amministratore con MFA verificata: `measure` (`permanenza`, `attesa`, `servizio`, `tratta_trascorsa`), sede, tipo, sede di partenza, flusso, operazione, fascia oraria italiana, `n`, mediana, P80, P90. Solo eventi coerenti, non annullati, con orologio attendibile e confermati dal viaggio. Una riga esce solo con almeno 10 misure, 5 autisti e nessun autista oltre la metà. `tratta_trascorsa` non è tempo di guida. Nessun collegamento a Smart Planning è stato realizzato.

### Minacce e limiti residui
| Rischio | Stato |
| --- | --- |
| Lettura di eventi altrui, ID indovinati | Identità dalla sessione; il viaggio deve appartenere all'account; nessun grant client |
| Accesso amministrativo agli eventi individuali | Nessuna funzione applicativa; il titolare del database resta tecnicamente in grado di leggerli |
| Esito «coerente» falsificato | **Non verificabile dal server** senza ricevere la posizione: è indicativo, mai una prova |
| Reidentificazione negli aggregati | Soglie applicate; con pochi autisti o aggregati ripetuti nel tempo il rischio resta e va valutato nella DPIA |
| Eventi senza posizione | Orari e sedi restano **dati personali** e possono ricostruire una giornata di lavoro |
| Viaggio eliminato dal registro | Eventi orfani: esclusi subito dalle statistiche, annullabili, conservati fino alla cancellazione manuale |
| Dati locali | Archivio del browser non cifrato, come il registro viaggi |

### Verifiche sintetiche
```bash
node --test tests/qa-checkpoint.test.mjs
# PostgreSQL locale usa-e-getta, database vuoto lts_checkpoint_test, utente postgres:
bash scripts/qa-checkpoint-postgres-isolated.sh
node tests/qa-checkpoint-browser.mjs   # altro database vuoto; richiede LTS_BROWSER_PLAYWRIGHT
xvfb-run -a node tests/qa-checkpoint-webkit.mjs   # altro database vuoto; richiede webkit2gtk-driver
```
La prova browser usa app, funzione server e PostgreSQL reali in locale, con rete esterna bloccata. Le tre prove con PostgreSQL **non** sono nella CI. Autenticazione, limite di frequenza e registro sono simulati in quelle prove.

**Non eseguiti:** Safari e iOS, telefoni e GPS reali, funzione su Deno/Supabase, confronto ETA precedente/nuovo (dipende dalla V6.4), consumo attuale di chiamate e traffico dell'organizzazione.

## 8. Requisiti ancora aperti
Nessuno di questi punti è soddisfatto dal codice. Valutazione da affidare a consulenza privacy e lavoristica.

**GDPR**
- [ ] Finalità, base giuridica, necessità e proporzionalità documentate (artt. 5 e 6); il consenso del dipendente di norma non è una base adeguata.
- [ ] Valutazione d'impatto (art. 35), incluse alternative senza GPS.
- [ ] Informativa preventiva (art. 13), diritti e canale di richiesta, inclusa l'esportazione all'interessato: **oggi non esiste una funzione dedicata**.
- [ ] Tempi di conservazione. `lts_checkpoint_purge` esiste, ma è manuale e il termine non è deciso.
- [ ] Registro dei trattamenti, responsabili esterni e trasferimenti (artt. 28, 30, 44 e seguenti), persone autorizzate.
- [ ] Aggiornare `privacy/index.html`, che oggi dichiara che l'app non richiede il GPS. **Obbligatorio prima dell'attivazione.**

**Lavoro**
- [ ] Applicabilità dell'art. 4 L. 300/1970 e, se richiesto, accordo sindacale o autorizzazione dell'Ispettorato **prima** dell'installazione.
- [ ] Informazione adeguata su modalità d'uso e controlli (art. 4, comma 3).
- [ ] Divieto scritto di uso disciplinare o di valutazione individuale; manuale sempre equivalente, nessuna conseguenza per chi nega il GPS.
- [ ] Regola aziendale sull'uso del telefono solo a veicolo fermo.

**Tecnici**
- [ ] Decidere se il Registro debba contenere flusso, operazione e strutture del viaggio: senza, nessun apprendimento (sezione 11).
- [ ] Verifica indipendente, Safari e telefoni reali autorizzati, funzione in ambiente di prova, sedi verificate, raggio e accuratezza.
- [ ] Alla pubblicazione, nuova versione di cache e risorse secondo la procedura di rilascio: questa PR non la cambia.

## 9. Attivazione e ritorno indietro
Ordine, solo dopo la sezione 8 e autorizzazione scritta: migrazione → funzione → sedi verificate → informativa e rilascio con flag client `true` → interruttore server. Spegnimento immediato: `update public.lts_checkpoint_switch set enabled=false`. Il rollback si rifiuta se esistono eventi, che vanno prima trattati secondo la conservazione decisa.

## 10. Esito
- **Candidato tecnico, flag OFF:** GO alla verifica indipendente.
- **Apprendimento di Smart Planning:** NO-GO finché il Registro non contiene i dati necessari.
- **Merge, distribuzione, pilota con lavoratori, GPS reale:** NO-GO fino alla sezione 8.

## 11. Audit di integrità V1.1

### Cosa può confermare il Registro
| Dato dell'evento | Nel viaggio oggi | Trattamento |
| --- | --- | --- |
| Autista e viaggio | Sì | Viaggio assente o altrui: rifiutato |
| Struttura cliente | Cliente e località, al massimo due prese | Cliente estraneo: rifiutato |
| Terminal, porto, deposito | **No** | Accettato, `non_verificato` |
| Flusso, operazione | **No** | Accettati, `non_verificato` |
| Numero di tappa | **No** | Solo raggruppamento dichiarato dall'autista |
| Data | Una sola | Da un giorno prima a tre dopo; altrimenti `non_verificato` (finestra provvisoria) |

**Conseguenza:** flusso e operazione mancano in ogni viaggio, quindi oggi **nessun evento entra nelle statistiche**. È voluto: il sistema non deduce i dati mancanti. Il server riconosce già i campi `flow` e `operation` se il viaggio li contenesse, ma questa PR non modifica il Registro: l'app attuale li scarterebbe. Anche con quei campi, terminal e depositi resterebbero esclusi finché il viaggio non li elenca. Il viaggio è comunque compilato dall'autista: «verificato» significa coerente con il Registro, non certificato.

### Difetti trovati nella V1.0 e corretti
| Difetto | Correzione |
| --- | --- |
| Struttura, flusso e operazione accettati senza confronto col viaggio | Confronto lato server in scrittura, lettura e aggregazione, sempre sul viaggio attuale |
| Viaggi cancellati o modificati restavano nelle statistiche | Esclusi subito, senza copie da riallineare |
| Orari fuori sequenza accettati, anche tra tappe | Rifiutati, su inserimento e correzione; scritture dello stesso viaggio in fila |
| Tappa con strutture diverse, stessa struttura in due tappe, viaggio duplicato | Rifiutati o esclusi; se due visite dello stesso autista si sovrappongono sono escluse entrambe |
| Un annullamento poteva essere rifiutato dopo 62 giorni e poteva cambiare orario | Sempre possibile, non cambia altro |
| Evento annullato prima dell'invio veniva comunque salvato | Non conservato |
| Coda locale senza scadenza per viaggi mai sincronizzati | Eliminata dopo 62 giorni |

Limite: due container dello stesso cliente serviti insieme risultano sovrapposti e vengono esclusi. È una perdita di dati prudente, non un errore di misura.

### Permesso e motore WebKit
- Chromium, permesso reale del browser con coordinate inventate: concesso, poi revocato a scheda aperta ⇒ evento manuale.
- WebKitGTK 2.52 (motore di Safari, **non** Safari né iOS): flag OFF, eventi, permesso negato, posizione assente, scaduta o imprecisa, coda offline e annullamento. Posizione e rete simulate da uno script di prova.

### Quote
Limiti del piano gratuito secondo la [documentazione Supabase](https://supabase.com/docs/guides/platform/billing-on-supabase). Ipotesi: 25 autisti, 16 eventi al giorno ciascuno, 30 giorni. Misure in locale.

| Voce | Misura | Proiezione mensile | Limite |
| --- | --- | --- | --- |
| Chiamate alla funzione | 2,5 per evento offline; circa 4,5 stimate online | 30.000–54.000 | 500.000 per organizzazione |
| Traffico in uscita | circa 345 byte per risposta con 2 strutture | meno di 100 MB; con 100 strutture circa 0,5 GB | 5 GB |
| Database | 298 byte per evento, indici compresi | circa 4 MB | 500 MB per progetto |
| Aggregati | 0,5 s su 24.000 eventi | a richiesta | — |

Il database attuale occupa circa il 3% del limite (lettura di catalogo). Le chiamate e il traffico **già consumati** dalle altre funzioni non sono leggibili da qui: vanno controllati nella pagina di utilizzo prima dell'attivazione. L'elenco strutture è inviato a ogni verifica di stato: con molte sedi è la prima voce da ridurre.

### Contratto con lo schema reale
Colonne e permessi dell'archivio viaggi e firme delle tre funzioni di sessione, MFA e limite sono stati confrontati con il catalogo di produzione, in sola lettura e senza dati utente: corrispondono. La prova di backup e ripristino usava per l'archivio un nome di colonna diverso da quello reale; è stata allineata senza cambiare i controlli e ora comprende anche le tabelle checkpoint.
