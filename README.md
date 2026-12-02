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

Writ Community has a built-in login. Accounts live in the server's SQLite database (`DB_PATH`), with scrypt-hashed passwords. There is no sign-up page: whoever runs the server creates every account from the command line. An account is an email (`ada@lab.org`) or a plain username (`admin`); passwords need 8+ characters.

### The first account: admin

A fresh database starts with one account, `admin`:

- **Choose its password:** set `ADMIN_PASSWORD=...` in `.env` before the first start.
- **Or leave it unset:** the server makes a random one and prints it once. Find it with `docker compose logs writ | grep password`.

`ADMIN_PASSWORD` is read only on that first start, when the database is empty. Changing it later does nothing; use `passwd` (below).

### Add people, change passwords, remove people

With compose, run these in the project folder (`podman compose` works the same):

| To | Run |
|---|---|
| Add a person | `docker compose exec writ node apps/server/src/auth/users.ts add ada@lab.org "Ada Lovelace"` |
| Change a password | `docker compose exec writ node apps/server/src/auth/users.ts passwd ada@lab.org` |
| Remove a person | `docker compose exec writ node apps/server/src/auth/users.ts remove ada@lab.org` |

`add` and `passwd` then ask for the password: type it and press Enter. It is shown as you type. To avoid that, or from a script, pipe it in with `-T`:

```sh
printf '%s' 'a long password' | docker compose exec -T writ node apps/server/src/auth/users.ts passwd ada@lab.org
```

- `add` on an existing account updates it: a new password, and the name if you give one (no name keeps the current one).
- `passwd` changes only the password of an existing account.
- `add` with a new password, `passwd` and `remove` sign the person out everywhere, and close their open editor tabs within seconds.
- `remove` also revokes their agent keys. Their papers stay; adding the same email again gives them back.

Without a container (`pnpm dev`, or a server run by hand), run the same commands from `apps/server` as `node src/auth/users.ts ...`, with the same `DB_PATH` as the server.

A sign-in lasts 30 days. Five wrong passwords for one email lock it for 15 minutes. People share papers with each other by email. `MAX_PAPERS` optionally caps papers per person (unset or 0 = no limit).

### Sign in with GitHub or ORCID

Optional, configured like Discord. They sign in only accounts that already exist, matched by a verified email:

- **GitHub**: create an OAuth App (Settings > Developer settings), callback URL `<WEB_ORIGIN>/login/github`, and set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. The account's primary verified email is used.
- **ORCID**: register a public API client (orcid.org > Developer tools), redirect `<WEB_ORIGIN>/login/orcid`, and set `ORCID_CLIENT_ID` and `ORCID_CLIENT_SECRET` (`ORCID_URL=https://sandbox.orcid.org` for a test server). ORCID shares no email unless the person made one public, so others are told to do that first.

### Extensions

`WRIT_EXTENSIONS` lists modules (comma separated paths) loaded before the server starts. Each default-exports a function that receives `writ` (see `apps/server/src/extensions.ts`) and registers what it adds:

- `providers`: sign-in services (id → `IdentityProvider`, served at `/login/<id>`).
- `passwordChecks`: password hashes imported from another service. bcrypt (Supabase and most others) needs none. Writ replaces an imported hash with its own on the first right sign-in.
- `routes`: name → handler, served at `POST /api/papers/<id>/x/<name>`. The handler gets the person, the paper's id, its stored HTML and the JSON body (at most 1 MB, which it checks itself); what it returns is sent as JSON.
- `models`: chat models the server runs, id → `{ label, ask, offered? }`. The sidebar lists them by label next to the bring-your-own-key ones, with no key in the browser. `offered(person)` decides who sees one: to anyone else it does not exist, in the sidebar or at its route. `GET /api/models` lists those offered to the signed-in person.
- `historyFilters`: each narrows the history rows a person sees.

Writ checks the sign-in and access to the paper before calling an extension, and gives it the stored paper, never the browser's copy. An extension refuses with an `HttpError` (its status and message reach the person, e.g. 402). Writ itself knows nothing of what an extension does.

If a listed module is missing or throws, the server refuses to start.

### Sign in with Discord

Optional. In the [Discord Developer Portal](https://discord.com/developers/applications), open your application's OAuth2 page: put its client id and secret in `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`, and add the redirect `<WEB_ORIGIN>/login/discord` (the first address in `WEB_ORIGIN`, e.g. `https://your.host/login/discord`). The sign-in page then shows "Sign in with Discord" (not under `pnpm dev`, where any name signs in).

A Discord account signs in to the Writ account with its verified email:

- With `DISCORD_GUILD_ID` (a Discord server's id), only members of that server sign in with Discord, and their account is created on their first sign-in.
- Without it, Discord signs in only accounts already added with `users.ts`.

An account created through Discord has no password; `passwd` gives it one.

Once someone has signed in with Discord, papers can be shared with them by Discord name as well as by email: the Share dialog lists every Discord member who has signed in (names only, never their emails), and `@username` or their name, if no one else has it, works in the field too. Someone who left the Discord server drops off the list the next time they try to sign in with Discord; `users.ts remove` takes them off at once.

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

- Nothing is pushed to `main` directly. Features and fixes collect on one open release branch, named for the version it will release, `x.y.z`: commit to it, or open a pull request against it, not against `main` (retarget a contributor's pull request to it). In `x.y.z`, `y` is the major step and `z` the minor one (`0.1.1` after `0.1.0`; `z` for fixes and small features, `y` for features that change the format or API; `1.0.0` only when the format and API are stable).
- When opening the branch: `pnpm release x.y.z` sets the version (no commit, no tag) and you add the version's entry at the top of `apps/web/lib/changelog.ts`; every change on the branch adds a line to that entry. Before each push run `pnpm typecheck` and `pnpm test` (see CONTRIBUTING.md for the memory cap), commit, push.
- Pushing the branch runs `.github/workflows/branch.yml`: it checks that the branch name, `package.json` and the newest changelog entry agree, that the tag is free, and that typecheck and tests pass. If they do, it opens the pull request against `main`.
- The pull request stays open while the release collects changes; its description lists them all. Merge it when you want to release: merging runs `.github/workflows/release.yml`, which tags `vX.Y.Z` on the merge commit and creates the GitHub release.
- One-time GitHub setup (Settings): Actions > General > "Allow GitHub Actions to create and approve pull requests". Branch rulesets on `main` need a paid plan, so nothing enforces the no-push rule: it is a rule for people and for agents. Never push to `main`.
- Tag the container image with that version and the short commit: `podman build -t writ:$(node -p "require('./package.json').version") .`
- Saved papers have their own compatibility story: `migrateHeader` upgrades old papers. If the format changes, add a migration there; the app version alone does not carry it.

## Deliver with podman (or docker)

One image runs both apps: the web app on `WEB_PORT` (8543) and the API/collaboration server on `SERVER_PORT` (8544). compose also builds and runs rocs, the LaTeX and PDF compiler, straight from its git repository (no checkout needed, and no port published). Ports and addresses live in `.env` (copy `.env.template`); compose reads it for both the build and the run:

```sh
cp .env.template .env
podman compose up --build -d                                             # or: docker compose up --build -d
```

Open http://localhost:8543 and sign in as `admin`, with `ADMIN_PASSWORD` from `.env` or the password the first start prints. To add people and change passwords, see [Accounts](#accounts). Without compose:

```sh
podman build -t writ .                     # docker: docker build -f Containerfile -t writ .
podman run -d --name writ -p 8543:8543 -p 8544:8544 -v writ-data:/data --env-file .env writ   # export needs ROCS_URL: a rocs service it can reach
```

Ready-made images: `.github/workflows/images.yml` builds `ghcr.io/<owner>/writ` on every push to `main`, or by hand (Actions > Images > Run workflow). One image serves any host: the addresses below are set when the container runs. rocs publishes its own image, `ghcr.io/rash-framework/rocs` (listens on 8545).

To serve it from a host other than localhost, set `PUBLIC_API_URL`, `PUBLIC_COLLAB_URL` and `WEB_ORIGIN` in `.env` to the addresses browsers will use and restart (no rebuild: the web app reads them when it starts; the old names `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_COLLAB_URL` still work), and put it behind HTTPS: the sign-in cookie is `Secure` in production, so plain http only works on localhost. `AGENT_TOKENS` and `MAX_PAPERS` are described in `.env.template`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Contributions need a signed [CLA](CLA.md).

## Licence

Writ Community is licensed under the [EUPL-1.2](LICENSE). `packages/rash` is under the [ISC licence](packages/rash/LICENSE), like the original RASH. Contributions are accepted under a [Contributor Licence Agreement](CLA.md).
