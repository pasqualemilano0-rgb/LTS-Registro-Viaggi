# VAPID dual-key — client documenti personali (V1.1)

Stato: **Draft, nessun deploy**. V1 resta predefinita; V2 compare solo se il server la offre (`status.migration`), cioè con il flag lato server attivo (oggi OFF).

## Comportamento
- `documenti/push-key-migration.mjs`: `validOffer`, `classifySubscription`, `migrateSubscription`.
- Il pulsante «Aggiorna sicurezza notifiche» (`#push-upgrade`, nascosto) compare solo con notifiche attive e offerta valida; la migrazione parte solo dal clic (gesto utente, nessuna attesa di rete prima di `unsubscribe`/`subscribe`, requisito Safari iOS).
- `pushSubscribe(subscription,timeZone,{keyId,replacesEndpoint})`: i campi sono inviati solo se presenti; il corpo predefinito è invariato.
- Sequenza: unsubscribe → subscribe con chiave V2 → `push_subscribe{keyId:'v2',replacesEndpoint:<vecchio>}` (il server sostituisce la riga in modo atomico) → `enabled===true` → prova di consegna (`sent===true`).
- Rollback: qualsiasi passo non confermato → nuova sottoscrizione con la chiave precedente e `replacesEndpoint` dell'ultimo endpoint noto al server. Se anche il rollback fallisce l'esito è `recovered:false` (mai eccezione verso la UI) e l'utente può riattivare le notifiche.
- Una sottoscrizione con chiave diversa da V1 non è più un conflitto solo se il server la riconosce come V2 attiva.
- Il service worker non mette in cache `documenti/*`: nessun bump di cache necessario.

## Test eseguiti (reali)
- `node --test tests/*.test.mjs`: 842 test, 842 superati (incl. 8 nuovi in `tests/qa-push-key-migration.test.mjs`: successo, prova non confermata, subscribe V2 rifiutato, server che rifiuta, rollback fallito, corpo API invariato, wiring HTML in entrambe le copie, ambienti LTSAndroid / iPhone non installato / iPhone standalone / Android Chrome).
- `node --check documenti/*.mjs`: OK.
- Privato (#283 ce84b068 + #281, copie `web-push.mjs` sincronizzate): 688 test, 667 superati, 20 saltati, 1 fallito per ambiente (`PGlite is not a constructor`, dipendenza non installata nel container).
- Le quattro copie di `web-push.mjs` risultano identiche (md5 `be40bbfc…`) dopo la sincronizzazione richiesta da #281.

## Non eseguito
- Prove fisiche su iPhone (PWA installata), Android Chrome e FCM/APNs reali; consegna reale con V2 (flag OFF).
- Deploy, migrazioni, rotazioni, modifiche di produzione.

## Rischi residui
- Safari iOS: un gesto utente scaduto tra unsubscribe e subscribe fa fallire la migrazione; il rollback richiede lo stesso gesto e può non riuscire (sottoscrizione persa → riattivazione manuale).
- Il 201 del provider non prova la visualizzazione sul dispositivo.
- Rollback a V2 dopo un downgrade fallito può ricevere 403 se `ENROLL` è spento.
- Il test «Prova» consuma una notifica reale per ogni migrazione.
