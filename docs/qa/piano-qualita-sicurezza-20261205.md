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
