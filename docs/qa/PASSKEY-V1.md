# LTS Passkey V1 — anteprima isolata, non attiva
La demo tratta esclusivamente schermate ed eventi fittizi. Non è importata nell'app,
non usa dati personali, non crea credenziali, non ha rete e non autentica nessuno.
## Flusso proposto
- Primo accesso con credenziali esistenti.
- Profilo autista: attivazione volontaria della passkey, cancellazione e rimozione.
- Accesso successivo tramite verifica di sistema; le credenziali restano disponibili.
- Face ID, Touch ID, biometria Android o metodo di sblocco scelto dal dispositivo.
- LTS Admin e MFA non cambiano.
## Gate successivo (non autorizzato per produzione)
Il supporto Supabase WebAuthn è sperimentale; l'integrazione JavaScript richiede
una versione compatibile del client (documentazione: v2.105.0 o successiva).
La sessione LTS rimane gestita esclusivamente dal meccanismo esistente,
con verifica lato server prima di qualunque accesso. Non aggiungere scorciatoie
locali, token simulati, o identità provenienti dall'interfaccia. Prima di attivare
la funzione: definire origine HTTPS/RP stabile, progetto di prova e revisione
dell'integrazione server; mantenere l'autenticazione e le protezioni Admin.
Validare registrazione volontaria, annullamento, dispositivo non compatibile,
revoca, cambio account, recupero, modalità offline (nessun nuovo login offline),
Safari/iOS e Chrome/Android fisici con account esclusivamente di prova.
Non usare biometria come prova della presenza di una sessione valida.
Nessuna autorizzazione di release o modifica Supabase è implicita.
Riferimento: https://supabase.com/docs/guides/auth/passkeys

## Collaudo Android V1.1 — 31/12/2026
- QA ampliato a 320/360 px, Pixel 7 e landscape con touch e rete offline; verifica area dei tasti, overflow e avviso demo su ogni schermata, nessuna API credenziali, rete o sessione persistente, reset alla ricarica.
- Il collaudo emulato non dimostra l'autenticazione fisica. L'app non crea una passkey, non legge biometria, non contatta Supabase e non modifica il metodo di accesso.
- Prova fisica consentita esclusivamente dell'anteprima isolata sul telefono Android: credenziali demo → attiva → annulla → attiva e simula → esci → accedi → annulla → accedi e simula → rimuovi → fallback; ricarica e verifica stato iniziale. Non inserire dati reali.
- NO-GO per il rilascio o integrazione reale: restano necessarie una prova fisica e revisione del server in ambiente dedicato, autorizzate separatamente.
