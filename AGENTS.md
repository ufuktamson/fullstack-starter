# AGENTS.md — full-stack project

Primary contract for AI agents and humans in this repository. `CLAUDE.md` imports it.

- **Purpose:** a NestJS API (`apps/api`), a Next.js web app (`apps/web`) and a React Native app (`apps/mobile`) that share one sign-in contract. Based on Tamson Starter Kits' `fullstack-starter`.
- **Architecture:** [docs/architecture.md](docs/architecture.md). **Decisions:** [docs/adr/](docs/adr/README.md).

<!-- @setup:start -->

Template only (removed by `npm run init`): `stack.json` pins one commit per starter, and `scripts/init-project.mjs` composes them. Every project-specific change belongs to a starter's own initializer; this repository decides only what each starter receives and how the root coordinates the apps. Change a pin only with a generation recorded in [docs/verification.md](docs/verification.md). Before committing, run `npm run validate` and, with `TAMSON_STARTERS_SOURCE` set, `npm run check:modules`. Lines tagged `@module <name>`, `@module <name>:start`/`:end` blocks and `@setup` blocks in root files are processed by initialization.

<!-- @setup:end -->

## Read first

`AGENTS.md` → `README.md` → `docs/architecture.md`. To work inside an app, read `apps/<app>/AGENTS.md` next: its commands, rules, boundaries and Definition of Done apply to every change in that folder. Never scan `node_modules/`, `apps/*/node_modules/`, `.next/`, `dist/`, `coverage/`, `ios/Pods/` or generated clients.

## Commands (root)

| Command                  | Verifies or does                                                      | Requires               |
| ------------------------ | --------------------------------------------------------------------- | ---------------------- |
| `npm run setup`          | Missing dependencies, local env files, coordinated ports and API URLs | Node 26.15+ (`.nvmrc`) |
| `npm run dev`            | PostgreSQL (and Redis) in Docker, migrations, the API and the web app | Docker                 |
| `npm run validate:root`  | Formatting, script tests, the shared auth contract                    | `npm ci` at the root   |
| `npm run validate`       | `validate:root`, then each app's `npm run validate`                   | `npm run setup`        |
| `npm run check:contract` | The clients vendor the API's auth contract unchanged                  | Nothing else           |

`npm run test:integration` runs the web journeys and the mobile auth client against this API in Docker. <!-- @module auth -->

## Cross-app rules

- **One owner per concern.** App code changes in its app folder. The root contains coordination only: `scripts/stack.mjs`, `scripts/integration.mjs` and the workflows. Never put app logic or app dependencies at the root, and never turn the apps into npm workspaces. Each app keeps its own lockfile, Node.js engine check and native toolchain ([ADR-0001](docs/adr/0001-compose-pinned-starters-into-app-folders.md)).
- **The API owns the contract.** An endpoint the clients call is added or changed in `apps/api` first, with its OpenAPI document regenerated (`npm run openapi:generate`). Then update the clients. The sign-in contract is vendored byte for byte in all three apps; never edit one copy to make a check pass.
- **Ports and addresses come from env files** that `npm run setup` writes: API 4000, web 3000, auth stubs 4010, or the next free port. Never hard-code them in app code.
- **Secrets:** env files are generated locally and ignored by Git. Never commit, print or reuse them; production configuration is set per deployment (each app's `docs/deployment.md`).
- **CI:** each app's workflows live at the root as `.github/workflows/<app>-*.yml`, with `working-directory: apps/<app>` and path filters. Keep both when editing them.

## Definition of Done

The affected apps' `npm run validate` passes (or the root `npm run validate`) and `npm run check:contract` passes.
Sign-in changes also pass `npm run test:integration`. <!-- @module auth -->
Docs are updated in the same change, commit messages are Conventional Commits, and the commands you ran are reported with their real results.

## Boundaries

Stop and ask before changing authentication, sessions, cryptography, CORS, CSP or security headers in any app. Also stop before weakening a test, lint rule, type check or coverage threshold, adding a runtime dependency, or changing native signing. Never push, publish, tag, run destructive Git commands, or use `--force` or `--legacy-peer-deps`.
