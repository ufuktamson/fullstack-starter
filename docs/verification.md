# Verification

Real results of the full-stack starter's checks. Template only; removed by `npm run init`.

## Initial developer experience candidate (2026-12-15)

The first v0.2.0 review used API `9f39ed5`, web `faf776f` and mobile `2143b52` on local release branches. Verify public reachability after merge and replace any changed SHA before tagging.

- With local starter sources, `npm run check:modules` mapped 144 selections to valid app manifests. The root `npm run validate` passed 34 tests.
- The packed CLI generated a Recommended project from local refs. The API pin at generation was `8ca9862`. Only `docs/initialization.md` changed in the final API pin and that file is stripped during generation. A Minimal dry run passed with the final pins.
- Applied the final root coordinator and its test to the generated project before startup. With isolated Compose resources, `npm run dev` reached readiness. Web health and registration, API readiness, Swagger and module-specific OpenAPI paths passed. Stopped the servers and removed test services and volumes.
- `PLAYWRIGHT_CHANNEL=chrome npm run test:integration` passed all seven live browser checks and eight mobile client checks against the Docker API, including account sharing in both directions.

## React Native splash fix (2026-12-12)

The React Native pin moved from `37b6764` to `6a04ea3`. In hosted CI of create-tamson-app, `expo
prebuild` of a generated React Native project failed intermittently
(`Could not find MIME for Buffer <null>`): the light and dark splash images were the same file, and
`expo-splash-screen` generated both concurrently through one image cache. `20d1403` removes the
duplicate dark image (dark mode keeps its background colour); the composed mobile app runs the same
initializer and prebuild, so it had the same exposure. The other changes up to `6a04ea3` are the
Android E2E workflow and documentation.

- Between the two React Native commits, `starter.modules.json`, `scripts/`, `.github/ci`,
  `package.json` and `package-lock.json` are byte-identical. The changes are `app.config.ts`
  (`dark.image` removed), the matching native files (night splash drawables and iOS dark image
  variants removed), `.github/workflows/mobile.yml`, `e2e/` CI helpers and documentation.
- With `TAMSON_STARTERS_SOURCE` set, `npm run check:modules` still maps all 144 selections
  (distinct: api 18, web 32, mobile 2). `npm run validate` passed for the template root (34 Node
  tests).
- The push run [48956244272](https://github.com/ufuktamson/fullstack-starter/actions/runs/48956244272)
  of `79b02af` passed: checks, and composition of the recommended, full and minimal profiles from
  the new pins, each with every gate of the composed stack.
- **Release v0.1.0:** `v0.1.0` is tagged on `79b02af`. A credential-free dry run of the minimal
  config through `create-tamson-app` 0.1.0, without `--ref`, resolved this tag and fetched the
  three pins from public GitHub.

## Dependency security update (2026-12-11)

The NestJS pin moved from `d27c922` to `2c28ff4`. That commit overrides `gaxios` to 7.1.4 for
`gcp-metadata` only, which removes an unused `rimraf` → `glob` 10 → `minimatch` 9 chain from the
production dependency graph. It also raises `@nestjs/cli`'s exact `minimatch` 11.0.9 to 11.0.12.
The other two pins are unchanged.

- Between the two NestJS commits, `starter.modules.json`, `scripts/init-project.mjs` and
  `.github/ci` are byte-identical. The other changes are `package.json` overrides, the lockfile,
  `docs/dependencies.md` and a setup-only README line.
- With `TAMSON_STARTERS_SOURCE` set, `npm run check:modules` still maps all 144 selections
  (distinct: api 18, web 32, mobile 2). `npm run validate` passed for the template root.
- A fresh clone at `2c28ff4` installed with `npm ci --ignore-scripts`, resolved `gaxios` 7.1.4,
  and `npm audit --omit=dev` reported 0 vulnerabilities. In the NestJS checkout, 48 unit tests
  passed, `nest build` compiled 91 files, and the OpenTelemetry auto-instrumentations and
  resource detectors loaded. `gcp-metadata` reached a local metadata server through `gaxios`.
- No full-stack project was generated for this change, and no native or Docker build ran.

## Final acceptance polish (2026-12-11)

The independent review follow-up passed two stack regressions covering SIGHUP
termination of both child processes, listener cleanup and guidance for the selected
web port. The CLI passed 24 tests in its main suite, and the two affected regressions
passed again after lint fixes. The Next.js and NestJS prompt suites passed six tests
each. React Native passed ten prompt and release-preflight tests and 13 auth-flow
tests. Android release verification now rejects temporary IDs before invoking build
tools. No native release build was run.

The follow-up pins are NestJS `f7f0e7c`, Next.js `3c7b6f2` and React Native `badaf91`.
The module manifests are byte-identical to those used in the Full generation below.

- A fresh Full project generated through CLI `febf3df` from full-stack `21adc3b`, with NestJS
  `9f7639b`, Next.js `110df3b` and React Native `6c8abb3` fetched from local clones.
  The app and root validation gates passed. The result had eight modules, a `test.example`
  development mobile identifier, two commits, and a clean tree. The CLI printed one final
  startup summary. The three auth contract copies matched.
- With port 3000 occupied, the generated stack started PostgreSQL and Redis and applied its
  migrations. Web sign-in on 3001, API readiness on 4000 and Swagger returned HTTP 200.
  Sending SIGTERM to the stack process stopped both app servers. The temporary Docker project
  was removed. Next.js development left both tracked agent instruction files unchanged.
- 28 targeted root tests passed, including defaults, cancellation and workspace safety.
  The exact pins still map all 144 module choices. Comparing the standalone manifests
  confirmed 24 NestJS, 64 Next.js and 2 mobile selections with unchanged dependency rules
  and removal metadata.
- A separate direct numbered-menu run generated an English-only Minimal Next.js app with no
  production address question. CLI validation passed 81 tests. Next.js browser checks passed
  in development, production desktop and production mobile viewports. The 82 affected mobile
  Jest tests passed. The updated native UI was not rebuilt for device verification.

## Final review remediation (2026-12-11)

- `3c0be9f` passed 27 targeted script tests. The SIGINT and SIGTERM cases wait for the
  running initializer to stop before deleting staging. The conflict cases preserve an
  intervening README edit and files in a newly created destination `apps/` directory.
  The tests also cover literal copyright text and a web port conflict.
- The pinned module matrix still accepts all 144 selections. The template CI matrix parses
  with Recommended, Full and Minimal, and the Full config selects all eight modules.
- Fresh Full generation through the CLI from full-stack `3c0be9f`, using local copies of
  NestJS `b2774ee`, Next.js `6f8c071` and React Native `72d9a7f`, completed in 142 seconds.
  All three staged initializer validations and the root checks passed. The checkout had
  two commits, a clean tree and no upstream. The three auth contract copies matched. The API,
  web and mobile env files were ignored. The API and web env files had mode 600 and the mobile
  env file contained only public Expo settings.
- With TCP port 3000 occupied, `npm run dev` selected 3001 before running web preflight.
  PostgreSQL and Redis became healthy, migrations applied, and API readiness on 4000 and the
  web sign-in page on 3001 returned HTTP 200. Next.js appended its generated agent guidance
  to the disposable web app's `AGENTS.md` on first dev startup.
- The same generation's production Next.js build and Docker-backed auth run passed without
  a manual config edit. Chrome passed 6/6 live web journeys, Jest passed 8/8 mobile auth client
  tests, and Chrome passed 1/1 sign-in with the mobile-registered account. The web outage test
  checks a fresh sign-in after restart. The mobile outage test restores its stored session.
  The expiry tests used live API tokens. The mobile checks ran in Jest on macOS.

## Phase 8 (2026-12-11, macOS arm64, Node.js 26.15.0, Docker Desktop)

Pins: nestjs-starter `b2774ee`, nextjs-starter `6f8c071`, react-native-starter `72d9a7f`.
Initial generations used `create-tamson-app` from a local build with
`TAMSON_STARTERS_SOURCE=~/starter-kit-ecosystem` and local clones.

| Check                               | Result                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| Template `npm run validate`         | PASS: format, 22 script tests (fixture end-to-end: success, failure cleanup, dry run, dirty tree) |
| `npm run check:modules`             | PASS: 144 stack selections map to valid starter selections (api 18, web 32, mobile 2 distinct)    |
| actionlint (template and generated) | PASS                                                                                              |
| Gitleaks (history)                  | No leaks                                                                                          |

| Generation (through the CLI)                                               | Time  | Root `npm run validate`                                                                                                                             |
| -------------------------------------------------------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recommended, interactive in a real terminal (expect, Enter on suggestions) | 142 s | Apps PASS (api 48 + 15, web 181 + 38 with 95.05%/90% coverage, mobile 153 + 42); root failed on the marker format, fixed in `91cc065` and rechecked |
| Minimal, `.github/ci/init-minimal.json` (`Açık Saha`, English)             | 121 s | PASS (root, api, web, mobile)                                                                                                                       |
| Custom: `redis`, `queue`, `uploads`, `api.databaseName`                    | 136 s | PASS (root, api, web, mobile)                                                                                                                       |
| Recommended, `--profile recommended --set …`                               | 136 s | Quick Start and integration below                                                                                                                   |

Every generation ended with two commits and a clean tree. App env files are ignored by Git;
the API and web files hold secrets and have mode 600.

### Quick Start and integration (recommended project)

- `npm run setup`: env files unchanged, clients already on the API port.
- `npm run dev`: PostgreSQL started on 5434 because 5432 and 5433 belonged to other local
  projects. Migrations applied. API `/health/ready` reported the database up, and `/docs`
  returned 200. The web app returned 200 on 3000, including `/sign-in`. Registration returned
  201, sign-in returned tokens, `/v1/users/me` returned 200. Ctrl+C stopped both servers and
  freed ports 3000 and 4000.
- The original `PLAYWRIGHT_CHANNEL=chrome npm run test:integration` run failed to start the
  standalone web server. The rerun used the same generated checkout with the fixed
  `next.config.ts` copied in manually. It passed web live journeys 6/6, mobile auth client
  tests 8/8 against the same API, and web sign-in with the mobile-registered account 1/1.
  The containers and temporary secrets file were removed afterwards.
- Custom project `npm run dev`: PostgreSQL 5434 and Redis 6380 (6379 was taken). Readiness
  reported the database and Redis up, and the web app returned 200.

### Defects found and fixed (each with a test that failed first)

| Defect                                                                                            | Fix                                     |
| ------------------------------------------------------------------------------------------------- | --------------------------------------- |
| The API `.env` inline comment on `PORT` was read into the port and copied into client URLs        | fullstack-starter `5b3f423`             |
| Nested in `apps/web`, Next.js chose the stack root as workspace root; the standalone server moved | nextjs-starter `6f8c071`, pin `088f64a` |
| `.starter-kit.json`, written after formatting, failed the root format check                       | fullstack-starter `91cc065`             |

### Not verified

- iOS simulator and Android emulator builds of the composed mobile app. The app uses the
  starter's native projects and initializer. Its iOS setup check passed. The local Android SDK lacks
  platform 37 and build tools 37.0.0, and no SDK packages or Maestro were installed.
- Mobile sign-in through the app UI on a simulator. The mobile auth client ran against the real
  API in Jest.
- Hosted CI: no workflow was run on GitHub.
- Generation from the default GitHub URLs. The Next.js pin still needs to be made reachable.

## Hosted CI and default sources (2026-12-12)

- The repository and the three app starters are public. At `f4788f3`, the push run
  [48885276059](https://github.com/ufuktamson/fullstack-starter/actions/runs/48885276059) passed: root checks with Gitleaks,
  and composition of the recommended, full and minimal profiles from the pins in `stack.json`
  (NestJS `2c28ff4`, Next.js `5cf49b0`, React Native `37b6764`), each with every gate of the
  composed stack.
- A dry run of the minimal config through the packed `create-tamson-app` 0.1.0, from the
  default GitHub URLs with `--ref main` and no Git credentials, fetched the three pinned commits
  and accepted the inputs. This closes the default-source item above.
- Still not verified: Android emulator builds of the composed mobile app, and mobile sign-in
  through the app UI in an automated run.
