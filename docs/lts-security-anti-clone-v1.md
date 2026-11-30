# LTS Security Anti-Clone V1.0 — candidato

## Obiettivo e perimetro
Una PWA pubblica è copiabile. Questa patch riduce il rischio di una copia non modificata, di un'origine errata e di una configurazione che indirizzi le credenziali o i documenti verso un servizio diverso. Non è un'attestazione del dispositivo e non prova che un client remoto esegua codice originale.

## Controlli introdotti
- Registro e amministrazione: controllo locale dell'URL canonico prima dell'inizializzazione, e controllo ripetuto nel trasporto account prima di inviare credenziali o token.
- Documenti e recupero password: il loader non importa i moduli applicativi da origini non autorizzate. Il messaggio non contiene form e indirizza sempre al sito ufficiale; anche il link della protezione anti-frame è canonico.
- Account: HTTPS, host esatto, porta standard, percorso specifico per ciascun servizio, nessuna credenziale/query/frammento nell'endpoint.
- Documenti: host Auth esplicitamente selezionato per produzione o QA esistente; entrambi i servizi devono usare lo stesso progetto. Redirect HTTP rifiutati e referrer soppresso.
- Nessuna richiesta di rete aggiuntiva per il controllo dell'origine. Non vengono cancellati IndexedDB, bozze, cache, sessioni o dati degli utenti. Nessuna modifica alle politiche offline o al Service Worker.

## Ambiente e confini
L'origine ufficiale è https://pasqualemilano0-rgb.github.io/LTS-Registro-Viaggi/.
Le prove browser già esistenti usano origini loopback (localhost, 127.0.0.1, ::1): restano consentite dalla guardia UI, non costituiscono un'autorizzazione lato server. L'origine QA già esistente è distinta; la guardia account richiede esplicita configurazione QA e relativo endpoint Auth. Il controllo di host/percorso lato client è aggirabile modificando il codice; due siti sul medesimo host GitHub Pages condividono l'origine e lo storage. Il percorso non è un confine di sicurezza.

Restano indispensabili JWT verificati, sessioni revocabili, autorizzazioni server, MFA admin, RLS e bucket privati. CORS/Origin non dimostrano l'identità di un client HTTP. Non inviare mai segreti al frontend. Il codice delle Edge Functions dei documenti contiene già controlli di origine; questa PR non li sostituisce e non li distribuisce.

## Collaudo e rollback
Eseguire i workflow PR già esistenti, inclusi i nuovi test di policy e i casi Chromium con host sintetico ostile. Non avviare richieste ai servizi reali durante i test sintetici. Prima di eventuale merge verificare la compatibilità con PR #247 e con la PWA effettivamente pubblicata, anche offline Android e WebKit. Il rollback di questa PR è un normale revert Git del commit di integrazione: non introduce migrazioni o modifiche al database. Nessun merge/deploy autorizzato da questa PR.

## Fase successiva (non implementata)
Passkey WebAuthn con verifica server, binding crittografico di sessione con una chiave non esportabile, protezione anti-replay verificata server-side, gestione revoca installazioni, firma delle release con chiave custodita fuori dal frontend. Occorrono compatibilità con i flussi di autenticazione e recupero, un piano di rollout e test specifici; non introdurre pseudo-attestazioni, identificativi hardware, fingerprint invasivi o blocchi che possano perdere le bozze. Un manifest hash non firmato o un controllo solo JavaScript non è una garanzia anti-clonazione. Non riattivare WebAuthn precedentemente rimosso dal flusso documenti senza una decisione esplicita.