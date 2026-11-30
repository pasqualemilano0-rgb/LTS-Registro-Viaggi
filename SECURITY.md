# Politica di sicurezza

## Come segnalare una vulnerabilità

Non aprire una issue pubblica e non allegare dati reali (numeri di telefono, documenti, buste paga, token).

1. Usa **Security → Report a vulnerability** su GitHub (segnalazione privata), oppure
2. scrivi al titolare all'indirizzo indicato nell'[informativa privacy](https://pasqualemilano0-rgb.github.io/LTS-Registro-Viaggi/privacy/).

Indica: cosa hai trovato, i passi per riprodurlo e l'impatto che ritieni possibile.

## Ambito

- Applicazione web (autisti e amministrazione) e relative Edge Functions Supabase.
- Archivi privati: buste paga e «I miei documenti».
- Workflow CI e worker Cloudflare del repository.

## Principi già in vigore

- Nessuna chiave privilegiata nel browser; solo la chiave pubblicabile Supabase.
- Ogni funzione protetta verifica JWT, sessione attiva, ruolo e, per gli amministratori, MFA.
- File accettati solo dopo controllo dei byte reali (PDF senza contenuti attivi, JPEG, PNG), scaricati come allegato.
- Le pagine con documenti o password rifiutano di essere incorporate in altri siti.
- Le entry con credenziali non inizializzano moduli applicativi su origini pubbliche non autorizzate.
- Il candidato Anti-Clone V1 usa chiavi dispositivo non esportabili e nonce monouso dietro flag `off`/`shadow`/`enforce`; nessun fingerprint o User-Agent costituisce autorizzazione.
- Firma delle release e passkey richiedono trust anchor/configurazione produttiva separati: non considerarli attivi finché i relativi flag server non risultano abilitati.
