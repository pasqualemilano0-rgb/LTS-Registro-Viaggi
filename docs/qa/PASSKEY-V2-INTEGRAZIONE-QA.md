# LTS Passkey Fase 2 — contratto isolato, NO-GO rilascio
Data: 31 dicembre 2026. La PR #308 rimane bozza.
## Risultato
- Adattatore di contratto in `docs/qa/passkey-v2/qa-contract.mjs`, non importato dall'app. Test con SDK e verifica server sintetici; nessun contatto con Supabase, nessuna vera credenziale WebAuthn, nessun account reale.
- Default OFF; esclusivamente origine HTTP loopback e UUID QA esplicito, niente dominio di produzione; SDK options `persistSession:false`, `autoRefreshToken:false`, `detectSessionInUrl:false`. Opt-in sperimentale solo nel futuro client QA. Mai usare secret/service-role nel browser.
- Login discoverable: candidate session non viene adottata da LTS. Verifica autoritativa separata dell'identità esatta, sessione attiva, account abilitato e ruolo driver; admin e account diversi respinti. Nessuna autorizzazione da metadata/claim decodificati dal browser. Chiusura della sessione candidata con signOut locale; successo del metodo non dimostra l'invalidazione immediata di access JWT già emessi.
- Registrazione solo con sessione QA già verificata. Lista e revoca solo dell'account esatto verificato; verifica assenza dopo revoca. In caso di timeout, race o annullamento dopo richiesta di mutazione, possibile esito remoto: non fare retry automatico prima di rileggerne lo stato.
- Offline non crea login; annullamento invalida l'esito pendente. Nessun token, segreto, password, biometria o dato reale in output. I test usano stringhe fittizie, non JWT.
- Password e MFA di LTS Admin restano invariati. Passkey first factor non sostituisce MFA admin.
## Gate tecnici per integrazione reale
1. Il login LTS attuale chiama `api('loginEndpoint',{action:'login',phone,password})`, conserva e verifica la sessione tramite `account-access.mjs`; verifica lato server prima di accedere agli archivi. Un evento SDK SIGNED_IN non autorizza mai dati LTS. Non adottare token attraverso storage o scorciatoie UI.
2. Servono un endpoint/adapter LTS QA che validi sessione attiva, UUID, ruolo driver attivo, eventuale AAL e device proof; garantisca stessi controlli accesso/rate-limit e revoca che il login attuale applica. Concorrenza, mismatch account e multi-tab da testare prima di qualsiasi porting; nessun cambiamento a RLS.
3. Supabase Auth passkey (beta/experimental) richiede SDK JavaScript >=2.105.0 e un RP ID stabile, origin HTTPS salvo loopback. Pin versione + lockfile solo in ambiente isolato. Non riusare dominio prodotto o RP delle credenziali reali per QA.
4. L'organizzazione ha il progetto produzione e un progetto Booking/Auth QA già esistente. Non modificare la configurazione Auth del QA condiviso senza autorizzazione specifica, verifica impatto e snapshot di impostazioni. Nessun nuovo progetto/costo autorizzato. Il runtime locale non dispone di Docker/Supabase CLI, quindi manca il server Auth reale per la cerimonia.
5. Con un ambiente dedicato autorizzato, creare solo account fittizio confermato, usare origine QA distinta, attivare passkey solo in QA, verificare conferma WebAuthn sul dispositivo fisico, login, annullamento, challenge scaduto, revoca, credenziale non valida, cambio account, ripristino password, MFA admin invariato e sessione chiusa. Conservare solo evidenze aggregate, mai credenziali. Il test server deve provare le proprietà reali, non il successo del mock.
6. Rollback QA: revocare sessioni/passkey dell'account di prova, rimuoverlo se autorizzato, ripristinare esattamente feature flag e RP QA, lasciare invariata produzione. Un'access token precedente può restare valido fino a scadenza; le autorizzazioni devono verificare sessione attiva.
## Riferimenti ufficiali
- Supabase Auth Passkey (API sperimentale): https://supabase.com/docs/guides/auth/passkeys
- https://supabase.com/docs/reference/javascript/auth-passkey
- https://supabase.com/changelog/46458-passkeys-for-supabase-auth-beta
