# Initialization

Use `npm run init -- --plain` for numbered menus and unstyled output. Add
`--verbose` for diagnostics. The review shows the code owner, profile and included features.
The normal path uses development identities. Production addresses and identifiers are
set through Advanced settings or the existing explicit config fields.

`npm run init` turns this template into a project. Run it on a clean, committed tree. The
interactive flow asks once for the shared answers; `--config <file> --yes` takes them from JSON;
`--dry-run` validates inputs with each starter's own rules and initializer without changing
anything.

## Steps

1. **Prerequisites and workspace:** Node.js 26.15+, Git, npm, `tar`; a clean tree; no `apps/`.
2. **Fetch the pinned starters and check the inputs:** archive the committed template into a
   temporary directory owned by this run. Fetch the commits in `stack.json` into the staged
   `apps/api`, `apps/web` and `apps/mobile`, verifying each commit. `TAMSON_STARTERS_SOURCE` names a directory of local
   clones (`nestjs-starter`, `nextjs-starter`, `react-native-starter`); otherwise the
   repository URLs are used with your own Git access. Then the questions, or the config, are
   checked with the starters' own rules, and the plan is shown.
3. **Initialize the API** with its `npm run init`, which creates `apps/api/.env` with a free
   port and generated secrets.
4. **Initialize the web app**, signing in to the API's port.
5. **Initialize the mobile app**, signing in to the API's port.
6. **Compose the root:** app workflows and Renovate rules move to the root, root markers are
   applied, the identity is written to `package.json`, `README.md` and `LICENSE`, setup-only
   files are removed, and the root checks run in staging. Before applying, init rechecks the
   original commit, the working tree and destination paths. `.starter-kit.json` records completion.

A failed or cancelled run discards its own staging directory. On cancellation the initializer
first stops and waits for the active npm command and its subprocesses. An edit, commit or
conflicting destination created during staging makes init stop and preserve the user's work.

## Inputs

| Input                  | Rule                                                                                | Used for                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `displayName`          | 1–30 characters, valid for all three starters (no quotes or backslashes)            | Web site name, mobile name under the icon, API title (`<name> API` when it fits) |
| `description`          | One sentence                                                                        | Every README and package.json                                                    |
| `copyrightHolder`      | Required, never suggested: the legal owner                                          | Every LICENSE                                                                    |
| `domain`               | Advanced or JSON config. Use a domain you control for release                       | Mobile app ID, e.g. `com.acme.acmefield`, the same on iOS and Android            |
| `siteUrl`              | Public `https` origin; the web starter's placeholder by default                     | Web `SITE_URL` production default                                                |
| `locales`              | `["en"]` or `["en", "tr"]`; both by default                                         | Web languages                                                                    |
| `packageName`          | npm prefix; derived from `displayName` (create-tamson-app: the folder name)         | Root package; apps `<prefix>-api`, `-web`, `-mobile`; database and cookie names  |
| `problemTypeBaseUrl`   | `null` (default) or an https URL                                                    | API Problem Details `type`                                                       |
| `modules`              | Stack modules below; missing means none                                             | What each app keeps                                                              |
| `api`, `web`, `mobile` | Objects of that starter's own inputs (advanced), except `modules` and `localApiUrl` | Override any derived value, e.g. `{"api": {"databaseName": "field_ops"}}`        |

The API's database name (`acme_field`), the web cookie prefix (`acme-field`) and the mobile
native name, slug and URL scheme are derived. Given values always win.

## Modules and profiles

| Stack module | API             | Web         | Mobile | Needs   | Recommended |
| ------------ | --------------- | ----------- | ------ | ------- | ----------- |
| `auth`       | `users`, `auth` | `auth`      | `auth` |         | yes         |
| `rbac`       | `rbac`          |             |        | `auth`  | yes         |
| `redis`      | `redis`         |             |        |         |             |
| `queue`      | `queue`         |             |        | `redis` |             |
| `telemetry`  | `telemetry`     | `telemetry` |        |         | yes         |
| `query`      |                 | `query`     |        |         | yes         |
| `state`      |                 | `state`     |        |         | yes         |
| `uploads`    |                 | `uploads`   |        |         |             |

Profiles: **Recommended** (marked above), **Full** (everything), **Minimal** (none: each app's
core, no sign-in), **Custom** (choose; dependencies are added and removed with what needs them).
Sign-in is one stack module, so the API, web and mobile apps always agree on it. The 144 valid
selections map to selections each starter's own matrix verifies; `npm run check:modules` checks
the mapping against the pinned starters.

## Example config

```json
{
  "displayName": "Acme Field",
  "description": "Field service for Acme: a web app, a mobile app and their API.",
  "copyrightHolder": "Acme Ltd",
  "domain": "acme.com",
  "siteUrl": "https://field.acme.com",
  "modules": ["auth", "rbac", "telemetry", "query", "state"]
}
```
