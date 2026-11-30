# LTS DOCUMENTI V1.0 — rilascio, attivazione, backup e rollback

Stato verificato il **2026-11-30** (sola lettura su produzione, nessuna scrittura).
Nessun dato personale, credenziale, PDF reale o segreto è contenuto in questo documento.

## 1. Baseline accertata

| Elemento | Valore verificato |
|---|---|
| Edge Function produzione `lts-payroll` | **V5**, `verify_jwt=true`, file: `index.ts`, `lts-session.mjs`, `lts-admin-mfa.mjs` |
| `pdf-security.mjs` in produzione | **assente** (V5 controlla solo l'intestazione `%PDF-`) |
| Sorgente V5 = commit di rollback | `index.ts` **identico byte per byte** a `021712f9d2d005fdb3b57414df26b11a073d83a7`; moduli session/MFA identici a `main` |
| Edge Function QA `lts-payroll-secure-qa` | **V6**, `verify_jwt=false` (solo QA, **non** da copiare in produzione) |
| `PAYROLL_PILOT_LIST_ONLY` | `true` (costante nel codice V5) |
| Autorizzazione `driver_a` | `enabled=true`, **scaduta il 2026-11-26 09:59** (Europe/Rome) |
| Documenti | 1 cedolino **archiviato**; 1 oggetto nello Storage privato; dimensione Storage = `file_size` DB; MIME `application/pdf`; 3 righe di audit (upload, publish, archive) |
| Bucket `lts-payroll-private` | privato, limite 8 MB, solo `application/pdf` |
| RLS | attiva su `lts_payroll_documents`, `lts_payroll_audit`, `lts_payroll_test_allowlist`; **0 policy**, nessun grant ad `anon`/`authenticated` |
| Funzioni SQL | `lts_payroll_*`, `lts_session_is_active`, `lts_admin_verified_totp_factor` non eseguibili da `anon`/`authenticated` |
| Schema DB vs migrazioni repo | colonne, vincoli, funzioni e indici **identici** (impronta strutturale ricalcolata nel QA, vedi §6) |

## 2. Cosa cambia in V1.0 (candidato `lts-payroll` V6)

Rispetto alla V5 di produzione:

1. **Validatore strutturale PDF** (`pdf-security.mjs`): header/versione, oggetti, `startxref`/`%%EOF`, rifiuto di JavaScript, OpenAction, AA, Launch, file incorporati, XFA, ObjStm, Encrypt, ecc. (già in `main`, PR #216).
2. **Verifica completa del percorso Storage**: `object_path` deve essere esattamente `driver_id/anno/id.pdf` prima di qualsiasi lettura (già in `main`).
3. **Errori interni mai esposti**: i 5xx restituiscono solo messaggi generici (già in `main`).
4. **Superamento controllato del pilot** (nuovo): le azioni PDF dell'autista restano *solo elenco* finché **entrambe** le variabili valgono esattamente:
   - `LTS_PAYROLL_ENABLED=yes`
   - `LTS_PAYROLL_DRIVER_PDF_ACCESS=milano-pasquale-only`

   Anche allora, conferma e download sono consentiti **solo** all'utente del posto `driver_a` non scaduto la cui anagrafica è MILANO PASQUALE. Qualsiasi altro autista (anche presente in allowlist come `driver_b`) riceve 403. Nessun altro autista viene abilitato automaticamente.
5. **Protezione duplicati race-safe** (nuovo): migrazione `20261130090000_payroll_active_duplicate_guard.sql` (indice univoco parziale `driver_id, document_year, sha256_hex` sui documenti non archiviati). L'Edge converte la violazione in 409 e rimuove l'oggetto orfano. Verificato: 0 conflitti attivi in produzione.

Invariati e ricontrollati: JWT obbligatorio (gateway + `getUser`), sessione server-side viva e revocabile, MFA TOTP aal2 per amministratori, allowlist con scadenza, controllo proprietà (BOLA/IDOR), conferma cedolino prima del PDF, audit, isolamento admin/autista, CORS esatto, nessuna cache dei documenti nel Service Worker.

## 3. Piano di deploy Supabase (richiede autorizzazione esplicita)

Nessun passo è stato eseguito in produzione. Ordine consigliato, ciascuno reversibile:

1. **Backup** (§5) e verifica del file di backup.
2. **Deploy Edge V6** dal commit di merge di questa PR, cartella `supabase/functions/lts-payroll/` (4 file):
   ```
   supabase functions deploy lts-payroll --project-ref otrqynkscpbeyuvdlgpg
   ```
   - **Non** usare `--no-verify-jwt`. Dopo il deploy, verificare in dashboard `verify_jwt = true` e versione 6 con 4 file.
   - Non impostare ancora `LTS_PAYROLL_DRIVER_PDF_ACCESS`: il comportamento autista resta identico alla V5 (solo elenco).
3. **Smoke post-deploy** (senza dati personali): preflight `OPTIONS` dall'origine GitHub Pages → 204; `POST` senza JWT → 401; accesso admin con MFA → elenco documenti e roster caricati; caricamento di un PDF non valido → 400 senza scrittura in Storage.
4. **Migrazione duplicati**: applicare `supabase/migrations/20261130090000_payroll_active_duplicate_guard.sql` (crea solo un indice; nessuna riga modificata).
5. **Attivazione account** (§4) — autorizzazione separata.

## 4. Piano di attivazione account (solo MILANO PASQUALE)

Prerequisito: autorizzazione esplicita del titolare. Il vincolo DB `payroll_test_max_duration` limita ogni autorizzazione a **7 giorni da `created_at`**: per rinnovare si aggiornano insieme `created_at` ed `expires_at` (procedura collaudata nel QA, §6).

1. Rinnovo del posto esistente (SQL editor, ruolo proprietario; **nessun altro posto toccato**):
   ```sql
   update public.lts_payroll_test_allowlist
      set created_at = now(), expires_at = now() + interval '7 days', enabled = true
    where slot = 'driver_a' and role = 'driver';
   ```
2. Controllo di identità (deve restituire 1 riga, nome MILANO PASQUALE):
   ```sql
   select a.slot, a.expires_at, d.first_name, d.last_name
     from public.lts_payroll_test_allowlist a
     join public.lts_pending_drivers d on d.auth_user_id = a.user_id
    where a.slot = 'driver_a' and a.enabled and a.expires_at > now();
   ```
3. Apertura PDF (fine modalità solo elenco), solo dopo lo smoke del punto 2:
   ```
   supabase secrets set --project-ref otrqynkscpbeyuvdlgpg LTS_PAYROLL_ENABLED=yes LTS_PAYROLL_DRIVER_PDF_ACCESS=milano-pasquale-only
   ```
4. Collaudo sul telefono Android di MILANO PASQUALE: badge, elenco, filtri, conferma cedolino, apertura/download, ritorno al Registro.
5. **Disattivazione immediata** in caso di problemi: `supabase secrets unset --project-ref otrqynkscpbeyuvdlgpg LTS_PAYROLL_DRIVER_PDF_ACCESS` (torna solo elenco) oppure `update ... set enabled=false where slot='driver_a'` (nessun accesso).

Alla scadenza dei 7 giorni l'accesso si chiude da solo (fail-closed): ripetere il punto 1 solo con nuova autorizzazione.

## 5. Backup cifrato e verifica di recuperabilità

Strumento: `scripts/payroll-backup.mjs` (sola lettura su Supabase, eseguito dal titolare sul proprio PC, Node 22). Esporta `lts_payroll_documents`, `lts_payroll_audit`, `lts_payroll_test_allowlist` e tutti i PDF del bucket privato in **un unico file AES-256-GCM** (chiave scrypt da passphrase ≥ 16 caratteri), verifica ogni PDF contro lo SHA-256 registrato, rilegge e verifica il file appena scritto, rifiuta di scrivere dentro un repository git.

```
LTS_SUPABASE_URL=https://otrqynkscpbeyuvdlgpg.supabase.co \
LTS_SUPABASE_SECRET_KEY=<chiave segreta, mai salvata> \
LTS_BACKUP_PASSPHRASE=<passphrase custodita offline> \
node scripts/payroll-backup.mjs backup --out ~/LTS-backup/payroll-AAAAMMGG.ltsbak

LTS_BACKUP_PASSPHRASE=... node scripts/payroll-backup.mjs verify  --in ~/LTS-backup/payroll-AAAAMMGG.ltsbak
LTS_BACKUP_PASSPHRASE=... node scripts/payroll-backup.mjs extract --in ~/LTS-backup/payroll-AAAAMMGG.ltsbak --dir ~/LTS-restore
```

Configurazione e sorgenti Edge: la V5 è recuperabile da git (commit `021712f`, identità byte per byte verificata). Variabili d'ambiente dell'Edge: annotarne i **nomi** dalla dashboard prima del deploy (i valori non sono leggibili da questo flusso e non vanno copiati nel repository).

## 6. Rollback

| Livello | Procedura | Effetto |
|---|---|---|
| Accesso autista | `secrets unset LTS_PAYROLL_DRIVER_PDF_ACCESS` | torna solo elenco, immediato |
| Accesso totale autista | `update lts_payroll_test_allowlist set enabled=false where slot='driver_a'` | 403 per l'autista |
| Edge Function | `git checkout 021712f9d2d005fdb3b57414df26b11a073d83a7 -- supabase/functions/lts-payroll` (3 file; rimuovere `pdf-security.mjs` dalla cartella di deploy) e `supabase functions deploy lts-payroll --project-ref otrqynkscpbeyuvdlgpg` **senza** `--no-verify-jwt` | ritorno alla V5 identica |
| Indice duplicati | `drop index if exists public.lts_payroll_documents_active_unique_pdf;` | nessun dato toccato |
| Frontend | revert del merge della PR su `main` (GitHub Pages) | nessun dato toccato |

Il cedolino archiviato non viene mai ripubblicato, modificato o cancellato da nessuno di questi passi.

**Collaudo rollback nel QA (LTS-Booking-Auth-QA)**: `supabase/qa/sql/qa-payroll-v1-transactional-integration.sql` applica le migrazioni di produzione verbatim, verifica l'impronta strutturale contro la produzione, esegue 44 controlli e termina sempre con ROLLBACK. Impronta del catalogo QA prima/dopo: `dbfe4cbf3254c845824fd7d9d0b84a7a` = `dbfe4cbf3254c845824fd7d9d0b84a7a`; 0 identità sintetiche residue.

## 7. Esiti del collaudo

| Area | Esito | Evidenza |
|---|---|---|
| Suite Node (`node --test tests/*.test.mjs`) | **651/651** | gate pilot reale, MILANO PASQUALE only, duplicati, backup, regressioni CNT/Porti/TFG/note/tariffe/PDF/Excel |
| Browser Chromium, profilo Android Pixel 7 | **11/11** | `tests/qa-documents-browser.mjs` (dati e account sintetici) |
| Integrazione DB reale nel QA (transazione annullata) | **44/44** | RLS, grant, RPC, trigger audit, allowlist/scadenza/rinnovo, BOLA, revoca, duplicati, bucket privato |
| Login autista reale, login admin MFA reale, upload/download HTTP autenticati, JWT revocato reale, sessione scaduta reale | **BLOCKED** | la rete di questa sessione non raggiunge `*.supabase.co` (richiesta di apertura dell'host QA rifiutata); i secret di GitHub Actions non sono gestibili da questo flusso, quindi nessuna identità sintetica autenticata può essere usata in CI |
| Deploy candidato in QA / rollback Edge in QA | **NOT RUN** | lo schema `lts_payroll_*` del QA è un prototipo diverso; il pattern di import di `pdf-security.mjs` è già attivo nella QA V6 |
| Telefono Android fisico, PWA installata, aggiornamento SW su dispositivo | **NOT RUN** | nessun dispositivo collegato; coperto solo da emulazione Chromium e dai test SW esistenti |

I test simulati **non** equivalgono a un collaudo autenticato reale: i passi BLOCKED vanno eseguiti al punto 3–4 del piano, con l'account autorizzato.

## 8. Criticità residue

- Collaudo autenticato end-to-end non eseguito (BLOCKED, vedi §7).
- Con il pilot attivo l'autista vede la conferma del cedolino prima che il server risponda "Apertura PDF non ancora attiva" (nessuna conferma viene registrata: il server blocca prima). Si risolve con l'attivazione del §4.
- Il validatore PDF è difensivo, non un antimalware completo (documentato nel modulo).
- L'autorizzazione dura al massimo 7 giorni per vincolo DB: il rinnovo è manuale per scelta.
