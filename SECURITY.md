# Security policy

## Reporting a vulnerability

Report suspected vulnerabilities privately to the repository owner, for example through the hosting platform's private vulnerability reporting. Do not open a public issue. Include the affected version or commit, the steps to reproduce and the impact you expect.

## Security design

- **Secrets stay local.** `npm run setup` and initialization generate local secrets (database password, token and session secrets) with `node:crypto` into each app's ignored env file, created with mode 600 where it holds a secret, and never print them. `npm run test:integration` uses throwaway secrets in a temporary file that it deletes.
- **Each app keeps its own security design:** see `apps/api/SECURITY.md`, `apps/web/SECURITY.md` and `apps/mobile/SECURITY.md` where present, and each app's `docs/`. The root adds no network-facing code.
- **Processes** run without a shell, with argument arrays.

<!-- @setup:start -->

- **Composition:** initialization fetches exactly the commits pinned in `stack.json` and verifies each one. It writes only inside `apps/`, and it changes root files only after every app is initialized. On failure it removes `apps/` and restores the root files. Fetching runs each starter's own `npm run init` and its npm dependencies, as using a starter by hand would. Choose sources you trust.

<!-- @setup:end -->
