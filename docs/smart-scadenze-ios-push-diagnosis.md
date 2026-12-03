# Smart Scadenze — diagnosi Web Push iPhone

## Stato e perimetro
La ricezione su Android è riferita funzionante; su iPhone la prova non viene confermata nonostante l'iscrizione. La causa non è ancora accertata. Questa PR aggiunge una regressione del service worker e un piano di diagnosi: non è una correzione del trasporto né un collaudo su iPhone.

## Diagnosi nel runtime autorizzato
- Riprodurre una singola prova su una PWA iPhone installata sulla Home, con permesso notifiche concesso, mantenendo l'iscrizione esistente. Confrontare con una prova Android.
- Separare risposta dell'API documenti, risposta HTTP del relay e risposta del provider. Una risposta API 200 con sent=false non prova l'accettazione del provider.
- Registrare solo codice HTTP, classe dell'esito (sent/gone/retry/failed), provider e fase. Se necessario, usare un elenco chiuso di codici di errore del provider; mai il body grezzo, endpoint, sottoscrizioni, token, segreti, identificativi o dati documentali. Non esporre questi dettagli all'utente finale.
- Distinguere 401/403 di autenticazione, 404/410 di sottoscrizione scaduta (solo se provenienti dal provider), 429/5xx temporanei e timeout; non cancellare iscrizioni per errori del relay.
- Verificare chiavi VAPID originali, formato della richiesta e compatibilità Apple, senza esportare, rigenerare o ruotare le chiavi. Se il provider accetta la richiesta ma il dispositivo non mostra la notifica, verificare service worker, permessi, modalità Focus e consegna su dispositivo reale.
- Applicare una correzione mirata solo dopo aver identificato la causa, nell'ambiente sorgente autorizzato. Eventuali modifiche al relay/Edge devono restare nel repository e runtime previsti, senza copiare backend privato nel pubblico.

## Criteri di accettazione
- Notifica di prova effettivamente visibile su iPhone e Android, e notifica Smart Scadenze reale con testo generico e apertura della pagina Scadenze.
- Nessuna regressione dei promemoria viaggi, riepilogo mensile, modalità offline, logout e protezioni anti-duplicato; nessun invio a utenti non autorizzati.
- Nessuna modifica alle iscrizioni esistenti, salvo rinnovo esplicito del singolo dispositivo quando realmente scaduto.
- CI esclusivamente sul pubblico. Nessun costo, nuovo ambiente, nuovo scheduler, merge o deploy senza autorizzazione. Non attivare il dispatcher generale per aggirare il problema.
- Rollback verificabile della sola correzione; nessuna modifica a dati o chiavi.

La prova automatizzata del worker non dimostra l'effettiva consegna Apple. Il collaudo reale rimane obbligatorio.
