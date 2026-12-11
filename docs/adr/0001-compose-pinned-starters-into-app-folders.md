# ADR-0001: Compose pinned starters into app folders

- Status: Accepted
- Date: 2026-12-11
- Scope: fullstack-starter (engineering-standards ADR-0017)

## Context

The full-stack starter must combine the React Native, Next.js and NestJS starters without
rebuilding or duplicating them. Their initializers, module matrices, native drift protection
and quality gates are verified per starter. Generation must be reproducible and transactional.

## Decision

1. **One repository, three app folders.** `apps/api`, `apps/web` and `apps/mobile` are complete
   projects created by each starter's own `npm run init`. The root holds coordination scripts,
   documentation and CI.
2. **No npm workspaces.** Each app keeps its own lockfile and `npm ci`. Hoisting would change
   the dependency trees the starters verified, including Metro and native autolinking in the
   mobile app and Next.js output tracing.
3. **Pinned composition.** The template's `stack.json` pins one full commit SHA per starter.
   Initialization fetches exactly those commits and refuses any other. A new pin requires a
   verified generation.
4. **Reuse, not copies.** The initializer imports the fetched starters' own input rules,
   derivations, prompt helper and API port selection. Module removal, dependency
   reconciliation and gates stay in each starter's initializer.
5. **Transactional.** Apps are initialized one by one inside `apps/`; root files change only
   after all three succeed and are restored from memory if the root checks fail. Any failure
   removes `apps/`.
6. **Generated CI.** Each app's workflows move to the root `.github/workflows/` with the app
   folder as working directory and path filters, so every starter gate keeps running.
   Renovate rules merge into the root file, scoped to each app.

## Alternatives considered

- **A composition guide only:** every developer would coordinate ports, secrets and URLs by hand.
- **Vendored copies of the starters in this repository:** duplicates every starter and drifts
  from their verified commits.
- **Git submodules:** generated projects would depend on upstream repositories, against
  engineering-standards ADR-0011 (independence after generation).
- **npm workspaces or Turborepo:** see decision 2, and a new dependency for what a script does.

## Consequences

Starter improvements reach the full-stack starter by updating `stack.json` and re-running the
verification. Root `npm run validate` runs four gates sequentially, so it is slower than one
app's. App workflows duplicate some setup per app; path filters keep runs to the changed app.

## Implementation clarification

The `apps/` tree and root files are composed and validated in a run-owned staging directory.
The initializer rechecks the original workspace immediately before applying and discards only
its own staging files on cancellation or failure.
