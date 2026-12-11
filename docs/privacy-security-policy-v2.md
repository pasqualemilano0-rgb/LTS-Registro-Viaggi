# LTS — Politiche interne di privacy e sicurezza (bozza 2.0)
Data: 28 novembre 2026, aggiornata il 1 dicembre 2026. Stato: proposta, non approvata. Non descrive controlli come attivi senza evidenza. Nessun dato personale, credenziale o dettaglio operativo riservato deve essere aggiunto a questo repository pubblico.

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


## Allegato operativo — matrice di conservazione e basi giuridiche (proposta)
Ogni criterio qui sotto richiede l'approvazione del titolare e, ove necessario, del consulente del lavoro/privacy. Le basi indicate sono ipotesi da verificare per la finalità specifica, non una dichiarazione definitiva. Gli obblighi civilistici, fiscali, previdenziali e di lavoro vanno individuati per documento; non applicare un termine fiscale generico all'intero registro. Non avviare cancellazioni, job schedulati o migrazioni con questa PR.

| Categoria | Finalità e base da valutare (GDPR art. 6, salvo art. 9 se pertinente) | Periodo o criterio proposto | Responsabile operativo e verifica |
|---|---|---|---|
| Viaggi, clienti, servizi e importi | Gestione operativa del rapporto; b/c/f secondo necessità e obblighi | Finché necessari alla gestione e agli obblighi specifici; riesame almeno annuale e alla cessazione | Logistica incaricata; separare dati operativi da documenti obbligatori |
| Note personali correnti | Funzione personale del registro; necessità e base da verificare | Solo per la finalità del registro; riesame almeno annuale | Autista; nessuna esposizione ordinaria ad altri autisti o amministratori |
| Note per amministrazione | Comunicazione organizzativa; b/c/f da verificare | Solo finché utili alla finalità; riesame almeno annuale | Autista e amministratori autorizzati con MFA |
| Storico note sostituite/cancellate | Recupero errori e integrità; f da bilanciare, c se obbligo | 12 mesi dalla sostituzione/cancellazione (F52, proposta non attiva) | Incaricati del recupero; eccezioni motivate, verifica scadenze |
| Cedolini, CU, altri documenti | Obblighi del rapporto e fiscali; c/b, condizione art. 9 ove pertinente | Periodo imposto per il documento e necessità di accesso/consegna; da definire per categoria con consulente | Amministrazione; eliminazione/revoca distinte; rollout documentale non autorizzato |
| Conferma messa a disposizione e apertura | Evidenza della consegna e tutela dei diritti; c/f da verificare | Durata necessaria alla prova e agli obblighi specifici; non coincidente automaticamente con il PDF | Amministrazione; eventi distinti, non prova di lettura o pagamento |
| Account, profilo e ruoli | Accesso e sicurezza del servizio; b/f da verificare | Fino alla cessazione dell'abilitazione, poi conservare solo dati necessari a obblighi e sicurezza | Gestore autorizzato; revoca tempestiva, riesame |
| Sessioni e token | Autenticazione e sicurezza; b/f da verificare | Validità server, rotazione, revoca, logout; verificare durata effettiva e copie locali | Gestore accessi; nessun token nei log o nei backup pubblici |
| Log tecnici, audit e storico di recupero | Sicurezza, incidenti, integrità; f/c da verificare | Durata distinta secondo finalità e rischio; definire limite e accessi prima dell'attivazione di procedure di eliminazione | Sicurezza/gestore; minimizzare contenuti e accesso; audit legacy può includere dati di note, non dichiarare già ripulito |
| Iscrizioni push | Promemoria facoltativi; consenso ove applicabile | Finché iscrizione attiva; rimuovere alla disattivazione o scadenza, da verificare | Gestore notifiche; revoca semplice |
| Ricerche booking | Consultazione richiesta; b/f da verificare | Solo sessione di consultazione secondo il flusso applicativo; verificare eventuali log dei fornitori | Logistica/gestore; non aggiungere al registro o alle copie dei programmi navi |
| Assistenza e richieste privacy | Risposta e adempimenti; b/c/f da verificare | Finché necessarie alla gestione della richiesta e alla prova degli adempimenti; minimizzare allegati | Referente privacy; risposte e proroghe secondo art. 12 |
| Esportazioni locali PDF/CSV/JSON/ZIP/XLSX | Consegna, gestione e recupero; base secondo finalità | Secondo documento, destinazione e obblighi; copie non controllabili dalla PWA dopo il download | Destinatario autorizzato; cancellare copie non più necessarie |
| Archivio personale documenti (patente, CQC, identità, sanitari, formazione) | Funzione richiesta dall'autista; base da verificare, condizione art. 9 per dati sanitari | Finché l'autista li mantiene attivi; definire durata del cestino e cancellazione definitiva, oggi non prevista dal servizio | Autista titolare; nessun accesso amministrativo; procedura di cancellazione definitiva da approvare |
| Registro download documenti personali | Sicurezza e integrità; f da verificare | Durata distinta e limitata, da definire | Sicurezza/gestore; solo metadati tecnici, nessun contenuto |
| Contatori limiti di frequenza | Prevenzione abusi; f da verificare | Finestra di 1-15 minuti con identificativo pseudonimizzato; definire pulizia dei contatori scaduti | Gestore; nessun token o identificativo in chiaro |
| Installazioni ed eventi di sicurezza (protezione dispositivo, non attiva) | Sicurezza e prevenzione cloni; f da verificare | Da definire prima dell'attivazione; revoche e eventi conservati per audit | Sicurezza; attivazione solo dopo aggiornamento dell'informativa |
| Backup operativi | Ripristino e continuità; f/c da verificare | Rotazione proposta 30 giorni (F52) | Incaricato backup; cifratura, integrità, accesso minimo, prove di ripristino |
| Backup pre-rilascio | Rollback e verifica; f da verificare | Fino al termine verifica, massimo ordinario proposto 90 giorni (F52) | Incaricato rilascio; eccezioni motivate e riesame |

**Regole trasversali:** conservazioni legali e tutela di diritti possono giustificare eccezioni specifiche documentate; riesaminare e limitare gli accessi. Prima di attivare eliminazioni automatiche definire responsabile, evento di decorrenza, scadenza, procedura di verifica e gestione delle copie ripristinate per evitare la reintroduzione di dati cancellati. Distinguere backup codice/configurazione da backup dati/Auth/Storage. Non dichiarare un backup produttivo cifrato e ripristinabile senza evidenza della prova. La patch multisede non autorizza modifica o rimozione di archivi.

## Inventario tecnico preliminare della PWA (analisi del sorgente)
| Strumento | Funzione e durata osservata o criterio | Evidenza |
|---|---|---|
| sessionStorage | Sessione LTS e stato MFA pendente; durata server e ciclo del browser, cancellazione esplicita su logout. Finestra di validità del riferimento MFA pendente: 30 minuti, non garanzia di eliminazione fisica esattamente allo scadere | account-access.mjs |
| sessionStorage admin | Posizione dell'interfaccia associata all'account; ripristino valido per 30 minuti, non garanzia di eliminazione fisica allo scadere | amministratore/admin-position.mjs |
| localStorage | Modalità account, preferenze azioni amministrative e segnalazione di cambiamento fra schede; persistenza browser fino a rimozione | account-access.mjs, client-store.mjs, amministratore/control-center-home.mjs |
| IndexedDB registro | Record e metadati, copie e operazioni locali per sincronizzazione e recupero; fino a rimozione prevista dall'app/browser, salvaguardare modifiche non sincronizzate | client-store.mjs |
| IndexedDB sessione autista | Credenziale di rinnovo e identificativo cifrati localmente AES-GCM; chiave non estraibile; accesso solo autista, rotazione/logout; non protezione assoluta da XSS della stessa origine | driver-session-vault.mjs |
| Cache Storage | Risorse statiche PWA e sostituzione cache versionate; non documenti PDF riservati | sw.js e test documentali |
| IndexedDB protezione dispositivo (non attiva) | Chiave privata non esportabile e riferimento all'installazione, creati solo se la protezione viene attivata | security-device-vault.mjs, security-client.mjs |
| IndexedDB scadenze documenti | Riepilogo cifrato AES-GCM per account: solo tipo, data di scadenza e numero di avvisi; scadenza 45 giorni, cancellazione a logout/cambio account | shared/expiry-summary-cache.mjs |
| Cookie e servizi esterni | Nessuna scrittura document.cookie nel codice. Scansione runtime del 2 dicembre 2026 (browser mobile emulato, sito ufficiale, pagine registro, viaggi, privacy, porti, amministratore, documenti, senza accesso): 0 cookie, 0 intestazioni Set-Cookie, nessuna richiesta a host terzi; inventario non esaustivo: non coperti sessioni autenticate, ricerca booking, lettura Maps e push | controllo statico + scansione runtime non autenticata |

Classificazione: funzioni tecniche necessarie al servizio richiesto; inventario dal codice e scansione runtime non autenticata completati, da ripetere a ogni rilascio che introduca nuove memorie. Non è dimostrata l'assenza assoluta di cookie/strumenti esterni; non inserire banner di profilazione in mancanza di strumenti non tecnici, ma rivalutare se introdotti.

## Fornitori e trasferimenti — istruttoria del 28 novembre 2026
| Fornitore / funzione | Evidenza disponibile | Da confermare nel canale aziendale |
|---|---|---|
| Supabase (Auth, archivi, API, Storage) | Progetto produzione: regione primaria eu-central-1, verificata via inventario progetti; documentazione DPA e subfornitori pubblica | Accordo applicabile al rapporto LTS, servizi effettivi, regioni di log/Edge/backup e garanzie di trasferimento |
| Cloudflare (rete, sincronizzazione/Porti e servizi collegati) | Configurazione applicativa e DPA pubblico | Account, servizi, modalità di trattamento, log, subfornitori, DPA e garanzie effettive |
| GitHub Pages e GitHub Actions (hosting e CI) | Hosting statico e suite sintetica; documentazione Pages dichiara log IP per sicurezza | Termini applicabili, ruoli, durata dei log e trasferimenti; confermare nessun dato operativo/credenziale in repo o CI |
| Google Maps, terminal e servizi push | Funzioni a richiesta e notifiche opzionali descritte nella PWA | Destinatari effettivi, ruolo, informative, eventuali terze parti e garanzie; verifica reale dei flussi |

Fonti ufficiali consultate: https://supabase.com/legal/customer-resources/data-processing-addendum ; https://supabase.com/legal/customer-resources/subprocessor-list ; https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq ; https://www.cloudflare.com/cloudflare-customer-dpa/ ; https://www.cloudflare.com/gdpr/subprocessors/ ; https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages ; https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement . La presenza di DPA pubblici non certifica accettazione, applicabilità o completezza contrattuale per LTS.

## Evidenze e gate residui
- Supabase: controllo metadati di produzione in sola lettura, 6 tabelle selezionate (archivi, audit, accesso, documenti) su 6 con RLS attiva; 1 bucket documentale individuato, 0 pubblici. RLS attiva non dimostra la correttezza di tutte le policy, grant o autorizzazioni effettive.
- F52: note personali separate da quelle amministrative, durate proposte e audit legacy da verificare; nessun purge, migrazione o cambiamento dati effettuato.
- GitHub Actions verifica contratti sintetici; non sostituisce il collaudo autentico dei documenti o un controllo nel browser reale.
- La prova di ripristino dati/Auth/Storage, le evidenze contrattuali, la validazione della matrice, il ruolo del titolare e l'approvazione aziendale rimangono aperti. Non dichiarare conformità GDPR certificata.
- Moduli documentali: prima dell'uso effettivo verificare che l'informativa pubblicata descriva cedolini, CU e archivio personale (incluse categorie particolari). Se i moduli risultano già abilitati, il titolare decide se sospenderli o pubblicare tempestivamente un'informativa approvata.
- Backup: nessun backup dati/Auth/Storage di produzione risulta certificato; il piano gratuito non include backup automatici scaricabili e i file Storage non sono compresi nei dump del database. Il titolare approva la procedura di copia cifrata e la prova di ripristino con dati sintetici prima dell'uso dei documenti.
- Decisione finale: mantenere PR draft, non pubblicare fino ad approvazione e completamento delle informazioni. Nessuna modifica a produzione, nessun nuovo ambiente/costo, nessuna riattivazione CircleCI o LTS Cloud.

## Standard operativo di base LTS — proposta del 1 dicembre 2026
Questa baseline interna è una soglia di accettazione tecnica proposta, non un elenco di misure minime legali universali né una certificazione GDPR. Va integrata in base ai rischi effettivi (artt. 5, 25 e 32 GDPR). Per ogni controllo registrare esito PASS / FAIL / BLOCKED / NON APPLICABILE con motivazione, data, responsabile ed evidenza riservata. Nessun controllo è dichiarato operativo per il solo fatto di essere elencato.

| Area | Soglia interna proposta | Evidenza richiesta |
|---|---|---|
| Accessi | Account individuali, privilegi minimi, MFA amministrativa e degli account infrastrutturali privilegiati, revoca tempestiva delle sessioni e degli accessi cessati | Test di accesso negato, isolamento tra autisti, revoca e MFA |
| Dati e documenti | Minimizzazione; separazione note personali, note amministrative e documenti; RLS e autorizzazione server; Storage privato; nessun documento riservato in cache statica, log o repository | Test negativi di accesso diretto e incrociato, verifica runtime autenticata; valutazione specifica dei dati sanitari prima del relativo trattamento |
| Trasporto e segreti | HTTPS, segreti privilegiati esclusivamente lato server o in secret store, nessun segreto in client, PDF pubblici di test, log o CI; CORS/CSP e limitazione abusi | Scansioni e test mirati, revisione configurazioni senza esporre valori |
| Modifiche software | Pull request, controlli obbligatori GitHub Actions, scansioni Gitleaks e Semgrep disponibili, ESLint e regressioni pertinenti; nessun bypass dei gate | CI sul commit finale, piano di rollback e verifica dopo rilascio; nessuna dipendenza obbligatoria da Strix o servizi a pagamento |
| Continuità | Copia cifrata e con accesso ristretto di database, Auth e oggetti Storage; proposta di frequenza almeno settimanale e prima dei rilasci che possono incidere sui dati, da adeguare al rischio e alla perdita dati tollerabile | Checksum, inventario copie e prova di ripristino isolata prima di dichiarare la procedura operativa; proposta di riesame trimestrale |
| Conservazione | Matrice per categoria, finalità e obblighi; riesame annuale e alla cessazione; nessuna scadenza automatica non approvata | Approvazione del titolare e prova della procedura di cancellazione e gestione delle copie |
| Incidenti e diritti | Canale di segnalazione verificato, contenimento e registro incidenti; gestione delle richieste degli interessati secondo i termini applicabili | Referente individuato, esercitazione e procedura documentata; valutazione notifica secondo artt. 33–34 |
| Governance privacy | Titolare e recapiti verificati, informative coerenti con i flussi effettivi, basi giuridiche, fornitori e trasferimenti, valutazione DPO/DPIA e adempimenti lavoro ove applicabili | Approvazione aziendale documentata; nessuna presunzione di liceità, nessuna riduzione dei gate esistenti |

Le frequenze sono proposte organizzative, non obblighi normativi o automazioni attivate. Eventuali rischi residui vanno valutati dal titolare; non utilizzare l'accettazione tecnica per derogare a obblighi giuridici. Conservare gli esiti e le prove riservate fuori dal repository pubblico. Non attivare nuovi servizi, purge, configurazioni o funzioni con questa modifica documentale; mantenere la PR in bozza fino ai gate già previsti.

Riferimenti: https://www.garanteprivacy.it/temi/cybersecurity/misure-di-sicurezza ; https://eur-lex.europa.eu/eli/reg/2016/679/oj/?locale=it .

## Integrazione 11 dicembre 2026 — sessioni amministrative
- Funzione attiva in `main`: scadenza della sessione amministrativa dopo 15 minuti di inattività (`shared/admin-idle.mjs`), verificata prima di ogni interazione; bozze e caricamenti in corso azzerati al logout. Il server continua a verificare sessione, ruolo e MFA a ogni richiesta.
- Da approvare dal titolare: se 15 minuti sia il valore definitivo e se vada documentato nella procedura interna di accesso.
- Nessuna nuova memoria locale, cookie o fornitore introdotti dalle modifiche successive al 2 dicembre 2026 (inserimento viaggi più rapido, Documenti paghe nella dashboard, dipendenze, Porti): verifica statica sul codice di `main`.
