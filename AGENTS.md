# AGENTS.md

## Project Context

This is a Base44 app repository. Treat it as user-owned application code, keep changes focused on the user's request, and preserve existing project conventions.

Start with `README.md` for local setup, environment variables, and publish workflow.

## Base44 References

- CLI overview: https://docs.base44.com/developers/references/cli/get-started/overview.md
- Agent skills: https://docs.base44.com/developers/backend/overview/skills.md

If your agent supports Agent Skills, install or update Base44 skills before Base44-specific work:

```bash
npx skills add base44/skills
```

## Key Files

- `src/`: frontend application source.
- `src/api/base44Client.js`: frontend Base44 SDK client.
- `vite.config.js`: Vite config and Base44 Vite plugin setup.
- `.env.local`: local-only environment values; never commit secrets.

## Working Notes

- Use `base44 dev` as the default local development command when you need the local Base44 backend. It can run the backend and frontend together.
- When docs or code mention the frontend being started automatically, that usually means the Base44 project config includes `site.serveCommand`, for example `"serveCommand": "npm run dev"` in `base44/config.jsonc`.
- Use `npm run dev` only for frontend-only work against the hosted Base44 backend.
- Prefer the existing Base44 CLI workflow over adding new npm scripts for Base44-specific tasks.
- Reuse the existing SDK client and Vite plugin patterns before adding new Base44 integration paths.
- Run the relevant checks from `package.json` before finishing code changes.

# Gameix

Read `GAMEIX.md` for shared rules. This workspace remains neutral until Gameix approves the design and activates one starter. Then read the active starter's guide under `src/engine/` and the docs it points to; ignore other starters.

## Base44 sandbox commands

In a Base44 app the sandbox has Node 24.22.1, but Base44's bash tool refuses any command that runs `node`, runs a TypeScript file or edits with `sed`, and the whole command is lost. Keep them out of every command, including `node --version` before a read. Edit files with `find_replace` or `write_file`.

## Checks

Run exactly `npm run check` as its own command: no file reads or other commands chained with it, and no pipes, redirects or `cd` around it. It runs lint, typecheck and build, keeps going when a step fails and exits non-zero if any failed, so one run shows every error. Fix everything it reports. Write the planned files first and run it once when the implementation is complete, before the first preview check if you do one, not after each file. Run it again before finishing only if code changed since.

Do not write unit tests or test files unless the user asks for them; check the game in the running preview instead. Report what you observed in the running game separately from the build results.
