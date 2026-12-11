# Verification

Real results of the full-stack starter's checks. Template only; removed by `npm run init`.

## Phase 8 (2026-12-11, macOS arm64, Node.js 26.15.0, Docker Desktop)

Pins: nestjs-starter `b2774ee`, nextjs-starter `6f8c071`, react-native-starter `72d9a7f`.
Generations used `create-tamson-app` from a local build with
`TAMSON_STARTERS_SOURCE=~/starter-kit-ecosystem` (local clones; the pinned commits are not
pushed).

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
- `PLAYWRIGHT_CHANNEL=chrome npm run test:integration` first failed: the standalone web server was
  missing (second defect below). After the fixed `next.config.ts` was copied in, it passed: web live journeys 6/6 in Chrome, mobile
  live auth client 8/8 against the same API, and web sign-in with the mobile-registered account
  1/1. The containers and the temporary secrets file were removed afterwards.
- Custom project `npm run dev`: PostgreSQL 5434 and Redis 6380 (6379 was taken). Readiness
  reported the database and Redis up, and the web app returned 200.

### Defects found and fixed (each with a test that failed first)

| Defect                                                                                            | Fix                                     |
| ------------------------------------------------------------------------------------------------- | --------------------------------------- |
| The API `.env` inline comment on `PORT` was read into the port and copied into client URLs        | fullstack-starter `5b3f423`             |
| Nested in `apps/web`, Next.js chose the stack root as workspace root; the standalone server moved | nextjs-starter `6f8c071`, pin `088f64a` |
| `.starter-kit.json`, written after formatting, failed the root format check                       | fullstack-starter `91cc065`             |

### Not verified

- iOS simulator and Android emulator builds of the composed mobile app. The mobile app's native
  files are the starter's, unchanged; its iOS setup check passed. The local Android SDK lacks
  platform 37 and build tools 37.0.0, and no SDK packages or Maestro were installed.
- Mobile sign-in through the app UI on a simulator. The mobile auth client ran against the real
  API in Jest.
- Hosted CI: no workflow was run on GitHub.
- Generation from the default GitHub URLs: the pinned commits are local only.
