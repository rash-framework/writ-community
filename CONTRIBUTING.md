# Contributing to Writ Community

Thanks for helping. Bug reports and ideas: [open an issue](https://github.com/rash-framework/writ-community/issues). Code: open a pull request.

## Set up

Writ needs Node 24, pnpm (`corepack enable`) and two sibling repos next to this one:

```sh
git clone https://github.com/rash-framework/styles.git ../styles && (cd ../styles && pnpm install && pnpm build)
git clone https://github.com/rash-framework/rocs.git ../rocs && (cd ../rocs && pnpm install)
pnpm install
cp .env.template .env   # optional: ports and addresses
pnpm dev                # web http://localhost:8543, server :8544; any name signs in
```

## Before you open a pull request

```sh
pnpm typecheck
NODE_OPTIONS=--max-old-space-size=4096 pnpm test     # macOS / any OS
systemd-run --user --scope -q -p MemoryMax=4G -p MemorySwapMax=0 pnpm test   # Linux
```

Always run the tests under a memory cap: the editor tests can grow one Node process to tens of GB when something goes wrong.

- RASH HTML is the source of truth: anything stored must round-trip to RASH (`packages/rash` tests check it).
- Every change in a paper carries an actor (a person or an agent).
- Ports and addresses come from `.env`; don't hardcode them.
- Keep pull requests small and say what they change and why. CI runs typecheck and tests on every pull request.

Releases are cut by the maintainer (README, "Versioning"); you don't need to bump versions or edit the changelog.

## Licence and CLA

Writ Community is under the [EUPL-1.2](LICENSE) (`packages/rash`: [ISC](packages/rash/LICENSE)). Before your first pull request is merged you sign the [Contributor Licence Agreement](CLA.md): the CLA Assistant bot comments on the pull request with a link, and signing takes one click with your GitHub account. You keep the copyright in your contribution; the CLA lets the project ship it under the EUPL and under other licences.
