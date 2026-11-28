# Collaudo del repository pubblico LTS

## Percorso standard

GitHub Actions è il percorso obbligatorio e riproducibile per le pull request
del repository pubblico. Il workflow `LTS CI continuity candidate` conserva
cinque job: regressione applicativa, Booking TFG/autenticazione, snapshot
CNT/TFG/SCT, contratto Cloudflare Publisher e browser Chromium/WebKit.

I job lavorano soltanto su sorgente, fixture e mock sintetici del runner. In
particolare, i controlli documentali eseguono il vero handler Edge in VM con
JWT, sessione, MFA, RLS e Storage simulati: verificano isolamento A/B,
conferma prima del PDF, persistenza idempotente, revoca, sessioni revocate e
rifiuto degli accessi anonimi. Non inviano JWT, PDF o richieste al progetto
Supabase QA, a LTS TEST o alla produzione.

Il workflow manuale `QA release LTS Autisti — Fase 1` è mantenuto come suite
offline: non è un rilascio e non esegue smoke HTTP esterni.

## Stato QA remoto

Il progetto Supabase QA, le funzioni Edge, gli account e lo Storage restano
conservati e non vengono cancellati né modificati da questo percorso. I file
e le procedure di backup restano nel repository. Cloudflare LTS TEST non fa
parte del collaudo e non deve essere ripristinato.

Un futuro collaudo autentico con account sintetici, qualora autorizzato,
rimane una certificazione distinta: non è sostituito dai mock e non abilita il
rilascio produttivo. L'attivazione dei documenti di paga resta intenzionalmente
list-only finché tale certificazione non sarà completata.

## Dipendenze e sicurezza della pipeline

Il repository non contiene un manifest di dipendenze npm dell'applicazione.
Le azioni GitHub sono fissate a SHA e l'immagine Playwright a digest; il test
`qa-ci-github-actions-standard.test.mjs` ne controlla la presenza. Playwright
è fissato alla stessa versione dell'immagine per i browser sintetici. Non si
aggiungono package, runner, servizi, segreti o costi.

Ogni PR deve riportare lo SHA, il link all'esecuzione Actions e distinguere
chiaramente PASS automatici da eventuali BLOCKED di certificazione reale.
