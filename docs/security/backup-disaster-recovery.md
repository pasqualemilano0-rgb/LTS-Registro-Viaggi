# LTS Backup & Disaster Recovery V1.0

Procedure di backup, verifica, ripristino e rollback di LTS Registro Viaggi. Strumento: `scripts/lts-dr-backup.mjs` (Node.js, nessuna dipendenza esterna). Collaudo sintetico: `tests/qa-dr-restore-drill.mjs` e `tests/qa-dr-backup.test.mjs`, eseguiti dal job CI `backup-restore-drill-isolated`.

Documento pubblico e sanificato: nessun identificativo di progetto, account, risorsa o persona. Esiti dettagliati, inventari e ricevute vanno solo nel repository privato `LTS` (`docs/security/backup-dr/`).

## 1. Stato al 1 dicembre 2026

| Controllo | Esito | Evidenza / motivo |
|---|---|---|
| Strumento di backup completo (DB, Auth, Storage, Edge Functions, Cloudflare, repository) | PASS | Implementato; collaudato su dati sintetici |
| Cifratura autenticata AES-256-GCM, SHA-256 per componente, manifest con HMAC | PASS | Test unitari e collaudo: alterazioni, troncamenti, scambi di componenti e chiavi errate rifiutati |
| Ripristino isolato di database, Auth e Storage con dati sintetici | PASS | Schema reale (migrazioni del repository) su PostgreSQL locale; righe, checksum, RLS e policy identici; hash dei documenti verificati |
| Simulazione errori e interruzioni (rete, sorgente alterata, DB irraggiungibile, SIGKILL) | PASS | Nessun backup parziale dichiarato valido; copie precedenti intatte |
| Rotazione 7 giornalieri + 4 settimanali | PASS (solo proposta) | Nessuna cancellazione: lo spostamento delle copie scadute richiede un ticket |
| Registro degli esiti e segnalazione errori | PASS | `lts-dr-register.jsonl` sanificato; comando `status` con exit code 3 |
| Primo backup reale di produzione | BLOCKED | Richiede le credenziali del titolare su un dispositivo autorizzato (non disponibili, e non devono esserlo, nelle sessioni degli agenti) |
| Collaudo di ripristino su un backup reale | BLOCKED | Dipende dal primo backup reale |
| Automazione giornaliera e collaudo mensile | NON ATTIVA | Attivazione solo su autorizzazione del titolare (sezione 9) |

**Il backup di produzione non è dichiarato operativo** finché il primo backup reale non è stato creato, verificato e ripristinato in un database isolato, con esito registrato.

## 2. Analisi preliminare e riuso

| Sistema esistente | Copertura | Uso in V1.0 |
|---|---|---|
| `scripts/payroll-backup.mjs` | Solo documenti (cedolini, archivio personale) | Riusati formato AES-256-GCM, controllo "mai dentro un repository Git" e verifica hash dei PDF; resta valido per copie mirate dei documenti |
| `docs/f52-production-backup.md` | Procedura manuale | Sostituita operativamente da questo documento; i suoi vincoli restano validi |
| `scripts/cloudflare-export-sanitize.mjs`, `docs/security/cloudflare-rollback.md` | Configurazione Cloudflare | Riusati: l'export sanificato è un componente del backup |
| `scripts/cloudflare-governance-check.mjs` | Costi e deriva | Da eseguire prima e dopo ogni intervento |
| Backup locale dell'app (registro personale, `shared/android-backup*.mjs`) | Dati sul dispositivo dell'autista | Invariato; complementare |
| Rami Git di backup, cartella Drive privata "LTS Registro Viaggi" | Sorgenti e firma Android | Invariati; la cartella Drive è la destinazione privata secondaria già autorizzata |
| Backup automatici Supabase | Il piano gratuito non offre backup scaricabili né PITR; i dump non includono i file Storage | Non attivare upgrade: si usa `pg_dump` + API Storage, senza costi |

Nessuna nuova infrastruttura, nessun servizio a pagamento, nessuna dipendenza da Strix, nessuna riattivazione CircleCI.

## 3. Perimetro del backup completo

| Requisito | Componente | Contenuto |
|---|---|---|
| Database Supabase, viaggi, clienti, tariffe, note | `db/schema-app.sql`, `db/data.sql` | Tutti gli schemi applicativi (`public`, `lts_internal`, storico migrazioni, ...): tabelle, RLS, policy, grant, funzioni, trigger, archivi per account, tariffe, clienti condivisi, note |
| Autenticazione e account autisti | `db/data.sql` (schema `auth`) | Utenti, identità, hash delle password, fattori MFA, ruoli e accessi LTS. Esclusi di proposito sessioni e refresh token: dopo un ripristino gli utenti rientrano con le proprie credenziali |
| Documenti Storage | `storage/objects.jsonl`, `storage/index.json` | Ogni oggetto di ogni bucket, verificato contro dimensione ed ETag/MD5 della sorgente; SHA-256 registrato |
| Policy applicative su tabelle gestite | `db/managed-policies.sql` | Ad esempio la policy dei messaggi realtime privati |
| Riferimento schemi gestiti | `db/schema-managed.sql` | `auth`, `storage`, `realtime`, per ripristini isolati su PostgreSQL semplice |
| Inventario di controllo | `db/inventory.json` | Per tabella: righe, MD5 delle righe ordinate, RLS, numero di policy |
| Edge Functions | `supabase/edge-functions.jsonl` | Corpo distribuito e impostazioni (versione, `verify_jwt`) di ogni funzione attiva |
| Configurazione Edge Functions | `supabase/secret-names.json` | Solo i **nomi** dei secret, mai i valori |
| Configurazioni Cloudflare | `cloudflare/config.json` | Export in sola lettura sanificato (Worker, cron, binding per nome e tipo, KV, zone) |
| Repository e configurazioni applicative | `repos/<nome>.bundle` | `git bundle --all` di ogni repository indicato (pubblico e privato) |

## 4. Standard operativi

- **Frequenza**: backup giornaliero (`--kind daily`), più un backup preventivo (`--kind pre-release --reason <ticket>`) prima di ogni migrazione, deploy di Edge Function o modifica che può toccare i dati.
- **Conservazione** (schema GFS): l'ultimo backup di ciascuno dei 7 giorni più recenti e l'ultimo di ciascuna delle 4 settimane ISO più recenti (in totale 7-11 copie, circa 30 giorni). Contare i giorni con un backup, non i giorni di calendario: una settimana di errori non fa scadere le copie buone. I backup `pre-release` e `manual` non ruotano; dopo 90 giorni vengono segnalati per revisione (proposta F52 della PR #233).
- **Cifratura**: AES-256-GCM per componente, chiave derivata con HKDF-SHA256 e legata a identificativo del backup e nome del componente (dati autenticati aggiuntivi); chiave principale di 32 byte casuali in un file separato. In alternativa una passphrase (scrypt).
- **Integrità**: SHA-256 di ogni cifrato e di ogni contenuto in chiaro, manifest autenticato con HMAC-SHA256; verifica completa subito dopo la scrittura, prima di dichiarare il backup.
- **Atomicità**: scrittura in `.partial-<id>`, rinomina solo dopo la verifica. Un'esecuzione interrotta lascia solo una cartella `.partial-` senza manifest, che nessun comando considera un backup.
- **Collaudo di ripristino**: mensile (comando `drill`) su un database PostgreSQL locale e vuoto; mai in produzione.
- **Registro**: ogni comando aggiunge una riga sanificata a `<root>/lts-dr-register.jsonl` (data, azione, esito PASS/FAIL, codice errore, durata); `status` segnala backup più vecchi di 26 ore, ultimo tentativo fallito o collaudo più vecchio di 35 giorni.

## 5. Sicurezza

1. **Destinazioni private autorizzate**: cartella cifrata sul computer dell'operatore autorizzato (destinazione primaria) e, come seconda copia, la cartella privata Drive "LTS Registro Viaggi" già in uso. Mai GitHub, chat, e-mail, log di CI o cartelle condivise. Lo strumento rifiuta di scrivere backup, chiavi o ripristini dentro un repository Git.
2. **Chiavi separate**: il file chiave sta fuori dalla cartella dei backup (lo strumento lo verifica), con permessi 600, e se ne conserva una copia offline (gestore di password o supporto rimovibile custodito dal titolare). Mai nella stessa cartella Drive dei backup. Senza chiave i backup sono irrecuperabili: verificarne la copia a ogni collaudo mensile.
3. **Credenziali solo da variabili d'ambiente**, mai su file o riga di comando: `LTS_DR_DB_URL` (stringa di connessione del database, dal Dashboard), `LTS_DR_SUPABASE_URL` e `LTS_DR_SERVICE_KEY` (lettura Storage), `LTS_DR_PROJECT_REF` e `LTS_DR_ACCESS_TOKEN` (Management API, lettura Edge Functions), `LTS_DR_KEY_FILE`. La password del database passa a `pg_dump` tramite variabile d'ambiente, non come argomento visibile nei processi.
4. **Sola lettura** verso tutte le sorgenti. L'unica scrittura possibile è `restore-storage` verso un progetto **non** produttivo, con ticket obbligatorio, senza mai sovrascrivere contenuti diversi.
5. **Protezione del ripristino**: `restore-db` rifiuta il database di origine e qualunque altro database sullo stesso server, rifiuta destinazioni non vuote e, senza `--allow-remote-target --ticket`, qualunque host non locale.
6. **Copie**: file e cartelle con permessi 600/700; contengono dati personali (anche hash di password e documenti): accesso limitato al titolare e all'incaricato del backup.

## 6. Procedura di backup

Prerequisiti sul dispositivo autorizzato: Node.js 20 o successivo, client PostgreSQL con versione principale almeno pari a quella del server (oggi 17; lo strumento lo verifica), Git, cloni completi dei repository.

```bash
# Una sola volta: chiave fuori dai backup e fuori da Git
node scripts/lts-dr-backup.mjs keygen --out ~/lts-chiavi/lts-dr.key

# Export Cloudflare in sola lettura (Code Mode, docs/security/cloudflare-rollback.md §2), salvato fuori da Git
# Variabili lette dal gestore di password, non digitate nella shell né salvate in file
export LTS_DR_KEY_FILE=~/lts-chiavi/lts-dr.key
node scripts/lts-dr-backup.mjs backup --root ~/lts-backup --kind daily \
  --cloudflare-export ~/lts-export/cloudflare-AAAA-MM-GG.json \
  --repo ~/src/LTS-Registro-Viaggi --repo ~/src/LTS
node scripts/lts-dr-backup.mjs status --root ~/lts-backup
```

Backup preventivo prima di un aggiornamento critico: stesso comando con `--kind pre-release --reason "<ticket o release>"`. Il rilascio procede solo se l'esito è PASS.

Copia secondaria: caricare la cartella del backup (non la chiave) nella cartella Drive privata e verificare che la condivisione resti privata.

## 7. Procedure di ripristino

Ogni ripristino parte dalla verifica: `node scripts/lts-dr-backup.mjs verify --backup ~/lts-backup/<id>` (esito PASS obbligatorio).

| Scenario | Procedura |
|---|---|
| Consultare o recuperare dati puntuali (viaggi, note, tariffe, un documento) | `restore --backup <id> --out <cartella vuota>`, oppure `restore-db` in un PostgreSQL locale vuoto con `--with-managed-schema --precreate-roles`; estrarre solo le righe necessarie e reintegrarle con le funzioni applicative o con una migrazione revisionata. Mai sovrascrivere tabelle di produzione |
| Perdita del progetto Supabase | Decisione del titolare e ticket. Creare un progetto sostitutivo (Free), poi `restore-db --target-url <nuovo> --allow-remote-target --ticket <id>` (schemi applicativi, policy e dati, Auth compreso), `restore-storage --target-url <nuovo> --ticket <id>`, ridistribuire le Edge Functions dai sorgenti dei repository verificando gli hash del backup, reimpostare i secret dal gestore di password, aggiornare `runtime-config.mjs` e le CSP con revisione. Gli utenti rientrano con le proprie credenziali; i fattori MFA vanno verificati e, se necessario, registrati di nuovo |
| File Storage mancanti o danneggiati | `restore-storage` verso un progetto non produttivo per la verifica, poi reintegro autorizzato. Gli oggetti presenti con contenuto diverso sono segnalati come conflitto e mai sovrascritti; `--replace-missing` carica solo i file il cui metadato esiste ma il contenuto manca |
| Edge Function errata | Rollback dal sorgente nel repository privato o dal corpo salvato (`supabase/edge-functions.jsonl`, con hash e versione), con ticket, checklist e finestra di scrittura |
| Configurazione Cloudflare | `docs/security/cloudflare-rollback.md` §3, usando `cloudflare/config.json` come riferimento |
| Repository | `git clone <file.bundle> <cartella>`; il bundle contiene tutti i rami e i tag del momento del backup |

Dopo ogni ripristino: `node scripts/cloudflare-governance-check.mjs`, controlli applicativi in sola lettura, una riga nel registro privato. Le cancellazioni eseguite dopo la data del backup vanno riapplicate prima della riapertura del servizio, per non reintrodurre dati cancellati.

## 8. Rollback

- **Rollback di un aggiornamento**: usare il backup `pre-release` dell'aggiornamento (sezione 7) e la procedura di rollback specifica del rilascio (es. `supabase/rollback/*.down.sql`, che rifiutano il rollback in presenza di dati). Preservare revisioni e storico.
- **Rollback di questa procedura**: V1.0 aggiunge solo script, test, documentazione e un job CI sintetico. Nessun cambiamento all'applicazione, al Service Worker, a Supabase o a Cloudflare. Per ritirarla basta revertire la PR: i backup già creati restano leggibili con lo stesso script dal tag della PR.

## 9. Collaudo mensile, rotazione e attivazione (non attive)

```bash
# Collaudo mensile su PostgreSQL locale vuoto (es. contenitore o istanza locale usa e getta)
node scripts/lts-dr-backup.mjs drill --backup ~/lts-backup/<id-recente> --target-url postgresql://postgres@127.0.0.1:5432/lts_dr_drill
# Proposta di rotazione (nessuna modifica)
node scripts/lts-dr-backup.mjs retention --root ~/lts-backup
# Solo con ticket del titolare: sposta le copie scadute in _scaduti/ (nessuna cancellazione)
node scripts/lts-dr-backup.mjs retention --root ~/lts-backup --apply --ticket <id>
```

L'eliminazione definitiva delle copie in `_scaduti/` è sempre manuale e autorizzata.

Attivazione proposta, da eseguire solo dopo autorizzazione del titolare: pianificatore del sistema operativo del dispositivo autorizzato (cron, launchd o Utilità di pianificazione) alle 02:41 con `backup --kind daily` seguito da `status`; promemoria mensile per `drill`. In caso di exit code diverso da 0 il pianificatore notifica l'operatore. Nessun workflow GitHub esegue backup reali: il job CI usa solo dati sintetici.

Dimensioni stimate: decine di MB per backup (database, documenti e repository), circa 1 GB per 11 copie; compatibile con lo spazio gratuito esistente.

## 10. Limiti noti

- Collaudo eseguito su PostgreSQL 16 locale con uno scaffold sintetico degli schemi gestiti; il ripristino su un progetto Supabase reale e su PostgreSQL 17 va confermato con il primo backup reale (sezione 1).
- La migrazione anti-clone ha un collaudo isolato separato (`security-postgres-isolated`) ed è esclusa dallo scaffold del collaudo DR.
- I segreti non sono nel backup per scelta: vanno custoditi nel gestore di password del titolare.
- Le copie scaricate dagli utenti (PDF, esportazioni) e i dati solo locali sul dispositivo non sono coperti dal backup del server.
