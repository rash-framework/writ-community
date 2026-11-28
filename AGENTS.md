# AGENTS.md

Writ: an HTML-first WYSIWYG editor for scientific articles, based on RASH (Research Articles in Simplified HTML). See `README.md` for setup and `CONTRIBUTING.md` for how to work on it.

## Layout

pnpm workspace (Node >= 24, TypeScript run directly by Node in the server).

- `apps/web`: Next.js 16 + React 19 + Tailwind 4 (homepage `/`, editor `/editor/:paper`)
- `apps/server`: Node + Hocuspocus (Yjs collab, attributed change log, REST + MCP for agents, SQLite). `src/auth/`: built-in login, accounts CLI, keys; `src/import/`: LaTeX and DOCX import
- `packages/rash`: RASH ⇄ ProseMirror schema, outline. Where RASH lacks markup Writ needs: `packages/rash/RASH-GAPS.md`
- Paper styles (CSS, editor CSS, field schema) live in `rash-framework/styles` (expected at `../styles`, linked from `apps/web`). Compiler (RASH → LaTeX, later PDF/DOCX/XML) lives in its own repo, `rash-framework/compiler` (expected at `../compiler`, linked from `apps/server` and `apps/web`). Anything that turns RASH into another format belongs there, not here.
- Ports and addresses come from the root `.env` (see `.env.template`); never hardcode them.

## Commands

```sh
pnpm install
pnpm dev         # web :8543, server :8544
pnpm test        # node --test in every package (memory cap: see below)
pnpm typecheck
pnpm build
```

Run a single package with `pnpm --filter @writeditor/<server|web|rash> <script>`.

## Rules

- RASH HTML is the source of truth. Never add a storage format that cannot round-trip to RASH; the `packages/rash` tests enforce this.
- Every change must carry an actor (person or agent). Keep edits attributed.
- Run `pnpm typecheck` and `pnpm test` before declaring work done.
- **Run `pnpm test` (and any `node --test`) only under a memory cap.** The web tests (`apps/web/lib/editor.test.ts`) can grow a Node process to ~27 GB in under a minute, which has frozen machines. Linux: `systemd-run --user --scope -q -p MemoryMax=4G -p MemorySwapMax=0 pnpm test`. macOS/other: `NODE_OPTIONS=--max-old-space-size=4096 pnpm test`. Never re-run an interrupted `pnpm test` without the cap.
- Commit only when asked. Never push to `main` or commit on it: work goes on an `x.y.z` branch (README "Versioning"). Never `git push --force` or `gh pr merge`.

## Editing papers

When you edit a RASH paper (an `.html` paper, an export, or `packages/rash/src/sample.html`) or write markup for the editor, follow [packages/rash/SKILL.md](packages/rash/SKILL.md): the allowed elements, patterns and what the server rejects. Agents connected through the Writ MCP endpoint get the same file automatically.
