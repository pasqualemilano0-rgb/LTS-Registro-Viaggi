# LTS Admin — perfezionamento operativo
## Fase 1: Da verificare (bozza)
La Home conserva indicatori, grafici, azioni, filtri, richieste Maps e aggiornamenti. Il riquadro esistente Da verificare, spostato al primo posto del centro operativo, mostra una riga per identità autista + viaggio, con filtri Cliente / Importo / Tutti e visualizzazione progressiva.
- Importo parziale solo se il record sincronizzato riporta missingTariff.
- Cliente/località non trovati nell'elenco caricato: confronto esatto NFC, spazi e maiuscole, sia anagrafica condivisa sia listino aziendale; non un accertamento di cliente invalido. Seconda presa se disponibile. Nessun confronto se le due fonti non sono confermate, se la lista raggiunge la soglia 500 o se i campi della sede sono incompleti.
- Il periodo e i filtri sono quelli della Home; archivi non leggibili, dati mancanti e aggiornamenti non riusciti restano espliciti. La coda non comprende inserimenti offline non sincronizzati.
- Apri correzione rilegge l'archivio autorizzato dell'esatto autista per ID, ricerca l'esatto ID del viaggio e riusa l'editor originale con controllo revisione e audit. Se ID non disponibile non apre altri viaggi. Nessuna correzione o tariffa automatica. Autorizzazione e conferma di salvataggio rimangono invariate.
- La lista evita di ripetere una segnalazione tariffaria già rappresentata dal medesimo viaggio. Le altre segnalazioni e il Centro anomalie restano disponibili.
- Nessun nuovo endpoint, database, attivazione, costo, modifica al flusso autista, Porti, Smart Planning, buste paga, permessi, storage di dati privati.
## Fasi successive
2. Navigazione e comandi: un solo percorso per ciascuna azione, senza rimuovere viste. Misurare PC/Android e conservare accessibilità.
3. Clienti e tariffe: correlare correzioni di viaggi registrati e anagrafiche proposte, separando conferme del singolo viaggio e listino futuro; nessuna riprezzatura massiva automatica.
4. Archivi e anomalie: revisione, filtri, storico e risoluzione puntuale, non cancellazione automatica.
5. Analisi ed equità: distinguere importi parziali, dati sincronizzati e disponibilità. Conservare grafico #301.
6. Documenti, paghe e sicurezza: verifiche di regressione e accessibilità; nessun ampliamento permessi.
7. Collaudi completi e decisione di rilascio separata.

## Fase 2: struttura generale (bozza)
Quattro gruppi nel menu PC: Operatività (Home, viaggi, anomalie), Anagrafiche (autisti, archivi, clienti aziendali, tariffe, approvazioni), Controllo (analisi, PDF/Excel), Amministrazione (documenti paghe e sicurezza). Android conserva quattro voci dirette e Altro con gli stessi gruppi. Le destinazioni sono le stesse istanze DOM, non copie: permessi e handler rimangono originali. Approvazioni clienti riceve una voce diretta che apre la vista già esistente; selezione Paghe è evidenziata anche nel menu mobile.
- Home: KPI compatti su telefono, scorciatoie personalizzabili raccolte in una sola sezione richiudibile. Ricerca e comando rapido globale conservati: un solo avvio del Centro comandi visibile.
- Autisti: accesso ai viaggi diretto; clienti personali, inviti, recupero, blocco/revoca e rimozione in Gestisci autista. Conferme originali invariate.
- Archivi: Gestisci per singolo viaggio/cliente/tariffa, modifiche, certificazione, eliminazione auditata intatte; ripristino storico rimane diretto.
- Registro, Clienti, Tariffe, Analisi, Anomalie, Report, Paghe, Sicurezza: accesso univoco a tutte le sezioni; rimosse le ripetizioni dei link del menu nel titolo, conservato il passaggio utile anagrafica ↔ tariffario. Nessuna modifica delle formule, ruoli, trasferimenti o procedure paghe.
- Prossimo approfondimento operativo: verifica cliente non censito → registrazione aziendale → correzione del singolo viaggio, poi analisi/report e documenti. Non applicare correzioni automatiche: i dati storici e le decisioni amministrative restano intatti.

## Fase 3: flusso cliente/tariffa e viaggio
- Per un viaggio esistente, se una presa non ha tariffa nel listino aziendale verificato, l'editor offre «Prepara cliente e tariffa aziendale». Prima e seconda presa rimangono distinte. Fonte incompleta: nessuna precompilazione da dati non confermati. Le modifiche non salvate impediscono il cambio schermata tramite questo collegamento.
- Il tariffario rilegge le fonti già autorizzate; prepara nome e località nel modulo esistente senza importo. Il salvataggio del listino continua a usare l'operazione atomica esistente. Se nel frattempo è apparsa una tariffa, non entra automaticamente in modifica: invita a tornare al viaggio. Nessun campo di bozze esistenti viene sovrascritto.
- «Torna al viaggio» usa solo l'identità proprietario/autista/viaggio nella sessione corrente, azzera il contesto quando si lascia la schermata o si chiude la sessione, e rilegge l'archivio. Una tariffa aziendale disponibile per un viaggio senza importo appare come suggerimento esplicito; non viene applicata né salvata da sola. La conferma amministrativa e revisione del singolo viaggio restano obbligatorie. Il salvataggio di un cliente nel listino non riscrive viaggi storici.
- Nessun nuovo endpoint, migrazione, storage privato, autorizzazione o modifica a Porti/Smart Planning. Il percorso manuale già esistente per pubblicare un cliente senza tariffa resta disponibile.
