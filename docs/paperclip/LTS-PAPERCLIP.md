# Paperclip per LTS
Stato: proposta documentale, non installato né attivato. Prima di un eventuale avvio, verificare versione e integrità del pacchetto, requisiti Node, costo e permessi; usare una versione fissata, non avvio automatico. Installazione e configurazione richiedono approvazione separata del titolare.
Clone locale: git clone https://github.com/pasqualemilano0-rgb/LTS-Registro-Viaggi.git ~/lts-pubblico
Company goal: mantenere sicurezza, stabilità e prestazioni di LTS Registro Viaggi senza costi aggiuntivi, con modifiche incrementali, test e rollback.
Workspace: progetto "LTS pubblico" su ~/lts-pubblico con adapter Claude Code o Codex; AGENTS.md e CLAUDE.md del repo restano la fonte delle regole.
Regole agenti: nessun merge, deploy, migrazione, rotazione chiavi, eliminazione risorse o modifica permessi senza autorizzazione esplicita del titolare; le PR si aprono, non si uniscono; GitHub Actions solo sul pubblico; Cloudflare e Supabase solo in lettura; nessun Wrangler per deploy; nessun nuovo servizio a pagamento o ambiente; nessun segreto nei resoconti; handoff finale per ChatGPT Work.
Impostazioni: budget basso per agente, approvazioni attive per strategia del CEO e assunzioni, heartbeat lento o manuale, solo CEO + 1 sviluppatore all'inizio.
