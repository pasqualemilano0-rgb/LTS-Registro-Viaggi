# LTS iPhone Optimization V1.0 — piano

**Stato:** solo analisi e pianificazione, 5 dicembre 2026. Nessuna implementazione. Ogni verifica è **non eseguita** finché non è registrata con esito reale (superato / fallito / non disponibile / non eseguito).

Estende `docs/qa/piano-qualita-sicurezza-20261205.md` (Quality & Security V2.0). Dove una voce coincide con V2.0 non si crea un secondo intervento: la PR di V2.0 resta quella di riferimento e questo piano aggiunge solo criteri e collaudi specifici per iPhone.

## Vincoli di non regressione

- **Android:** nessun comportamento Android cambia. Ogni modifica iOS è dietro rilevamento della funzione (non dell'User-Agent) o è neutra su Android; i test Android esistenti restano obbligatori.
- **Smart Scadenze e notifiche push:** nessuna modifica a `iphone-reminders.yml`, al relay, alle iscrizioni esistenti, alla pianificazione. Nessun nuovo scheduler.
- **Chiavi VAPID originali:** non esportare, rigenerare, ruotare o stampare. Nessuna modifica della chiave pubblica usata dal client.
- **Dati degli autisti:** nessuna migrazione o cancellazione; nessuna scrittura distruttiva; ogni modifica allo storage locale è additiva e reversibile.
- **Repository pubblico:** nessun dato reale, token, ID o nome di risorsa nel testo.
- CODE-LEAN, zero costi, nessun nuovo ambiente, GitHub Actions solo su questo repository, nessun runner macOS, nessun deploy manuale.

## Limite dei collaudi automatici

La CI esegue WebKit di Playwright su Linux (`LTS_BROWSER_ENGINE=webkit`). Non coincide con Safari su iPhone né con una PWA installata sulla Home: non copre fotocamera, selettore file, tastiera reale, notch, Web Push, condivisione nativa, sospensione dell'app. Per queste aree il collaudo su iPhone fisico (ChatGPT Work) resta obbligatorio; il test automatico non basta a dichiarare una voce superata.

## Analisi dell'esistente e lacune

| # | Già presente (riuso) | Lacuna | Rapporto con V2.0 |
|---|----------------------|--------|-------------------|
| I1 Fotocamera, HEIC/HEIF | `documenti/personal-api.mjs`: `prepare()` ricodifica sempre le foto in JPEG (max 2560 px), corregge rotazione EXIF, gestisce file senza nome; test `qa-personal-upload-prepare`, `qa-personal-camera-save-browser` | Non provato su iPhone reale: HEIC/HEIF, Live Photo, foto da libreria, file molto grandi, decodifica non riuscita (`createImageBitmap` può fallire) | Nuova (solo collaudo e gestione errore) |
| I2 Recupero bozze | Bozza viaggio in IndexedDB (`client-store.mjs`), `shared/trip-editor-safety.mjs`, `shared/foreground-resume.mjs`, `pageshow`/`visibilitychange` in `app.mjs` | iOS può terminare la PWA in background senza evento: da provare il ripristino dopo kill | **= Q8** |
| I3 Upload interrotti | Timeout con `AbortController` in `personal-api.mjs` | Nessun retry né ripresa; iOS sospende i task in background | **= Q9 (+ Q10 idempotenza)** |
| I4 Dati offline, IndexedDB | `client-store.mjs` (`navigator.storage.persist()` richiesto), `driver-session-vault.mjs` (chiave AES non esportabile), `security-device-vault.mjs`; test `qa-offline-store-browser`, `qa-store-cas-browser`, `driver-session-vault.test` | Non verificato: esito di `persist()` su iOS, svuotamento dello storage da parte di iOS per PWA non usate, errore di quota, scadenza dei dati locali di siti non installati | Nuova |
| I5 Login e sessioni iOS | `driver-session-vault.mjs`, `driver-session-guard.mjs`, `shared/foreground-resume.mjs` (revalidazione dopo 60 s di sfondo), `account-access.mjs` | Da provare su iPhone: ritorno da sfondo, passaggio Safari ↔ PWA installata (storage separati), perdita sessione dopo kill, autocompilazione password | Nuova |
| I6 Aggiornamento Service Worker | `sw.js` con `skipWaiting`/`clients.claim`, `controllerchange` e `checkInstalledAppVersion` in `app.mjs`; test `qa-service-worker-assets`, `qa-offline-worker-browser`, `qa-pwa-scope-isolation`, `qa-release-versions` | Da verificare che l'attivazione non ricarichi con editor o upload aperti; comportamento della cache su iOS | **= Q13** |
| I7 Velocità di avvio | Precache `CORE` in `sw.js`, `origin-loader.mjs`, `qa-startup-loader`, `qa-porti-startup-preload`, `qa-performance-precache-benchmark` | Nessuna misura su iPhone; benchmark dipende da un commit storico | **= Q11** (+ misura iPhone) |
| I8 Tastiera, viewport, notch | `viewport-fit=cover`, `env(safe-area-inset-top)` e `100dvh` in `app.css`, `visual-theme.css`, `documenti/documents.css`, `login-premium.css`; `bottom-nav` | Nessun uso di `visualViewport`; non verificati: tastiera che copre i campi, `env(safe-area-inset-bottom)` sulla barra inferiore, orientamento, Dynamic Island, modalità standalone | Nuova |
| I9 Download e condivisione PDF | `shared/pdf.mjs`: `navigator.share({files})` con `canShare` e ripiego su download; gestione del rifiuto in web view | Da provare in PWA installata: foglio di condivisione, salvataggio in File, nome file, apertura PDF lunghi, annullamento | Nuova (collaudo) |
| I10 Contatore sull'icona | `badge` nelle notifiche (`push-worker.js`, icona), riepilogo scadenze (`shared/expiry-summary-cache.mjs`) | Nessuna chiamata `setAppBadge`/`clearAppBadge` nel repository: il contatore sull'icona non c'è | Nuova; legata a Smart Scadenze |
| I11 Declarative Web Push | `push-client.mjs` (rilevamento iPhone, iOS 16.4+, installata, `PushManager`), `push-worker.js` (`showNotification`), `docs/smart-scadenze-ios-push-diagnosis.md` | Solo valutazione: il formato dichiarativo (Safari recente) cambia il corpo del push; nessuna decisione finché la diagnosi iPhone aperta non è chiusa | Legata a **Q14** |
| I12 Memoria e batteria | Precache, `realtime-client.mjs`, `sw.js`; nessuna misura | Nessun profilo: foto grandi in memoria, PDF lunghi, realtime in sfondo, timer, `video.mp4` (2,7 MB) del repository | Collega **Q11**, **Q15** |
| I13 Accessibilità VoiceOver | ~130 attributi `aria-*` in `app.mjs`, `role`/`aria-live` nella barra di sincronizzazione, impostazioni notifiche documentate in `docs/qa/document-notification-settings-ui.md`; `qa-accessibility-contrast.test` | Nessun collaudo con VoiceOver; ordine di focus, etichette dei pulsanti con sola icona, dialog, annunci di stato | Nuova (estende Q6) |
| I14 Regressione WebKit / PWA installata | WebKit di Playwright in `tests/company-report-browser.mjs`, Chromium negli altri test browser, `qa-pwa-scope-isolation`, `qa-admin-installable-pwa` | Pochi test usano WebKit; nessuna prova su PWA installata reale | Nuova, con limite dichiarato sopra |

## Sovrapposizioni risolte

| iPhone | Intervento unico | Come |
|---|---|---|
| I2 | Q8 | Una sola PR; aggiunge solo il collaudo "kill dell'app da iPhone" |
| I3 | Q10 poi Q9 | Una sola PR per l'idempotenza e una per la ripresa; I3 aggiunge il collaudo di sospensione in background |
| I6 | Q13 | Una sola PR; I6 aggiunge la prova su PWA installata |
| I7, I12 | Q11, Q15 | Misura iPhone dentro Q11; il report di Q15 alimenta I12 |
| I11 | Q14 | Nessuna implementazione fino all'esito della diagnosi iPhone |

## Priorità e PR successive

Ordine: P0, poi P1, poi P2. Ogni PR in bozza, separata, senza merge senza autorizzazione del titolare.

| Priorità | Voce | PR separata (ramo proposto) | Dipende da |
|---|---|---|---|
| P0 | I1 Fotocamera/HEIC | `fix/i1-heic-errore-decodifica` | collaudo iPhone |
| P0 | I3 Upload (= Q9/Q10) | rami V2.0: `feat/q10-idempotenza-upload`, `feat/q9-ripresa-upload` | Q10 prima di Q9 |
| P0 | I6 SW (= Q13) | ramo V2.0: `fix/q13-pwa-update-sicuro` | nessuna |
| P0 | I2 Bozze (= Q8) | ramo V2.0: `feat/q8-bozze-automatiche` | nessuna |
| P1 | I4 IndexedDB e persistenza | `feat/i4-persistenza-storage` | nessuna |
| P1 | I5 Login e sessioni iOS | `fix/i5-sessione-ios` | collaudo iPhone |
| P1 | I8 Tastiera, viewport, notch | `fix/i8-viewport-ios` | collaudo iPhone |
| P1 | I9 PDF nativi | `fix/i9-pdf-ios` | collaudo iPhone |
| P1 | I10 Contatore icona | `feat/i10-badge-scadenze` | I11 e diagnosi push iPhone |
| P2 | I7 Avvio (= Q11), I12 Memoria/batteria | ramo V2.0: `perf/q11-avvio` | misura di base |
| P2 | I13 VoiceOver | `fix/i13-voiceover` | collaudo iPhone |
| P2 | I14 Regressione WebKit | `test/i14-webkit-regressione` | nessuna |
| P2 | I11 Declarative Web Push | solo valutazione scritta, nessuna PR di codice | diagnosi Q14 |

## Criteri di accettazione e collaudi

| Voce | Criterio di accettazione | Test automatico | Collaudo su iPhone fisico |
|---|---|---|---|
| I1 | Una foto da fotocamera, libreria e file HEIC/HEIF viene salvata come JPEG leggibile con orientamento corretto; se la decodifica fallisce l'utente vede un errore chiaro e non perde la scelta; nessuna foto valida viene scartata | Estendere `qa-personal-upload-prepare`: decodifica fallita → messaggio, file originale non modificato | Scatto, libreria, HEIC, Live Photo, foto molto grande |
| I2 | Dopo kill o sospensione, la riapertura ripristina la bozza dell'editor per lo stesso account; cambio account → nessun ripristino; salvataggio → bozza rimossa | Come Q8 | Compilare, passare a un'altra app, kill, riaprire |
| I3 | Come Q9/Q10: stessa chiave, un solo documento, ripresa dopo sospensione | Come Q9/Q10 | Upload, blocco schermo o altra app a metà, riapertura |
| I4 | Nessuna perdita di dati locali con quota piena o storage svuotato: l'utente è avvisato e i dati non ancora sincronizzati non vengono sovrascritti; esito di `persist()` registrato senza dati personali | Estendere `qa-offline-store-browser` e `qa-store-cas-browser` con errore di quota simulato | PWA installata, uso offline, riavvio, giorni di inattività |
| I5 | Dopo sfondo, kill e riapertura l'autista resta autenticato entro la validità della sessione o vede un login chiaro, senza perdita di dati locali; nessuna credenziale in chiaro | Estendere `driver-session-vault.test` e `qa-driver-resume-guard` | Safari e PWA installata, sfondo breve e lungo, kill, rete assente |
| I6 | Come Q13: nessun ricaricamento con editor o upload aperti; cache vecchie rimosse | Come Q13 | Aggiornamento con editor aperto, PWA installata |
| I7, I12 | Tempo di avvio e consumo misurati prima e dopo; nessun peggioramento; nessun caricamento inutile in sfondo | Come Q11 | Avvio a freddo e da sfondo, uso prolungato |
| I8 | Campi e pulsanti principali mai coperti da tastiera, notch, Dynamic Island e barra di navigazione, in verticale e in orizzontale, con caratteri ingranditi | Test WebKit con viewport iPhone (360-430 px) e controllo di `safe-area-inset` | Login, editor viaggio, upload, tariffe |
| I9 | Un PDF si condivide o si salva da PWA installata con nome corretto; l'annullamento non produce errori; il ripiego sul download funziona | Estendere i test PDF esistenti (`qa-monthly-pdf-single-page`, `report-export`) | Condivisione, salvataggio in File, apertura |
| I10 | Il contatore sull'icona riflette le scadenze, si azzera correttamente, non appare dove non supportato, nessuna modifica alle iscrizioni o alle chiavi VAPID | Test di dominio con `shared/expiry-summary-cache.mjs` e un doppio di `setAppBadge` | PWA installata con permesso notifiche |
| I11 | Documento di valutazione con compatibilità, rischi, effetto su VAPID e iscrizioni esistenti; nessun codice | n/a | Prova su iPhone dopo la diagnosi |
| I13 | Tutte le azioni principali raggiungibili e annunciate correttamente con VoiceOver; ordine di focus coerente; stati di sincronizzazione annunciati | Test statico su etichette e ruoli, estendendo `qa-accessibility-contrast` | Giro completo con VoiceOver |
| I14 | Un sottoinsieme definito di test browser gira anche su WebKit nella CI esistente; limite dichiarato nei risultati | Estendere i test browser con `LTS_BROWSER_ENGINE=webkit` | Verifica su PWA installata |

## Cosa non è incluso

- Nessuna implementazione, migrazione, deploy o modifica a `.mcp.json`, `.claude/`, `.codex/`, guardie, hook o workflow.
- Nessuna voce è dichiarata superata. In particolare, la prova automatica su WebKit non dimostra il comportamento di Safari su iPhone né l'effettiva consegna push Apple.
- La compatibilità del formato dichiarativo del Web Push (I11) va confermata sulla documentazione WebKit ufficiale prima di qualsiasi decisione.
