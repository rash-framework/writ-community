# Writ

[![CI](https://github.com/rash-framework/writ-community/actions/workflows/branch.yml/badge.svg)](https://github.com/rash-framework/writ-community/actions/workflows/branch.yml) [![Release](https://img.shields.io/github/v/release/rash-framework/writ-community)](https://github.com/rash-framework/writ-community/releases) [![Licence: EUPL-1.2](https://img.shields.io/badge/licence-EUPL--1.2-blue)](LICENSE)

An HTML-first WYSIWYG editor for scientific articles, based on [RASH](https://github.com/rash-framework/rash) (Research Articles in Simplified HTML). It is a modern rewrite of [RAJE](https://github.com/rash-framework/raje-app).
The paper is RASH HTML from the first keystroke: what you see is the article itself, not a copy for display. Co-authors and their agents edit the same paper live, every change is attributed, and papers export to RASH, LaTeX and PDF.

Where RASH has no markup for something Writ needs, the closest allowed form is used and listed in [packages/rash/RASH-GAPS.md](packages/rash/RASH-GAPS.md).

## Features

- WYSIWYG RASH editor: sections, figures, tables, maths, footnotes, references
- Live collaboration, comments, suggesting mode
- Unlimited history and compare, every change attributed
- Import LaTeX and Word; export RASH, LaTeX and PDF (printed by rocs on the server, optionally anonymized for blind review)
- Paper styles from [rash-framework/styles](https://github.com/rash-framework/styles): RASH, arXiv, Cambridge, CEUR-WS, OUP
- Agent functionalities: your own agents over MCP or HTTP, and AI in the sidebar with your own API key
- Built-in accounts, managed by the operator
- Self-hosted: one container, settings in one `.env` file

## Layout

```
apps/web        Next.js 16 + React 19 + Tailwind 4: homepage (/) and editor (/editor/:paper)
apps/server     Node 24 + Hocuspocus: Yjs collaboration, attributed change log, REST + MCP for agents
apps/vscode     VS Code / VSCodium extension: edit a paper's RASH HTML as yourself
packages/rash   RASH ⇄ ProseMirror schema, outline (semantic index)
```

Two sibling repos are linked in, checked out next to this one:

- [rash-framework/rocs](https://github.com/rash-framework/rocs): RASH HTML → LaTeX (PDF, DOCX, XML to follow). Anything that turns RASH into another format belongs there.
- [rash-framework/styles](https://github.com/rash-framework/styles): paper styles (page CSS, editor CSS, style fields).

## Develop

Requires Node 24 and pnpm (`corepack enable`).

```sh
pnpm install
cp .env.template .env   # optional: ports and addresses (defaults: web :8543, server :8544)
pnpm dev            # web on http://localhost:8543, server on :8544 (agent token: dev-agent-token)
pnpm test           # RASH round-trip, server edit/attribution tests
pnpm typecheck
```

Styles come from npm (`@rash-framework/styles`). LaTeX and PDF export need the rocs service at `ROCS_URL` (default http://localhost:8545); run it from a rocs checkout, with Chrome or Chromium installed for PDFs:

```sh
git clone https://github.com/rash-framework/rocs ../rocs && (cd ../rocs && corepack pnpm install && node engine/server.ts)
```

`pnpm dev` signs in any name without a password: use two names in two windows on the same paper to see live collaboration.

## Accounts

Writ Community has a built-in login: accounts live in the server's SQLite database (`DB_PATH`), with scrypt-hashed passwords. There is no sign-up page; the server's operator adds people. A fresh database starts with one account, `admin`. Its password is `ADMIN_PASSWORD` from `.env` if set; otherwise a random one that the server prints once on its first start (`podman compose logs writ`). `ADMIN_PASSWORD` is only read then: change the password later with `node apps/server/src/auth/users.ts passwd admin`.

Accounts are an email or a plain username:

```sh
cd apps/server
node src/auth/users.ts add ada@lab.org "Ada Lovelace"  # type the password (8+ characters), Enter, then Ctrl-D; running it again updates name and password and signs them out
node src/auth/users.ts passwd ada@lab.org              # a new password only (name kept); signs them out
printf '%s' 'a long password' | node src/auth/users.ts passwd ada@lab.org   # or pipe it in (in the container: compose exec -T)
node src/auth/users.ts remove ada@lab.org           # ends their sessions and revokes their keys; their papers stay
```

A sign-in lasts 30 days. Five wrong passwords for one email lock it for 15 minutes. People share papers with each other by email. `MAX_PAPERS` optionally caps papers per person (unset or 0 = no limit).

## Connect an agent

```sh
# Claude Code (MCP), one paper per key: open the paper, Agent panel, "Create a key for this paper" gives the command.
# One paper with the shared dev token:
claude mcp add --transport http writ http://localhost:8544/mcp/demo \
  --header "Authorization: Bearer dev-agent-token"   # acts as "Agent" (dev); in production AGENT_TOKENS=name:token names it

# Plain HTTP: every tool is one operation (list them, with JSON Schemas, at GET /api/ops)
curl localhost:8544/api/ops
curl -X POST localhost:8544/api/papers/demo/ops/edit_text -H "Authorization: Bearer dev-agent-token" \
  -d '{"key":"introduction","find":"old words","replace":"new words"}'
curl localhost:8544/api/papers/demo/outline
```

## Versioning

One version for the whole app, [SemVer](https://semver.org) `0.x` while the paper format and API can still change. The root `package.json` holds it; the workspace packages are private and keep their own numbers, which mean nothing.

- Nothing is pushed to `main` directly. Every feature or fix goes on a branch named for the version it releases, `x.y.z`, where `y` is the major step and `z` the minor one (`0.1.1` after `0.1.0`; `z` for fixes and small features, `y` for features that change the format or API; `1.0.0` only when the format and API are stable).
- On that branch: `pnpm release x.y.z` sets the version (no commit, no tag), add the version's entry at the top of `apps/web/lib/changelog.ts`, run `pnpm typecheck` and `pnpm test` (see CONTRIBUTING.md for the memory cap), commit, push.
- Pushing the branch runs `.github/workflows/branch.yml`: it checks that the branch name, `package.json` and the newest changelog entry agree, that the tag is free, and that typecheck and tests pass. If they do, it opens the pull request against `main`.
- You review and merge the pull request. Merging runs `.github/workflows/release.yml`, which tags `vX.Y.Z` on the merge commit and creates the GitHub release.
- One-time GitHub setup (Settings): Actions > General > "Allow GitHub Actions to create and approve pull requests". Branch rulesets on `main` need a paid plan, so nothing enforces the no-push rule: it is a rule for people and for agents. Never push to `main`.
- Tag the container image with that version and the short commit: `podman build -t writ:$(node -p "require('./package.json').version") .`
- Saved papers have their own compatibility story: `migrateHeader` upgrades old papers. If the format changes, add a migration there; the app version alone does not carry it.

## Deliver with podman (or docker)

One image runs both apps: the web app on `WEB_PORT` (8543) and the API/collaboration server on `SERVER_PORT` (8544). compose also builds and runs rocs, the LaTeX and PDF compiler, straight from its git repository (no checkout needed, and no port published). Ports and addresses live in `.env` (copy `.env.template`); compose reads it for both the build and the run:

```sh
cp .env.template .env
podman compose up --build -d                                             # or: docker compose up --build -d
podman compose exec writ node apps/server/src/auth/users.ts passwd admin   # new admin password on stdin
```

Open http://localhost:8543 and sign in as `admin` with the password the first start prints (`ADMIN_PASSWORD` in `.env` sets it instead; else find it with `podman compose logs writ | grep password`; the `exec` line above replaces it). Without compose:

```sh
podman build -t writ .                     # docker: docker build -f Containerfile -t writ .
podman run -d --name writ -p 8543:8543 -p 8544:8544 -v writ-data:/data --env-file .env writ   # export needs ROCS_URL: a rocs service it can reach
```

To serve it from a host other than localhost, set `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_COLLAB_URL` and `WEB_ORIGIN` in `.env` to the addresses browsers will use, rebuild (the `NEXT_PUBLIC_*` values are baked into the web app; without compose pass them as `--build-arg`), and put it behind HTTPS: the sign-in cookie is `Secure` in production, so plain http only works on localhost. `AGENT_TOKENS` and `MAX_PAPERS` are described in `.env.template`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Contributions need a signed [CLA](CLA.md).

## Licence

Writ Community is licensed under the [EUPL-1.2](LICENSE). `packages/rash` is under the [ISC licence](packages/rash/LICENSE), like the original RASH. Contributions are accepted under a [Contributor Licence Agreement](CLA.md).
