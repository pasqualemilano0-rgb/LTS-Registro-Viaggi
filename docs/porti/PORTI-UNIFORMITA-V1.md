# Porti — uniformità operativa V1 (candidata)
## Contratto comune
- Stato nave distinto dall'autorizzazione del singolo booking; usare fonti ufficiali e dati verificabili.
- Mostrare nave, viaggio, ETA pubblicata, cut-off pubblicato e tipo container quando disponibile; nessuna inferenza da identificativi ambigui.
- Durante aggiornamento o errore non lasciare uno stato positivo precedente; aggiornare la scheda senza reinviare dati booking.
- CONATECO: conserva lo storico ETA PR #303 e il collegamento al voyage_id ufficiale; la scheda viene resa non verificata durante l'acquisizione.
- TFG: usa il booking ufficiale già presente e il codice voyage di partenza. Rivaluta la scheda alla nuova lettura e al trascorrere del tempo, senza nuove richieste booking. ETA e cut-off pubblicati in evidenza.
- SCT: programma pubblico soltanto. Ricerca esatta per nave o viaggio con apertura automatica solo se la corrispondenza è unica; più risultati restano selezionabili. La scheda non riusa indici tra acquisizioni. Identità testuale nave+viaggio verificata in ogni lettura; se il viaggio scompare o è ambiguo in una fonte recente, richiede una nuova selezione. Cambi ETA sono mostrati; una variazione dopo intervallo non verificabile non ripristina automaticamente la conferma. Nessuna ricerca automatica dal solo numero booking: il Vessel Schedule non espone tale associazione. Accettazione Dry/Reefer rimane distinta.
- Il flag esplicito github_verified_fallback e refresh_failed impediscono stato positivo SCT. I normali programmi pubblici con acquisizione verificabile conservano le precedenti regole specifiche.
- Nessun nuovo Cron, scrittura KV, servizio o endpoint, e nessun dato privato aggiunto. Cache PWA versionata; dati offline preservati.
## Collaudo
Fixture completamente sintetiche, nessun accesso a booking reali. Nuovi test unitari SCT e collaudo browser PC/Android per TFG e SCT, regressione browser CNT ETA. Eseguiti localmente 891/894 test, 3 errori backup identici sulla baseline, 37/37 test Python, migration PWA e controlli governance. Rieseguire CI esistente prima di qualsiasi rilascio; nessun deploy autorizzato per questa candidata.
