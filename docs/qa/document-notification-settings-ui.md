# Impostazioni notifiche documenti — UI

Obiettivo: spostare la scheda Notifiche in un pannello accessibile dall'ingranaggio accanto al pulsante Aggiorna nell'intestazione I miei documenti. Le schede personali visibili diventano Scadenze e Archivio file. Solo frontend.

## Criteri di accettazione
- Icona ingranaggio coerente con Aggiorna, a sinistra del pulsante di ricarica; accessibile da tastiera, etichetta accessibile Impostazioni notifiche, area touch adeguata e layout senza overflow anche su schermi stretti.
- Pannello richiudibile con stato push, attiva/aggiorna, Prova, Disattiva, Centro notifiche, segna come lette e contatore non lette esistenti. Focus, Escape e indietro coerenti; nessuna richiesta di permesso automatica.
- Rimuovere solo il pulsante tab Notifiche; conservare deep link #notifiche, #scadenze e navigazione dalle push, senza interrompere le azioni già disponibili. Conservare stato delle schede, accesso autenticato e isolamento account; chiudere/ripulire il pannello al cambio account/logout. Evitare ID duplicati e listener multipli.
- Allineare documenti/index.html, viaggi/documenti/index.html, CSS e moduli condivisi pertinenti; verificare il processo di copia/sincronizzazione esistente e cache PWA secondo la politica corrente.
- Non modificare backend, Supabase, Sites, Service Worker push, VAPID, scheduler, audience, regole scadenze o contenuto delle notifiche. Non modificare dati o documenti reali.
- Test UI responsive Android/iPhone, Chromium/WebKit, regressioni delle azioni push e deep link, logout e aggiornamento; verificare test esistenti e aggiungere copertura mirata. Nessun merge/deploy senza autorizzazione. Zero costi, Actions solo pubblico, CODE-LEAN.

Questa bozza contiene soltanto le specifiche per l'implementazione Claude Code.
