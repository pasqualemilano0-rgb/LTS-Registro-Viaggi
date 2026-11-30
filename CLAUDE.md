# CLAUDE.md — LTS Registro Viaggi

@AGENTS.md

## Note specifiche per Claude Code

- Server MCP di progetto `cloudflare-api` in `.mcp.json`; permessi e hook in `.claude/settings.json`. Non spostare `mcp__cloudflare-api__execute` in `allow` e non rimuovere gli hook: il controllo CI fallisce.
- Gli hook `PreToolUse` (guardia MCP e guardia CLI) prevalgono sulle regole `allow` e valgono in ogni modalità di permessi.
- Skill ufficiali Cloudflare: preferire `npx skills add https://github.com/cloudflare/skills` (solo skill). Il plugin `cloudflare@cloudflare` aggiunge un secondo server MCP sullo stesso URL: se installato, concedere un solo consenso OAuth Read.
- Sessioni cloud: il consenso OAuth di Cloudflare non è interattivo nel container; usare il connettore claude.ai autorizzato in sola lettura oppure chiedere il passaggio al titolare.
