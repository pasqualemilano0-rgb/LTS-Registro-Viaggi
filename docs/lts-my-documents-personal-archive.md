# «I miei documenti» — archivio personale dell'autista

Stato al **2026-11-30**. Nessun dato reale, credenziale o segreto in questo documento.

## 1. Perché la sezione non risultava attiva

| Causa | Dove | Effetto |
|---|---|---|
| La voce **I MIEI DOCUMENTI** del profilo compariva solo se l'elenco cedolini rispondeva 200 | `app.mjs` (`showAuthorizedDocuments`) | con il pilot in allowlist, nessun autista vedeva la voce; con `driver_a` scaduto il 2026-11-26 nemmeno MILANO PASQUALE |
| Allowlist pilot `driver_a` scaduta (vincolo 7 giorni) | DB produzione | elenco cedolini → 403 |
| `PAYROLL_PILOT_LIST_ONLY` / `LTS_PAYROLL_DRIVER_PDF_ACCESS` non impostata | Edge `lts-payroll` | conferma/download cedolini chiusi (voluto, fail-closed) |
| L'archivio personale (caricamento, rinomina, eliminazione) **non esisteva** in nessun branch o PR; il design approvato vietava l'upload all'autista | `docs/feature-documenti-paghe-handoff-20261118.md` | funzioni richieste assenti |
| Nel repo privato RC4 (4F/4G) la sezione documenti è importata gated, senza endpoint e senza link admin | `LTS` `progetto-web-completo/docs-internal/rc4-4f-documents-gate.md` | coerente con il pubblico, nessuna divergenza da correggere |

## 2. Cosa è stato realizzato

- **Separazione netta.** I **documenti aziendali** (cedolini/CU/altri, pubblicati dall'admin con MFA: autorizzazione amministrativa esplicita e legittima, invariata) restano nel modulo `lts-payroll`. I **documenti personali** stanno in un modulo nuovo e indipendente:
  - DB: `lts_driver_personal_documents` + `lts_driver_personal_document_events` (migrazione `20261130120000`);
  - Storage: bucket privato `lts-driver-personal-private` (8 MB; PDF, JPG, PNG);
  - Edge: `supabase/functions/lts-driver-documents` (`verify_jwt=true`, `getUser`, sessione server viva, ruolo `driver`).
- **Admin escluso.** Qualsiasi sessione non `driver` riceve 403. Non esiste un percorso admin, né policy RLS, né grant client.
- **Funzioni per l'autista:** caricamento (verifica dei byte reali: firma PDF/JPEG/PNG, estensione coerente, validatore PDF conservativo), elenco per cartella, anteprima (PDF in iframe sandbox, immagini in `<img>` da blob in memoria), download, rinomina e spostamento di cartella, eliminazione con conferma → **cestino** con ripristino.
- **Nessuna perdita di dati:**
  - la cancellazione fisica è vietata dal trigger (anche al proprietario della tabella) e manca il grant `DELETE` al `service_role`;
  - lo Storage usa `upsert:false`;
  - identità, byte, hash e proprietario sono immutabili;
  - i duplicati attivi sono bloccati da un indice univoco.
- **Sincronizzazione fra dispositivi.** Il server è l'unica fonte di verità. Ogni modifica avanza `version` di 1 (compare-and-swap): un dispositivo con dati vecchi riceve 409 «modificato su un altro dispositivo» e non sovrascrive. L'elenco si ricarica al ritorno in primo piano e ogni 60 s.
- **Persistenza** dopo logout, aggiornamento o reinstallazione della PWA: nessun dato nel browser (né cache, né storage); tutto è lato server.
- **Android:** layout mobile-first, controlli da 44 px, nessun overflow orizzontale, elenco cancellato in background, stato di caricamento e messaggi d'errore (rete assente, timeout, file non valido, limite 100 documenti).
- **Profilo:** quando l'archivio è configurato, ogni autista verificato vede **I MIEI DOCUMENTI**. Il badge cedolini e il relativo controllo server restano invariati. Se il server nega il pilot cedolini (403), la pagina apre direttamente i **Personali** invece di mostrare un errore.
- **Backup:** `scripts/payroll-backup.mjs backup --include-personal` (opt-in esplicito del titolare, cifrato AES-256-GCM, verifica SHA-256 di ogni file, cestino compreso).

## 3. Stato nel QA esistente (LTS-Booking-Auth-QA)

| Elemento | Stato |
|---|---|
| Migrazione `driver_personal_documents_20261130` | **applicata** |
| Bucket `lts-driver-personal-private` | creato, privato |
| Edge `lts-driver-documents` | **attiva**, V2, `verify_jwt=true`. È la build QA prodotta da `scripts/build-qa-driver-documents.mjs`: identica al sorgente tranne la sola riga dell'interruttore, forzato su «acceso», perché il secret QA `LTS_DRIVER_DOCS_ENABLED` non è stato impostato. Un test verifica che cambi esattamente una riga |
| Collaudatore `lts-qa-collaudo-runner` | QA-only, `verify_jwt=true` + token monouso (solo l'hash in `lts_qa_runner_tokens`), avviato via `pg_net`; rifiuta di girare fuori dal QA |
| `LTS_DRIVER_DOCS_ALLOWED_ORIGIN` | non impostato → default GitHub Pages |
| Build frontend QA (`scripts/prepare-documents-qa.mjs`) | aggiunge `personalDocumentsEndpoint` QA; il deploy del Worker QA (Cloudflare) non è eseguibile da questa sessione |

Per completare l'attivazione nel QA bastano due valori nella dashboard Supabase del QA (Edge Functions → Secrets): `LTS_DRIVER_DOCS_ENABLED=yes` e `LTS_DRIVER_DOCS_ALLOWED_ORIGIN=https://lts-test-pr205.pasqualemilano0.workers.dev`.

## 4. Attivazione in produzione (dopo autorizzazione)

1. Backup: `node scripts/payroll-backup.mjs backup --out ~/LTS-backup/AAAAMMGG.ltsbak`, poi `verify`.
2. Applicare `supabase/migrations/20261130120000_driver_personal_documents.sql` (crea solo oggetti nuovi).
3. `supabase functions deploy lts-driver-documents --project-ref otrqynkscpbeyuvdlgpg` (**senza** `--no-verify-jwt`).
4. `supabase secrets set --project-ref otrqynkscpbeyuvdlgpg LTS_DRIVER_DOCS_ENABLED=yes`. L'origine di default è già GitHub Pages.
5. Aggiungere a `runtime-config.mjs` di produzione: `"personalDocumentsEndpoint": "https://otrqynkscpbeyuvdlgpg.supabase.co/functions/v1/lts-driver-documents"` (piccola PR separata, dopo il punto 4).
6. Collaudo dal telefono dell'autista: caricamento, apertura, rinomina, cestino/ripristino, secondo dispositivo, logout/login.

## 5. Rollback

| Livello | Procedura | Dati |
|---|---|---|
| Interfaccia | rimuovere `personalDocumentsEndpoint` da `runtime-config.mjs` | intatti |
| Servizio | `supabase secrets unset LTS_DRIVER_DOCS_ENABLED` → 503 immediato | intatti |
| Edge | eliminare o ridistribuire la funzione `lts-driver-documents` | intatti |
| Database | `supabase/rollback/20261130120000_driver_personal_documents.down.sql`: **si rifiuta di eseguire se esiste anche un solo documento o file** (prima esportare con `--include-personal`) | protetti |

Provato nel QA: rollback eseguito con archivio vuoto (tabelle eliminate, poi ripristinate dalla transazione) e rifiutato con documenti presenti.

## 6. Esiti del collaudo

| Prova | Esito |
|---|---|
| Suite Node completa | 666/666 |
| Handler reale `lts-driver-documents` (VM, Supabase sintetico con gli stessi vincoli) | 14/14; mutazioni rilevate: filtro proprietario (lista e lettura), blocco admin, CAS di versione |
| Browser Chromium Android Pixel 7, due dispositivi + reinstallazione | 13/13 |
| Browser cedolini (regressione) | 11/11 |
| DB reale QA, transazione annullata, identità sintetiche | **31/31**; impronta QA prima = dopo (`902b1d6b…`) |
| Sonda HTTP anonima del QA (GitHub Actions) | vedi CI della PR |
| **Collaudo autenticato reale nel QA** (login con password, sessioni vive, MFA TOTP admin aal2, Storage reale) | **51/51**: fase company 21/21, fase personal 30/30. Prima esecuzione interrotta a 34/34 verdi dal limite Supabase sulle chiamate annidate, poi divisa in due fasi. Identità sintetiche rimosse; QA riportato a 4 utenti |
| Telefono Android fisico / PWA installata | **NOT RUN**: nessun dispositivo collegato |

## 7. Attivazione completa per tutti gli autisti (2026-11-30)

Decisione del titolare: servizio documenti **attivo per tutti gli autisti**. Sostituisce la precedente limitazione a MILANO PASQUALE.

**Interruttori nel database.** La tabella `public.lts_release_flags` (migrazione `20261130160000`) è scritta solo dal proprietario del database via SQL; il `service_role` può soltanto leggerla. Una riga nella tabella prevale sulla variabile d'ambiente; se la tabella non è leggibile, tutto resta spento.

| Flag | Valore | Effetto |
|---|---|---|
| `LTS_DRIVER_DOCS_ENABLED` | `yes` | archivio personale attivo |
| `LTS_PAYROLL_ENABLED` | `yes` | conferma e apertura PDF dei cedolini per gli autisti |
| `LTS_PAYROLL_AUDIENCE` | `all-drivers` | ogni autista abilitato, senza allowlist; l'admin con MFA può pubblicare a qualsiasi autista attivo. Default `pilot`: comportamento precedente |

**Invariato in ogni modalità:**
- JWT e sessione viva, MFA obbligatoria per l'admin;
- ogni autista vede solo i propri documenti pubblicati;
- conferma obbligatoria prima del PDF di un cedolino;
- revoca, audit;
- l'admin resta escluso dall'archivio personale.

**Collaudo reale nel QA** (codice di produzione, autisti fuori allowlist): fase `all-drivers` **22/22**, fase `personal` **30/30**.

**Spegnimento immediato** (SQL, senza redeploy):
```sql
update public.lts_release_flags set value='no', updated_at=now()
 where name in ('LTS_DRIVER_DOCS_ENABLED','LTS_PAYROLL_ENABLED');
update public.lts_release_flags set value='pilot', updated_at=now() where name='LTS_PAYROLL_AUDIENCE';
```
