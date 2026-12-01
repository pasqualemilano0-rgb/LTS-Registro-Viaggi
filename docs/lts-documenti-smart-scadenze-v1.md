# LTS Documenti Personali – Smart Scadenze V1.0

Relazione tecnica e risultati dei collaudi. Stato: **candidato**, nessun merge, deploy, migrazione o attivazione eseguiti.

## 1. Obiettivo e perimetro

Estensione della sezione esistente **«I miei documenti → Documenti personali»** (non una nuova sezione) con:

- schede documento con scadenza: **più patenti** con categorie (AM…DE) e scadenza per categoria (campo 11), **CQC** (merci/persone), **carta tachigrafica**, **ADR** (base, cisterne, classe 1, classe 7) e **documenti personalizzati**;
- numero documento, data di rilascio, data di scadenza, note, allegati **fronte/retro o PDF unico**;
- giorni residui calcolati automaticamente e indicatori **verde / arancione / rosso**;
- avvisi a **90, 60, 30, 15, 7, 1 giorno e alla scadenza**, preavvisi personalizzabili per documento;
- **centro notifiche**, **riepilogo nella dashboard**, **rinnovo** con aggiornamento della scadenza;
- **notifiche push PWA** anche ad app chiusa sui dispositivi compatibili, senza dati personali nel testo.

## 2. Analisi dell'architettura esistente e riuso

| Infrastruttura esistente | Riuso in Smart Scadenze |
| --- | --- |
| Edge Function `lts-driver-documents` (JWT + sessione viva + ruolo autista, origine, rate limit PostgreSQL, interruttore `LTS_DRIVER_DOCS_ENABLED`) | Nuove azioni nello **stesso endpoint**, dopo lo **stesso controllo**; nessun nuovo endpoint lato browser, nessuna modifica CSP |
| Tabella `lts_driver_personal_documents` + bucket privato `lts-driver-personal-private` (verifica magic bytes, SHA-256, cestino, quota 100) | Gli allegati fronte/retro **sono** file di questo archivio: nessun secondo storage, nessun nuovo bucket |
| Pagina `documenti/` e `viaggi/documenti/`, `frame-loader`, `frame-guard` | Stessa pagina: il pannello «Personali» ha tre viste — Scadenze, Notifiche, Archivio file (l'archivio esistente è invariato) |
| `push-client.mjs` (rilevamento ambiente iOS/Android, chiave applicativa) e `push-worker.js` (testo fisso, nessun URL dal payload) | Riutilizzati: nuovo tipo `doc_expiry` con testo fisso; stesso Service Worker e stesso scope |
| Modello sicurezza Supabase: RLS deny-by-default, nessuna policy, nessun grant ad `anon`/`authenticated` | Applicato identico alle cinque nuove tabelle |
| `lts_auth_take_attempt` (rate limit persistente) | Limiti: modifiche schede 60/15 min, registrazione push 30/15 min, prova push 5/15 min |

## 3. Modello dati (migrazione `20261201100000_driver_document_expiry.sql`, additiva)

- `lts_driver_document_records`: scheda documento dell'autista. Tipo immutabile, versione con compare-and-swap, contatore rinnovi, `effective_expires_on` = scadenza più vicina fra documento e categorie (calcolata dal trigger). Allegati vincolati a file **attivi dello stesso proprietario** (trigger). Limite 50 schede attive per autista, senza race (advisory lock). Mai cancellazione fisica: cestino e ripristino.
- `lts_driver_document_record_events`: audit (creazione, modifica, rinnovo, cestino, ripristino) con scadenza precedente e nuova.
- `lts_driver_expiry_notifications`: centro notifiche. **Vincolo unico (scheda, scadenza, gradino)**. Scritto **solo** dalla funzione `lts_driver_expiry_generate`; il backend può aggiornare solo `read_at` e `pushed_at` (grant per colonna).
- `lts_driver_push_subscriptions`: registrazione push per dispositivo (hash endpoint univoco, massimo 10 per autista).
- `lts_driver_push_receipts`: una ricevuta per dispositivo e giorno locale con claim, lease di 2 minuti e massimo 3 tentativi.

Rollback: `supabase/rollback/20261201100000_driver_document_expiry.down.sql` **rifiuta** l'esecuzione se esiste anche una sola scheda (nessuna perdita di dati); gli allegati, essendo nell'archivio preesistente, non vengono toccati.

## 4. Regole di scadenza (`shared/document-expiry.mjs`)

Modulo puro, **identico byte per byte** nel browser e nelle due Edge Function (verificato dai test).

- Date di calendario `AAAA-MM-GG` rigorose (29 febbraio, mesi di 30 giorni); giorni residui in aritmetica UTC: **il cambio dell'ora legale non sposta il conteggio**. Il «giorno corrente» è quello di **Europe/Rome**.
- Colori: **verde** oltre 90 giorni; **arancione** 31–90 giorni (dal primo preavviso); **rosso** entro 30 giorni, oggi o scaduto; grigio «senza scadenza» solo per i documenti personalizzati. Il colore è sempre accompagnato da testo e `aria-label`.
- Gradino di avviso = il più piccolo preavviso ≥ giorni residui; scaduto ⇒ «alla scadenza» (0). Dopo un fermo dello scheduler si crea **solo il gradino corrente**, non un'ondata di avvisi arretrati. Lo 0 è sempre incluso; preavvisi personalizzati 0–365, massimo 10.
- Rinnovo: valido solo se la nuova scadenza effettiva è **successiva** a quella attuale; il ciclo precedente viene archiviato (avvisi segnati come letti) e ne parte uno nuovo.

## 5. Notifiche e prevenzione dei duplicati

1. **Centro notifiche** (sempre disponibile, anche senza push): gli avvisi sono generati all'apertura della sezione e dallo scheduler. Vincolo unico in database: lo stesso avviso non può esistere due volte, anche con esecuzioni concorrenti.
2. **Push «digest»**: al massimo **una notifica per dispositivo al giorno**, solo fra le 08:00 e le 21:00 locali; ricevuta con claim/lease, 3 tentativi, `Topic` stabile verso il servizio push e `tag` stabile sul dispositivo (le copie si sostituiscono). Avvisi marcati `pushed_at` dopo la consegna al servizio.
3. Nessuna notifica per documenti rinnovati, nel cestino o di account disabilitati.
4. Limite dichiarato: se il servizio push accetta il messaggio ma la risposta si perde, è possibile **al più** una ripetizione; l'esatta-una-volta fra sistemi indipendenti non è garantibile.

**Testo push fisso**: titolo «LTS · Scadenze documenti», corpo «Hai documenti personali con scadenze da controllare. Apri LTS per i dettagli.». Il payload cifrato contiene solo `{"kind":"doc_expiry","date":"AAAA-MM-GG"}`: **mai** tipo, numero, nome o date del documento. Il Service Worker ignora qualsiasi altro campo. Il tocco apre «Documenti personali → Scadenze».

## 6. Push PWA ad app chiusa

- Web Push standard (RFC 8291 cifratura `aes128gcm`, RFC 8292 VAPID ES256) implementato con **sola WebCrypto** (`web-push.mjs`), senza dipendenze esterne. Endpoint ammessi solo HTTPS dei servizi push noti (Google, Apple, Mozilla, Microsoft), redirect rifiutati (nessun SSRF).
- Scheduler: Edge Function **`lts-document-expiry-dispatch`** chiamata da **pg_cron + pg_net** (inclusi nel piano Supabase, nessun costo) due volte al giorno; autenticazione con header segreto confrontato a tempo costante, richieste dal browser rifiutate, nessun CORS; risposta con soli contatori.
- **Coesistenza con i promemoria viaggi**: un browser ha una sola registrazione push per Service Worker. Se il dispositivo ha già una registrazione con un'altra chiave, l'app **non la modifica** (i promemoria esistenti restano intatti) e lo spiega; il centro notifiche resta attivo. «Disattiva» rimuove solo la registrazione lato server, mai quella del browser. Per un'unica registrazione si raccomanda di configurare come segreti Edge la **stessa coppia VAPID** già in uso per i promemoria (operazione del titolare, nessuna rigenerazione di chiavi).
- Dispositivo condiviso: la registrazione segue l'ultimo account che ha attivato le notifiche; un autista non riceve mai avvisi di un altro.
- iPhone: iOS 16.4+ con LTS aggiunta alla schermata Home. App Android (WebView `LTSAndroid`): push non disponibile nella WebView; centro notifiche e dashboard funzionano e l'utente è indirizzato a Chrome/PWA.

## 7. Sicurezza e privacy

- Isolamento per utente: ogni query del backend è filtrata per `owner_id` (verificato da un test statico su tutte le query); l'ID di un altro autista si comporta come inesistente (404, nessun oracolo IDOR). Amministratori: 403, come per l'archivio.
- Database: RLS attiva, **nessuna policy**, nessun grant a client; avvisi scrivibili solo dalla funzione di generazione; nessuna cancellazione fisica di schede.
- Allegati: stesso bucket privato, stessi controlli di contenuto, download solo tramite Edge Function con audit; un allegato può essere collegato solo se attivo e del proprietario (trigger in database).
- UI: solo `textContent` (nessun `innerHTML`); il numero documento non compare mai nelle notifiche.
- Nessun nuovo origine di rete, nessuna modifica CSP, nessun segreto nel repository (VAPID e segreto di dispatch solo come segreti Edge / Vault).

## 8. Sincronizzazione, offline e Android

- Il server è la fonte di verità; aggiornamento all'apertura, al ritorno in primo piano e ogni 60 secondi; conflitti tra dispositivi risolti con **compare-and-swap sulla versione** (il dispositivo obsoleto riceve «modificato su un altro dispositivo» e non sovrascrive).
- Le pagine dei documenti restano online-only (scelta di sicurezza invariata). Per la **modalità offline** la dashboard usa un **riepilogo minimo** salvato sul dispositivo: solo tipo di documento e data di scadenza effettiva, legato all'account, scartato dopo 45 giorni e cancellato al blocco/cambio account. I giorni residui vengono ricalcolati offline. Moduli necessari in precache del Service Worker (cache `20261201-doc-expiry-v1`).
- Interfaccia mobile-first: nessuno scorrimento orizzontale a 360 px, controlli da 40–44 px, fotocamera per l'acquisizione dell'allegato.

## 9. Attivazione (solo titolare, dopo approvazione)

1. Backup secondo `docs/security/backup-disaster-recovery.md`.
2. Applicare la migrazione `20261201100000_driver_document_expiry.sql` (prima su QA).
3. Distribuire `lts-driver-documents` (nuovi file `expiry-handler.mjs`, `document-expiry.mjs`, `web-push.mjs`). Senza segreti VAPID il centro notifiche e la dashboard funzionano già; il push resta disattivato.
4. Facoltativo, per il push: segreti Edge `LTS_PUSH_PUBLIC_KEY`, `LTS_PUSH_PRIVATE_JWK`, `LTS_PUSH_SUBJECT`, `LTS_EXPIRY_DISPATCH_SECRET` (≥ 32 caratteri); distribuire `lts-document-expiry-dispatch` con verifica JWT disattivata; creare i due segreti Vault ed eseguire `supabase/activation/document-expiry-cron.sql`.
5. Disattivazione immediata dello scheduler: `supabase/activation/document-expiry-cron.down.sql`. Disattivazione dell'intera sezione: interruttore esistente `LTS_DRIVER_DOCS_ENABLED`.

Costi: nessun nuovo servizio a pagamento, nessun nuovo ambiente; 2 invocazioni Edge al giorno più le richieste degli utenti, entro il piano gratuito.

## 10. Risultati dei collaudi

| Area | Collaudo | Esito |
| --- | --- | --- |
| Regressione | `node --test tests/*.test.mjs` (intera suite, 807 test) | **superato** |
| Funzionale, date, notifiche, sicurezza, sync | `tests/qa-document-expiry.test.mjs` (32 test: date/DST/anni bisestili, colori, gradini, preavvisi, validazione, rinnovo, CRUD per proprietario, IDOR, CAS, quota, centro notifiche, dedup, push RFC 8291/8292 decifrato in modo indipendente, firma VAPID, allowlist endpoint, dispatcher con orari di quiete/tentativi/410, Service Worker, cache offline, contratti migrazione) | **superato** |
| Gate di sicurezza Edge reale | `tests/qa-driver-personal-documents.test.mjs` (19 test, incluso nuovo test: admin/sessione revocata/token non valido/origine estranea/interruttore spento) | **superato** |
| Database reale | `scripts/qa-document-expiry-postgres-isolated.sh` su PostgreSQL 16 locale isolato (vincoli, proprietà allegati, dedup, rinnovo, CAS, ricevute, quota concorrente, privilegi, rollback protetto) | **superato** |
| Browser Smart Scadenze | `tests/qa-document-expiry-browser.mjs` (Chromium, Pixel 7, 13 scenari: patente multi-categoria con fronte/retro, CQC/tachigrafo/ADR/personalizzato, indicatori, errori, centro notifiche, rinnovo, secondo dispositivo, conflitto, cestino, riepilogo offline, 360 px, WebView Android, background) | **superato** |
| Regressione browser | 13 suite Chromium della CI (registro, offline/Service Worker, IndexedDB, documenti, archivio personale, frame guard, dispositivo, PDF, report, Control Center, CNT, PWA admin) | **superato** |
| Verifiche AGENTS.md | `node --check` di tutti i moduli, 37 test Python, `cloudflare-governance-check` (nessun rilievo) | **superato** |
| Browser WebKit/Safari | non disponibile nel container | **non eseguito** |
| Card dashboard in browser | coperta da test statici e unitari (regole e cache), non da un test browser dedicato | **non eseguito** |
| Consegna push reale ad app chiusa | richiede dispositivo fisico, servizio push e chiavi VAPID di produzione | **non eseguito** |
| Migrazione su Supabase QA/produzione, deploy Edge, cron | richiedono autorizzazione del titolare | **non eseguito** |
