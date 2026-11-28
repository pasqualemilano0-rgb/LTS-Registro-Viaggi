# LTS — Politiche interne di privacy e sicurezza (bozza 2.0)
Data: 28 novembre 2026. Stato: proposta, non approvata. Non descrive controlli come attivi senza evidenza. Nessun dato personale, credenziale o dettaglio operativo riservato deve essere aggiunto a questo repository pubblico.

## Accessi e minimizzazione
- Separare registro autista e amministrazione anche lato API; verificare JWT, sessione, ruolo, destinatario e MFA amministrativa. Negare di default. Verificare RLS, bucket privati e assenza di chiavi privilegiate nel client.
- Concedere accesso ai documenti al solo destinatario e agli incaricati autorizzati; limitare upload e pubblicazione ai destinatari abilitati. Non estendere il rollout pilota con questa revisione.
- Revocare account e sessioni al cambio di ruolo o cessazione; riesaminare periodicamente privilegi. Non usare credenziali reali in CI, QA o log. Il modulo documentale non richiede biometria, passkey o WebAuthn; il blocco locale del dispositivo non sostituisce autorizzazione server.
- Controllare CSP, CORS, rate limiting, isolamento account, link temporanei, download, cache e assenza di dati nei log. Verificare che i documenti non siano memorizzati dal service worker.
- Non utilizzare statistiche per controllo occulto dei lavoratori; valutare art. 4 L. 300/1970 e DPIA ex art. 35 GDPR ove necessaria.

## Conservazione e backup
La proposta F52 di 12 mesi per lo storico delle note sostituite o cancellate resta non approvata; non è una cancellazione automatica né un termine generale per tutti i dati. Approvare una matrice distinta per registro, documenti retributivi/fiscali, conferma della messa a disposizione e apertura effettiva, profili, sessioni, log, iscrizioni push, esportazioni e backup. Per ciascuna categoria indicare finalità, base giuridica, periodo o criterio, responsabile, cancellazione e obblighi di conservazione. Non impostare scadenze arbitrarie.
Proteggere e limitare accesso alle copie; verificare cifratura e ripristino con dati sintetici. Documentare rotazione, cancellazione e reintegro di eventuali cancellazioni dopo il ripristino. Non conservare ricerche booking personali nelle copie dei programmi navi.

## Incidenti e richieste
Segnalare immediatamente al titolare, contenere l'incidente, revocare accessi compromessi, conservare evidenze minimizzate e registrare valutazione, decisioni e azioni. Il titolare valuta notifica al Garante entro 72 ore dalla conoscenza della violazione, salvo improbabilità del rischio, e comunicazione agli interessati in caso di rischio elevato secondo artt. 33–34 GDPR. Documentare anche gli incidenti non notificati.
Gestire le richieste tramite un canale verificato; non richiedere password, token o archivi via email. Registrare le scadenze, verificare identità in modo proporzionato e motivare eventuali limitazioni.

## Gate prima della pubblicazione
1. Identificare LTS come servizio, senza riferimenti personali del referente tecnico. Confermare separatamente il titolare effettivo, la sua denominazione legale e i recapiti ufficiali privacy, DPO se nominato; basi giuridiche, obbligatorietà e destinatari. Non attribuire al marchio una qualifica giuridica non verificata.
2. Verificare contratti dei fornitori, regioni, subfornitori, trasferimenti, periodi e inventario effettivo cookie/storage.
3. Verificare separazione ruoli, documenti, conferma esplicita prima del PDF e apertura separata, log e cache con dati sintetici tramite GitHub Actions. LTS è una PWA; nessun APK, riattivazione CircleCI o ripristino QA remoto. Il collaudo HTTP autenticato dei documenti è ancora bloccante per l’attivazione del modulo; i test offline non lo sostituiscono.
4. Approvazione aziendale e consulente privacy; eventuale informativa lavoratori e adempimenti art. 4. Rimuovere indicazione di bozza solo dopo approvazione e integrazione dei dati.
5. Allineare copie archiviate nel repository privato tramite revisione separata, senza sovrascrivere sorgenti divergenti.
6. Nessuna modifica produttiva a RLS, autenticazione o retention in questa PR. Eventuali correzioni tecniche richiedono evidenza, migrazione revisionata, test e rollback.

Riferimenti: GDPR https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=it ; Garante https://www.garanteprivacy.it/home/docweb/-/docweb-display/docweb/9677876 .

## Checklist di approvazione (da compilare fuori dal repository pubblico)
- Società individuata per la bozza: L.T.S. (Logistica, Trasporti e Servizi) S.r.l., P.IVA/C.F. 07190331210; sede risultante dalle banche dati pubbliche: Via Tommaso Fasano, 6 — 80143 Napoli (NA). Contatti aziendali indicati: info@lts-trasporti.it, PEC ltstrasporti@pec.it, tel. 081 7522620. Prima del rilascio confermare sede con visura aggiornata, operatività dei recapiti, ruolo effettivo del titolare, eventuale DPO e accordi del gestore. Non allegare documenti operativi o dati dei viaggi al repository.
- Mappatura finalità/base giuridica, dati obbligatori, fonti e destinatari; verifica art. 4 Statuto dei lavoratori e necessità DPIA.
- Matrice di conservazione per categoria: periodo/criterio, motivazione, responsabile, procedura e prova di cancellazione, gestione dei backup e conservazioni per legge. La proposta F52 resta distinta.
- Inventario cookie/storage, finalità e durata; verificare anche hosting, push e servizi terzi nel browser reale.
- Accordi, subfornitori, regioni e garanzie di trasferimento; registrare prove e approvazione aziendale nel canale riservato.
- Confermare protezione note personali, gate documentale e confini degli archivi multisede; nessuna modifica ai dati, alle tariffe o alle policy di produzione.
- Non pubblicare questa bozza né attivare funzioni: l'approvazione tecnica e quella del titolare sono gate distinti.
