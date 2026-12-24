# LTS Admin — riferimento grafico ufficiale per la PR #293

[Apri il PDF con tutte le 13 schermate](LTS_Admin_Visual_Reference.pdf).
Il PDF contiene ESATTAMENTE le anteprime mostrate a Pasquale nella conversazione, mantenendo il logo LTS originale. È il riferimento visivo del restyling; non è codice di produzione e tutti i numeri, anagrafiche, orari di sincronizzazione, documenti e container sono puramente dimostrativi.

## Mappa del PDF
1. Home desktop — sidebar, 4 contatori, priorità, azioni rapide, stato servizi.
2. Home Android/iPhone — header compatto, card 2×2, elenco priorità, navigazione inferiore.
3. Registro Viaggi — filtri, elenco, dettaglio, riuso delle azioni già consentite.
4. Smart Planning — timeline/assegnazioni, apri app; integrazione futura.
5. Piazzale e booking — 4 flussi, tabella e scheda booking; integrazione futura.
6. Clienti e sedi — ricerca, Maps, compenso, dettaglio, fonte e sync verificato.
7. Autisti — elenco, profilo, ruoli e permessi esistenti.
8. Compensi e servizi — tariffario e storico preservato.
9. Documenti e scadenze — filtri, bozze private, pubblicazione esplicita solo dove già abilitata.
10. Analisi e report — grafici esistenti e PDF/Excel.
11. Anomalie — priorità, origine, stato e link alla funzione effettiva.
12. Sicurezza e accessi — MFA, sessioni e ruoli (quelli nuovi solo prospettici).
13. Stato servizi e sincronizzazione — fonti e timestamp effettivi; moduli non attivi dichiarati.

## Direzione grafica vincolante
- Riprodurre il layout e la gerarchia del PDF, non soltanto i colori. Usare lo stesso logo `assets/lts-logo.png` senza ridisegnarlo, in una piccola tessera bianca sul navy.
- Palette: navy #082A54, blu navigazione #103C6B, azzurro #00A6D7, link #087CAB, rosso #E90030 solo criticità, sfondo #F2F6FB, superfici bianche #FFFFFF, testo #112E4C, secondario #627991, confini #DFE8F0, verde #16835D, ambra #AD6B15. Contrasto WCAG; stati sempre anche testuali.
- Desktop: riferimento 1600×1000, sidebar 278 px, header 83 px, area contenuti fluida con margini di circa 30 px, quattro KPI, cards con raggio 14–16 px. Niente enormi hero/immagini decorative sulla home operativa. Tabelle con header chiaro, righe leggibili e dettaglio laterale. Sidebar divisa in Operatività / Anagrafiche / Amministrazione / Sistema, voce attiva con fascia azzurra. Ricerca e profilo nell'header.
- Mobile: riferimento 720×1450 in scala 2× (circa 360 CSS px). Header con logo, card 2×2, layout verticale, barra Home/Viaggi/Planning/Clienti/Altro, dettaglio a pagina intera o pannello accessibile. Non schiacciare le tabelle desktop su smartphone; usare righe/card e filtri compatti. Nessun overflow a 320/360/390/430 px, safe area iOS, target touch almeno 44 px. 
- Font Inter o equivalente di sistema locale/offline (nessuna dipendenza esterna nuova); titoli navy 28–35 px desktop, gerarchia chiara, icone vettoriali coerenti, badge sobrie. Nessun numero o nome demo hard-coded in produzione.
- Ogni contatore e azione naviga alla relativa lista o vista realmente implementata, con filtri coerenti. I dati non disponibili NON devono apparire come 0, Online, MFA attiva o sincronizzati. In Fase A, funzionalità future esplicitamente indisponibili o semplice collegamento all'app già esistente; non costruire una falsa simulazione operativa e non anticipare fasi B/C.

## Istruzioni Claude (Fase A)
Leggere prima anche [specifica funzionale](../LTS-ADMIN-CONTROL-CENTER-V1.md). Applicare CODE-LEAN. Conservare il login, MFA, timeout, ruoli, API, documenti, storico, permessi, funzionalità e rollback esistenti. Non rimuovere Report, Archivi, richieste Maps, tariffe extra, analisi, Security Center o altre funzioni non illustrate singolarmente; raggrupparle nei menu proposti. Non duplicare il catalogo o introdurre credenziali/servizi. Verificare tutte le sezioni, inviare screenshot PC e mobile a confronto con ogni pagina applicabile del PDF, estrarre dal PDF gli screenshot se necessario (`pdftoppm`), indicare eventuali differenze giustificate. Verificare navigazione, accessibilità, sicurezza e aggiornamento PWA. Restituire SHA e GO/NO-GO. Nessun merge/deploy, costo, modifica produzione, D1/Cron/GPS o modifiche alle altre PR.
