# Architecture

## Layout

```text
.
├── apps/
│   ├── api/       NestJS API (from nestjs-starter): its own package.json, lockfile, tests, Docker
│   ├── web/       Next.js web app (from nextjs-starter)
│   └── mobile/    React Native app (from react-native-starter), with ios/ and android/
├── scripts/
│   ├── stack.mjs        setup, dev, services:stop, check:contract, validate
│   └── integration.mjs  sign-in across the stack (auth module)
├── .github/workflows/   ci.yml (root) and each app's workflows, scoped to its folder
├── package.json         root commands and Prettier only; no app dependencies
└── .starter-kit.json    the starter commits this project was created from
```

The apps are independent projects in one repository. They are not npm workspaces: each keeps
its lockfile, its Node.js engine check, its native toolchain (CocoaPods, Gradle) and the gates
its starter verified ([ADR-0001](adr/0001-compose-pinned-starters-into-app-folders.md)). The root
coordinates them with Node.js built-ins.

## How the apps connect

```text
 web (Next.js, :3000) ──server-side fetch──▶ API (:4000) ◀──HTTPS/HTTP── mobile (iOS / Android)
   encrypted session cookie                    PostgreSQL (:5432, Docker)   refresh token in
   (__Host-<prefix>-session)                   Redis (optional, Docker)     secure storage
```

- **Contract:** the API serves OpenAPI 3.1 at `/docs` and commits `openapi.json`. The sign-in
  endpoints follow the shared reference auth contract that all three apps vendor unchanged
  (`npm run check:contract`).
- **Addresses:** `npm run setup` reads the port the API's own setup chose
  (`apps/api/.env` `PORT`). It writes `AUTH_API_URL=http://127.0.0.1:<port>` to the web app's
  `.env.local` and `EXPO_PUBLIC_API_URL=http://localhost:<port>` to the mobile app's `.env`. The
  mobile app maps `localhost` to `10.0.2.2` on the Android emulator. The iOS simulator shares
  the computer's network.
- **Local services:** `npm run dev` starts the API's Compose services, PostgreSQL and Redis when
  it is used. It applies migrations, then runs `apps/api` `npm run start:dev` and `apps/web`
  `npm run dev` together. The mobile app is built separately with `npm run ios` or
  `npm run android`, which start Metro.

## What stays per app

Security headers, CSP, sessions, token handling, logging, Docker images, deployment, native
signing and every test suite belong to the app and are documented in its `docs/`. The root adds
no network-facing code.
