# Piano miglioramenti sicurezza (dicembre 2026)

Documento pubblico: nessun dato di account, risorse o credenziali.

## Già presenti (verificati nel repository)
- RLS: `tests/qa-rls-static-guard.test.mjs` (RLS su ogni tabella pubblica, `search_path` fissato nelle SECURITY DEFINER, allowlist di grant e policy).
- Segreti: `scripts/security-gitleaks.sh` eseguito dalla CI ad ogni PR; job `security-postgres-isolated` su database sintetico.

## Introdotti con questa PR
- Chiusura automatica della sessione amministratore dopo 15 minuti senza input (`shared/admin-idle.mjs`); il server continua a verificare ogni richiesta.
- `.github/dependabot.yml`: aggiornamenti mensili delle sole GitHub Actions, massimo 2 PR aperte.

## Esplicitamente NON abilitato
- Passkey per gli amministratori: resta disattivata finché il titolare non la richiede.

## Da pianificare (richiedono decisione del titolare o lavoro lato server)
1. Anti-Clone: da `shadow` a `enforce` in modo graduale, prima per gli amministratori.
2. Audit e avvisi su caricamento, pubblicazione e revoca dei documenti paghe; limiti di frequenza su download PDF e tentativi MFA nelle Edge Functions.
3. Nuova conferma MFA (step-up) prima di pubblicare o revocare documenti paghe.
4. Prova di ripristino trimestrale dei documenti paghe, con esito scritto.
5. Rimozione di `unsafe-inline` dagli attributi di stile: oggi bloccato dai test CSP e dall'uso di `style` da JavaScript; guadagno limitato.

## Rollback
`git revert` del merge: ripristina la sessione senza scadenza per inattività e rimuove Dependabot. Nessun dato o backend toccato.
