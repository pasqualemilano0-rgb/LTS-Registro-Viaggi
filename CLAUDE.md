# CLAUDE.md — LTS Registro Viaggi

@AGENTS.md

## Note specifiche per Claude Code

- Il server MCP di progetto `cloudflare-api` è definito in `.mcp.json`; permessi e hook read-only in `.claude/settings.json`. Non spostare `mcp__cloudflare-api__execute` in `allow`.
- Skill ufficiali Cloudflare (facoltative): `/plugin marketplace add cloudflare/skills` e `/plugin install cloudflare@cloudflare`.
- Nelle sessioni cloud il consenso OAuth di Cloudflare non è interattivo: usare il connettore claude.ai autorizzato in sola lettura oppure chiedere il passaggio manuale al titolare.
