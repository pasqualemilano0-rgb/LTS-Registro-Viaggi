# Piano qualità e sicurezza — priorità 5 dicembre 2026

**Stato:** proposta documentale. Nessuna modifica al codice. Nessuna verifica elencata è stata eseguita: tutte risultano **non eseguite** finché non vengono registrate con esito.

Complementa `PIANO-LTS-10-10.md`. Vincoli: nessun costo aggiuntivo, nessun nuovo ambiente, nessun merge/deploy senza autorizzazione del titolare, GitHub Actions solo su questo repository pubblico.

## Contesto

Le PR #269-#274 hanno corretto in sequenza camera, editor e upload di "I miei documenti" su Android. Una catena di fix ravvicinati indica che manca una matrice di test fissa sul flusso.

## Priorità qualità

| # | Intervento | Dove | Stato |
|---|-----------|------|-------|
| Q1 | Collaudo su dispositivo fisico Android: camera, ritorno all'editor, upload con rete debole, app in background | ChatGPT Work (dispositivi fisici) | non eseguito |
| Q2 | Test di dominio: editor aperto → camera → ritorno → bozza preservata | `tests/*.test.mjs` | non eseguito |
| Q3 | Offline → modifica → riconnessione → conflitto, senza perdita record; aggiornamento Service Worker e pulizia cache | dispositivo + test | non eseguito |
| Q4 | Smart Scadenze: scadenze passate, documenti senza data, cambio ora legale (Europe/Rome), notifiche duplicate dopo riprova | test di dominio | non eseguito |
| Q5 | Coerenza dashboard / PDF / Excel a parità di filtri; avviso esplicito se i dati non sono sincronizzati | test + verifica manuale | non eseguito |
| Q6 | Viewport 360/390/768 px, zoom 200%, TalkBack, tap target impostazioni notifiche | dispositivo | non eseguito |
| Q7 | Prestazioni con 1.000 e 10.000 record (ricerca, rendering, memoria) | dispositivo | non eseguito |

## Priorità sicurezza

| # | Controllo | Criterio di accettazione | Stato |
|---|-----------|--------------------------|-------|
| S1 | RLS: buste paga e "I miei documenti" leggibili solo dal proprietario | Con due utenti di prova, A non legge né scarica file di B, nemmeno con URL firmati scaduti o riutilizzati | non eseguito |
| S2 | Test di autorizzazione negativi in CI | Senza JWT, con ruolo errato, admin senza MFA → 401/403 | non eseguito |
| S3 | Upload: limiti di dimensione e frequenza per utente; rimozione metadati EXIF/GPS; nomi file rigenerati lato server | Verificati con file di prova | non eseguito |
| S4 | Notifiche push: testo generico, senza tipo o numero del documento | Nessun dato sensibile sul blocco schermo | non eseguito |
| S5 | Cache e Service Worker: nessuna risposta con dati personali in cache; pulizia al logout | Verificato su dispositivo condiviso di prova | non eseguito |
| S6 | Anti-Clone V1.0 e firma release: mantenere `shadow`, misurare i falsi positivi su dispositivi reali prima di `enforce` | Falsi positivi misurati e documentati | non eseguito |
| S7 | Scansione segreti (`.gitleaks.toml`) a ogni PR; minimo privilegio per i token | CI verde, nessun token nel repository | non eseguito |
| S8 | Retention e cancellazione dei documenti scaduti; audit accessi alle buste paga | Politica documentata e verificata | non eseguito |

## Regole per la registrazione dei risultati

- Ogni voce passa a **superato**, **fallito**, **non disponibile** o **non eseguito**, con data e ambiente.
- Nessun dato reale, token, ID di risorsa o nome di risorsa di prova va scritto in questo repository pubblico: i dettagli vanno solo nel repository privato `LTS`.
- Nessuna voce si dichiara superata senza esecuzione reale.

## Fuori ambito

Nessuna modifica a `.mcp.json`, `.claude/`, `.codex/`, guardie o hook. Nessuna migrazione, deploy o modifica di permessi.

---

# LTS Quality & Security V2.0 — estensione (Q8-Q15, S9-S10)

**Stato:** solo analisi e pianificazione. Nessuna implementazione in questa PR. Ogni verifica resta **non eseguita** finché non è registrata con esito reale. Ogni intervento va in una PR separata, in bozza, senza merge senza autorizzazione del titolare.

Regole comuni: CODE-LEAN (riusare i moduli esistenti, nessun file nuovo se basta estenderne uno), zero costi, nessun nuovo ambiente, GitHub Actions solo su questo repository pubblico, nessun deploy manuale, nessuna perdita di dati, nessuna regressione dei test esistenti.

## Analisi dell'esistente e lacune

| # | Già presente (riuso) | Lacuna da colmare |
|---|----------------------|-------------------|
| Q8 Bozze | Bozza viaggio in IndexedDB (`client-store.mjs`), `shared/trip-editor-safety.mjs` (`tripDraftHasWork`, `restoreTripEditorSnapshot`); test `qa-trip-editor-safety`, `qa-company-extras-preserve-drafts`, `qa-personal-camera-resume` | Verificare quali editor NON hanno bozza (documenti personali, tariffe, note) e se il ripristino è automatico dopo chiusura forzata o cambio account |
| Q9 Upload interrotti | `documenti/personal-api.mjs`: `prepare()` (normalizza e ricodifica), timeout 30 s / 120 s con `AbortController`; test `qa-personal-upload-prepare` | Nessun retry né ripresa trovati: un upload interrotto va rifatto a mano |
| Q10 Duplicati | `possibleTripDuplicate`, regola anti-duplicato in `shared/sync-merge.mjs`, `shared/customer-site-matches.mjs`, guardia duplicati cedolini, quota atomica documenti | Nessuna chiave di idempotenza trovata per l'upload dei documenti personali: un retry (Q9) potrebbe creare doppioni |
| Q11 Avvio | Precache `CORE` in `sw.js`, `origin-loader.mjs`, test `qa-startup-loader`, `qa-porti-startup-preload`, `qa-performance-precache-benchmark` | Nessuna misura di avvio su dispositivo; il benchmark legge un commit storico con `git show` e fallisce senza cronologia completa (osservato in un clone superficiale, non in CI) |
| Q12 Diagnostica sync | Stati e avvisi in `app.mjs` (salvato, in corso, offline, conflitto), `SyncConflictError`, diagnostica TFG/Porti | Nessuna classificazione chiusa degli errori di sincronizzazione per l'archivio personale; i messaggi non distinguono rete, autenticazione, conflitto, quota |
| Q13 Aggiornamento PWA | `sw.js` con `skipWaiting` e `clients.claim`, gestione `controllerchange` in `app.mjs`; test `qa-service-worker-assets`, `qa-offline-worker-browser`, `qa-pwa-scope-isolation`, `qa-release-versions` | Da verificare che l'attivazione non ricarichi la pagina con un editor aperto o un upload in corso |
| Q14 Smart Scadenze | `shared/document-expiry.mjs`, `documenti/personal-expiry.mjs`, `push-worker.js`, workflow `iphone-reminders.yml` (già pianificato), `docs/smart-scadenze-ios-push-diagnosis.md` | Esito reale iPhone non provato; manca un riepilogo degli esiti di invio (sent / gone / retry / failed) senza dati personali |
| Q15 Codice inutilizzato | Nessuno strumento | Nessun report di file/export non referenziati |
| S9 Backup e ripristino | `scripts/lts-dr-backup.mjs`, `docs/security/backup-disaster-recovery.md`, job CI `backup-restore-drill-isolated` su dati sintetici, `qa-dr-backup`, `qa-dr-restore-drill` | Backup di produzione non operativo (richiede il titolare); nessuna verifica periodica automatica della freschezza o del ripristino |
| S10 API anti-abuso | API Shield V1.0 (candidate, non rilasciato), quota atomica documenti, limiti tariffe, `qa-api-shield`, `qa-document-rate-quota` | PR #247 e #248 da riconciliare; endpoint non presenti nel repository pubblico non verificabili qui |

## Priorità e ordine delle PR

Ordine: P0 prima di P1 prima di P2. Q10 precede Q9, perché un retry sicuro richiede l'idempotenza.

| Priorità | Voce | PR separata (ramo proposto) | Dipende da |
|---|---|---|---|
| P0 | Q10 Prevenzione duplicati | `feat/q10-idempotenza-upload` | nessuna |
| P0 | Q9 Ripresa upload | `feat/q9-ripresa-upload` | Q10 |
| P0 | Q13 Aggiornamento PWA sicuro | `fix/q13-pwa-update-sicuro` | nessuna |
| P0 | S10 Anti-abuso | `fix/s10-riconciliazione-api-shield` | decisione su #247/#248 |
| P1 | Q8 Bozze | `feat/q8-bozze-automatiche` | nessuna |
| P1 | Q12 Diagnostica sync | `feat/q12-diagnostica-sync` | nessuna |
| P1 | Q14 Monitoraggio Smart Scadenze | `feat/q14-esiti-smart-scadenze` | collaudo iPhone reale |
| P1 | S9 Verifica backup/ripristino | `feat/s9-verifica-backup` | nessuna |
| P2 | Q11 Avvio app | `perf/q11-avvio` | misura di base |
| P2 | Q15 Codice inutilizzato | `chore/q15-report-codice-inutilizzato` | nessuna |

## Criteri di accettazione e test per intervento

| Voce | Criterio di accettazione | Test (esistenti da estendere / nuovi) |
|---|---|---|
| Q10 | Lo stesso upload ripetuto (retry, doppio tocco, riapertura) produce un solo documento; nessun documento valido viene scartato; la quota non viene consumata due volte | Estendere `qa-driver-personal-documents` e `qa-document-rate-quota`: stessa chiave due volte → un record; chiavi diverse → due record. Verifica manuale: doppio tocco su dispositivo |
| Q9 | Dopo rete assente o app chiusa a metà, l'upload riprende da solo con la stessa chiave di Q10; massimo 3 tentativi con attesa crescente; dopo l'ultimo errore l'utente vede un messaggio chiaro e conserva il file | Estendere `qa-personal-upload-prepare` e `qa-personal-documents-browser`: timeout simulato → ripresa → un solo record. Dispositivo: modalità aereo durante l'upload |
| Q13 | Un aggiornamento del Service Worker non ricarica né interrompe editor aperti o upload in corso; la nuova versione si attiva alla chiusura o con conferma; le cache vecchie vengono eliminate | Estendere `qa-service-worker-assets` e `qa-offline-worker-browser`: editor con modifiche non salvate + nuova versione → nessuna perdita. Dispositivo: Android PWA installata |
| S10 | Ogni endpoint coperto rifiuta con 429 oltre soglia, senza bloccare l'uso normale e senza esporre dettagli; nessun deploy | Estendere `qa-api-shield`: sotto soglia 200, sopra soglia 429, reset della finestra. Riconciliazione #247/#248 documentata |
| Q8 | Dopo chiusura forzata o perdita di rete, la riapertura ripristina la bozza dell'editor interessato, solo per lo stesso account; la bozza si cancella dopo il salvataggio | Estendere `qa-trip-editor-safety` e `qa-company-extras-preserve-drafts`: account diverso → nessun ripristino; salvataggio → bozza rimossa |
| Q12 | Ogni errore di sincronizzazione ha una classe chiusa (rete, autenticazione, conflitto, quota, server) e un messaggio chiaro; nessun dato personale nei log | Nuovo test unitario sulla funzione di classificazione, collegato agli stati esistenti di `app.mjs` |
| Q14 | Riepilogo degli esiti di invio con soli codici di classe, senza dati personali; nessuno scheduler nuovo; nessuna modifica alle iscrizioni | Estendere `qa-document-expiry` e `qa-expiry-rules`. Collaudo reale iPhone e Android obbligatorio e separato |
| S9 | La CI esistente verifica periodicamente il ripristino su dati sintetici e segnala il fallimento; la verifica sui dati reali resta a cura del titolare | Estendere `qa-dr-backup` e `qa-dr-restore-drill`; ricorrenza nel workflow esistente, senza nuovi workflow se evitabile |
| Q11 | Tempo all'avvio misurato prima e dopo su dispositivo reale; nessun peggioramento; il benchmark non dipende dalla cronologia Git | Rendere deterministico `qa-performance-precache-benchmark`; misura manuale su Android |
| Q15 | Report ordinato di file e export non referenziati; nessuna cancellazione automatica; ogni rimozione in PR separata e verificata dai test | Script senza dipendenze che incrocia import, `sw.js` e HTML; test su un campione sintetico |

## Esclusioni

- Nessuna implementazione, migrazione, deploy o modifica a `.mcp.json`, `.claude/`, `.codex/`, guardie o hook in questa PR.
- Nessuna voce di V2.0 è dichiarata superata: tutte risultano **non eseguite**.
- Q14 e S9 sui dati reali dipendono da collaudi e credenziali del titolare.
