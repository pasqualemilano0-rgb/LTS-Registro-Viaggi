# LTS Security Anti-Clone V1.0 — candidato

## Obiettivo e confine reale

Una PWA pubblica resta copiabile: JavaScript, HTML e asset non possono essere mantenuti segreti. Questa patch impedisce a una copia non modificata di inizializzare i moduli applicativi, fissa gli endpoint ufficiali e prepara un secondo controllo server basato sul possesso di una chiave crittografica. CORS, `Origin`, User-Agent, fingerprint e identificativi locali non vengono considerati prove di autenticità.

L'origine ufficiale è `https://pasqualemilano0-rgb.github.io/LTS-Registro-Viaggi/`. Il percorso non è un confine di sicurezza: altri repository pubblicati sullo stesso host GitHub Pages condividono origine e storage. Una chiave WebCrypto non esportabile impedisce l'estrazione del materiale privato, ma uno script ostile già eseguito sulla stessa origine può comunque chiedere al browser di firmare. JWT, sessione viva, autorizzazioni server, MFA, RLS e bucket privati restano obbligatori.

## Controlli nel candidato

- `origin-loader.mjs` è l'unico modulo statico delle entry account e amministratore: i moduli applicativi non vengono importati su un dominio pubblico non autorizzato.
- Le pagine documenti e recupero password conservano il loader anti-frame/origin introdotto dalla PR #246.
- Ogni endpoint account/documenti è vincolato a HTTPS, progetto Auth, porta e percorso previsti; redirect e referrer sono rifiutati.
- `security-device-vault.mjs` genera una chiave ECDSA P-256 privata non esportabile e separata per account. IndexedDB conserva il `CryptoKey`, non una chiave serializzata.
- Quando il flag frontend viene portato a `shadow`, le sessioni autista e amministratore inviano un heartbeat firmato best-effort dopo la verifica online; errori del Security Center non bloccano registro, bozze o archivi.
- `lts-security-center` verifica JWT tramite Auth, sessione viva tramite PostgreSQL, ruolo, MFA amministratore, origine ufficiale, limite persistente e dimensione/schema della richiesta.
- Il server emette nonce casuali di 256 bit; nel database viene memorizzato solo SHA-256. Il consumo è atomico e lega nonce, account, sessione, installazione, azione e hash canonico del body.
- La firma include versione protocollo, installazione, sessione, azione, timestamp, nonce, body e release. Replay, modifica del body e riutilizzo tra account falliscono.
- Installazioni, eventi, nonce e release autorizzate sono server-only, con RLS attiva e nessuna policy/privilegio per `anon` o `authenticated`.
- Il Security Center mostra installazioni, sessioni, attività, eventi sospetti, replay e release solo dopo uno snapshot reale restituito dal backend MFA. In assenza del backend lascia valori vuoti: non genera dati dimostrativi.
- La revoca di installazioni e sessioni è selettiva; la revoca di una sessione rimuove `auth.sessions` e mantiene una deny-list. Non elimina archivi, documenti o bozze.
- `release-integrity.mjs` implementa verifica Ed25519 di manifest e SHA-256 dei componenti. Nessuna chiave privata o pseudo-firma è inclusa nel repository.

## Attivazione graduale e compatibilità offline

Il candidato è deliberatamente inattivo in produzione:

1. `off` — valore iniziale sia nel frontend sia in `lts_release_flags`; nessuna richiesta aggiuntiva e nessun blocco.
2. `shadow` — registrazione e firma attive, assenza della prova tollerata e registrata; prove presenti ma invalide o replay vengono respinte.
3. `enforce` — prova dispositivo e release autorizzata obbligatorie. Una sessione già associata non può registrare una seconda chiave senza una nuova sessione.

La modalità offline, IndexedDB, bozze, archivi e PWA non dipendono dal Security Center. Offline il pannello dichiara che i dati backend non sono verificabili e non cancella né blocca dati locali. Il rollback imposta i flag su `off` e conserva audit e revoche, evitando di riabilitare installazioni compromesse.

## Passkey e firma release: rilascio indipendente necessario

Supabase Auth supporta passkey da `supabase-js` 2.105+, ma al 30 novembre 2026 l'API è ancora sperimentale e richiede una modifica della configurazione Auth/RP in produzione. Questa PR predispone il flag `LTS_SECURITY_PASSKEY_MODE`, lasciato `off`; non modifica il login degli autisti e non impone nuovi fattori. L'abilitazione opzionale deve essere una release separata con test di recupero account e origini WebAuthn.

Anche l'attivazione della firma release deve restare indipendente: occorrono una chiave privata Ed25519 custodita fuori dal repository, il solo trust anchor pubblico nel client, un manifest firmato per ogni release e l'inserimento server della release autorizzata. Senza questa custodia, un hash o una chiave sostituibile nello stesso JavaScript non prova l'ufficialità. Il verificatore è pronto, ma `integrityMode` e `LTS_SECURITY_RELEASE_SIGNATURE_MODE` restano `off`.

## API Shield: perimetro V1 e fase coordinata successiva

La nuova Edge Function applica lo shield completo. Le Edge Functions esistenti mantengono le protezioni già distribuite: JWT verificato, sessione viva, ruolo/ownership, MFA amministratore, rate limiting e origine. Non richiedono ancora la prova dispositivo, perché abilitarla unilateralmente bloccherebbe le versioni PWA già installate.

L'estensione della prova a account, archivi, documenti, Booking, tariffe e mappe deve essere una PR coordinata successiva: distribuire prima schema e Security Center in `shadow`, osservare compatibilità Chromium/WebKit, quindi aggiungere il verificatore condiviso a ogni funzione e infine passare a `enforce`. Fino a quel momento un JWT rubato resta utilizzabile sugli endpoint esistenti entro la sua validità e le relative verifiche di sessione.

## Compatibilità con PR #247

La PR #247 corregge esclusivamente il limite download documenti da 180 a 100 e i relativi test. Non sovrappone file del protocollo, migration o Security Center. Il candidato #248 non duplica quelle modifiche; la combinazione viene collaudata tramite merge locale prima di dichiarare la PR pronta.

## Deploy e rollback

Questa PR non autorizza deploy o modifiche produttive. Ordine futuro sicuro: migration con flag `off`, Edge Function, client ancora `off`, passaggio a `shadow`, osservazione, firma release e solo infine `enforce`.

Rollback:

1. riportare client ed Edge Function alla release precedente;
2. eseguire `supabase/rollback/20261130113708_lts_security_anti_clone_v1.down.sql` per disattivare ogni enforcement;
3. conservare tabelle, eventi e revoche come evidenza di sicurezza;
4. non ripristinare sessioni o installazioni revocate automaticamente.

Il rollback non elimina dati utente, documenti, chiavi di archivio o bozze.


## Final hardening — registrazione concorrente e firma release

La migration candidata serializza le scritture di associazione dispositivo per account tramite un advisory lock transazionale PostgreSQL in un trigger SECURITY INVOKER. In enforce rifiuta una seconda installazione attiva per la stessa sessione; la Edge Function converte il conflitto SQL in HTTP 409. Shadow conserva le associazioni e gli eventi esistenti: risolvere eventuali duplicati prima di attivare enforce. Il guard non si applica ai soli aggiornamenti heartbeat/revoca. Le release active richiedono esplicitamente metadati firma non nulli; il vincolo non sostituisce la verifica crittografica della firma.

Gate prima del rilascio: verificare su PostgreSQL isolato due transazioni simultanee (una sola associazione attiva), rebind, revoca, passaggio shadow/enforce, RLS e rollback. I nuovi test Node simulano il contratto del trigger ma non certificano la concorrenza PostgreSQL reale. Stato 30/11/2026: la migrazione è stata ricostruita come copia unica (una sostituzione con `$'` aveva duplicato il file e troncato il vincolo sulla firma, causando l'errore SQL `generatedAt`); `scripts/qa-security-postgres-isolated.sh` copre ora anche nonce monouso, scadenza, corpo alterato, sessione estranea e revoca di sessione, e passa su PostgreSQL isolato (job CI `security-postgres-isolated`). Rollback di emergenza: mantenere o riportare subito i flag su off; conservare trigger, eventi, revoche e dati utente. Nessuna modifica produttiva inclusa.

Compatibilità: #247 non condivide file; #249 condivide il workflow CI; #251 condivide entry point, service worker e relativi test. Eseguire il collaudo congiunto sul candidato combinato prima del merge. Nessun servizio a pagamento richiesto.
