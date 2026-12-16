# Tamson Full-stack Starter

<!-- @setup:start -->

A NestJS API, a Next.js web app and a React Native mobile app in one repository. Setup configures local
ports and secrets. With sign-in selected, the apps share one auth contract. Part of the
[Tamson Starter Kits](https://ufuktamson.github.io/tamson-starter-kits/); MIT licensed. The [Full-Stack Starter guide](https://ufuktamson.github.io/tamson-starter-kits/docs/fullstack.html)
explains how the apps fit together.

This template does not copy the three starters. `stack.json` pins one commit of each, and
`npm run init` fetches those commits into `apps/`. It then runs each starter's own initializer
with answers derived from one set of questions. The result is an ordinary repository that you
own: no submodules, no upstream link and no shared packages.

### Create a project

Use [create-tamson-app](https://www.npmjs.com/package/create-tamson-app) from npm. It fetches the pinned commits from the public starter
repositories, so no account or token is needed:

```sh
npm create tamson-app -- my-stack --starter fullstack      # asks the questions
npm create tamson-app -- my-stack --starter fullstack --profile recommended \
  --set displayName="Acme Field" --set description="Field service for Acme." \
  --set copyrightHolder="Acme Ltd" --set domain=acme.com
```

Or by hand, from a copy of this repository:

```sh
nvm install && nvm use     # Node.js 26.15 or later 26.x
npm run init               # fetches the pinned commits from GitHub
```

To read the pinned commits from local clones instead, set `TAMSON_STARTERS_SOURCE` to the folder
that contains them.

Generation takes a few minutes. Each app installs its dependencies and passes its own gates in
staging. A failed run discards the staged project. Inputs, profiles and advanced settings:
[docs/initialization.md](docs/initialization.md).
How it works: [docs/architecture.md](docs/architecture.md).

<!-- @setup:end -->

## What is inside

| Folder        | App                                                                       | Created from           |
| ------------- | ------------------------------------------------------------------------- | ---------------------- |
| `apps/api`    | REST API with OpenAPI docs, on PostgreSQL in Docker                       | `nestjs-starter`       |
| `apps/web`    | Web app with the Next.js App Router, ready to self-host                   | `nextjs-starter`       |
| `apps/mobile` | iOS and Android app (Expo modules, bare React Native, native directories) | `react-native-starter` |

Each app is a complete project with its own README, `AGENTS.md`, scripts, tests and lockfile.
The root only coordinates them. `.starter-kit.json` records the starter commits.

## Requirements

| For                         | You need                                                            |
| --------------------------- | ------------------------------------------------------------------- |
| Everything                  | Node.js 26.15 or later 26.x (`.nvmrc`), npm 11, Git                 |
| The API (`npm run dev`)     | Docker with Compose v2, running                                     |
| iOS (`npm run ios`)         | macOS, Xcode with an iOS simulator, CocoaPods 1.16 or later         |
| Android (`npm run android`) | JDK 17, the Android SDK with an emulator image (`ANDROID_HOME` set) |

Each command checks its own prerequisites first and names the fix.

## Quick start

```sh
nvm install && nvm use   # Node.js from .nvmrc (or fnm use / volta)
npm run dev              # PostgreSQL in Docker, migrations, then the API and the web app
npm run ios              # in a second terminal: the iOS simulator
npm run android          # or the Android emulator
```

`npm run setup` installs missing app dependencies. It creates each app's local env file (never
committed) with the settings its selected modules need.

<!-- @module auth:start -->

Setup records the generated API URL alongside each client setting. Only matching, tracked values follow port changes, including port 4010. Legacy files and edited URLs stay under your control.

<!-- @module auth:end -->

Run `(cd apps/api && node scripts/demo-admin.mjs)` while the stack runs to try a temporary admin account. <!-- @module rbac -->

| Service                | Address                                                                   |
| ---------------------- | ------------------------------------------------------------------------- |
| Web app                | URL printed by `npm run dev` (port 3000 or the next free port)            |
| API and its docs       | <http://127.0.0.1:4000/docs> (setup picks the next free port; it says so) |
| PostgreSQL             | `127.0.0.1:5432` in Docker (or the next free port)                        |
| iOS simulator → API    | `http://localhost:4000`                                                   |
| Android emulator → API | `http://10.0.2.2:4000`, translated by the app from `localhost`            |

On a physical phone, use your computer's network address instead. The mobile app's README
explains it.

With a custom database, manage services and migrations yourself and run `npm --prefix apps/api run start:dev` and `npm --prefix apps/web run dev` separately.

Start Docker with Compose v2 before `npm run dev`. Open the printed Swagger URL to try notes.

The API, web and mobile projects have their own docs and run independently after setup.
The web and mobile READMEs explain how to replace the demo screens and add languages.
Before deployment set the web HTTPS origin and replace the development mobile identifier
with identifiers you control. See the web app's deployment and mobile app's signing guides.
Use `npm run dev -- --verbose` for full startup diagnostics.

<!-- @module auth:start -->

## Sign-in across the stack

Register on the web, then use that account on mobile.

The API owns the accounts. The web app keeps the session in an encrypted cookie, and the mobile
app keeps the refresh token in the device's secure storage. Both implement the shared reference
auth contract. Each app vendors it unchanged: `apps/api/contracts/reference-auth-api.json`,
`apps/web/contracts/openapi.json` and `apps/mobile/contracts/openapi.json`.

- `npm run check:contract` checks that the three copies are identical. `npm run validate` runs it.
- `npm run test:integration` starts this API in Docker with throwaway secrets. It runs the web
  app's browser journeys and the mobile app's auth client against it, and they share accounts.
  `PLAYWRIGHT_CHANNEL=chrome` uses your installed Chrome. Otherwise run
  `npx playwright install chromium` in `apps/web` first.

A contract change starts in the API: change it, copy the contract to both clients, adapt them,
then run `npm run validate`.

<!-- @module auth:end -->

## Commands

| Command                   | Does                                                                      |
| ------------------------- | ------------------------------------------------------------------------- |
| `npm run setup`           | Dependencies, local env files, coordinated ports and API addresses        |
| `npm run dev`             | Docker services, migrations, the API and the web app with prefixed output |
| `npm run services:stop`   | Stops the API's Docker services (data is kept)                            |
| `npm run ios` / `android` | Builds and runs the mobile app (`apps/mobile`)                            |
| `npm run check:contract`  | Checks the shared auth contract when sign-in is selected                  |
| `npm run validate`        | Root checks, then every app's `npm run validate`                          |

Inside an app folder, that app's own commands work as described in its README.

## Troubleshooting

- **"Node.js 26.15 … is required":** run `nvm install && nvm use` (or `fnm use`, or Volta) in
  this folder, then run the command again.
- **"Docker is not running":** start Docker Desktop or another Docker engine. `npm run dev`
  starts PostgreSQL itself.
- **A port is in use:** initial setup chooses free API and database ports. The web app can switch ports on startup. Free an occupied configured API or database port before retrying. To
  find the other process: `lsof -nP -iTCP:<port> -sTCP:LISTEN`.

<!-- @module auth:start -->

- **The API moved to another port:** run `npm run setup` again. Only unmodified, tracked client URLs follow the new port.
  Then restart `npm run dev` and Metro.
- **The Android emulator cannot reach the API:** keep `localhost` in `apps/mobile/.env`; the app
  uses `10.0.2.2` on the emulator. Check `npm run dev` shows the API running.

<!-- @module auth:end -->

- **iOS build fails before compiling:** `npm run ios` checks Xcode and CocoaPods and names the
  fix. It runs `pod install` itself.
- **Start over locally:** `npm run services:stop`, then delete an app's env file and run
  `npm run setup`. Resetting a client leaves database credentials intact. If you regenerate the API
  database password, restore the previous password to reconnect to existing data. Only run
  `docker compose down --volumes` in `apps/api` if you intend to delete local data.

## Continuous integration

`.github/workflows/ci.yml` checks the root. Each app's own workflows were moved to
`.github/workflows/` (`api-ci.yml`, `web-ci.yml`, `mobile-ci.yml`, `mobile.yml`). They run in
the app's folder and only for changes to it.

## License

MIT. See [LICENSE](LICENSE).
