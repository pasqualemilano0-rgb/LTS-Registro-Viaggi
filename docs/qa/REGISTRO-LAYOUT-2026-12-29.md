# Registro mensile – layout V1 (29 dicembre 2026)

- Riprodotto su Chromium a 390 px: la didascalia del mese ereditava la posizione assoluta con inset 0 da un controllo precedente, dipingendo testo bianco sopra l'intestazione e a volte sopra il contenuto durante lo scroll. Il nuovo selettore mostra già il valore sul campo nativo, con etichetta accessibile. La didascalia ridondante non è più dipinta; nessuna sovrapposizione.
- Titolo dell'intestazione più leggibile, ricerca breve con etichetta accessibile completa e spazio per "Cancella" riservato soltanto quando il pulsante è presente.
- Quattro filtri sempre disponibili: griglia 2×2 su telefono, 4 colonne su PC; niente scorrimento orizzontale; controlli di almeno 44 px. Riepilogo, hero e azioni più compatti sul telefono.
- Nessun cambiamento a calcoli, filtri logici, dati, account, tariffe, PDF, Porti, backend o Admin. Il nuovo tag delle risorse e della cache statica non altera il percorso offline, i dati IndexedDB o la cache live dei Porti.
- Browser QA con funzioni render effettive estratte dall'app, dati sintetici e stile di produzione, senza autenticazione o chiamate reali: 320, 360, 390, 430, 768 e 1280 px; controllo overflow, quattro filtri, didascalia nascosta, focus, ricerca/cancellazione, paging, mese, annulla e storico note. Anteprime sintetiche: non contengono dati reali.
- Aggiornamento reale del service worker da cache precedente e controllo offline: record IndexedDB e cache estranea preservati, vecchia cache statica rimossa, API privata non intercettata.

Il collaudo fisico Android resta da eseguire dopo l'eventuale rilascio autorizzato; il test in Chromium non equivale a un dispositivo fisico. Nessuna pubblicazione in questa bozza.
