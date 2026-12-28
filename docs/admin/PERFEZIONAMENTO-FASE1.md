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
