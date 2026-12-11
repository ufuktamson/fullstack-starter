// Pure helpers of the full-stack initializer (setup-only: removed after initialization).
// They decide what each starter receives; the starters' own initializers do the work
// (engineering-standards ADR-0011 and ADR-0017).

/** The composed apps, in initialization order: the clients need the API's port. */
export const APPS = ['api', 'web', 'mobile'];

const unique = (values) => [...new Set(values)];

/** Problems with a selection of stack modules: unknown names and missing dependencies. */
export function moduleSelectionProblems(manifest, kept) {
  const problems = [];
  for (const name of kept) {
    const module = manifest.modules[name];
    if (!module) {
      problems.push(
        `Unknown module "${name}"; available: ${Object.keys(manifest.modules).join(', ')}`,
      );
      continue;
    }
    for (const dependency of module.dependsOn ?? []) {
      if (!kept.includes(dependency)) {
        problems.push(
          `${module.title} needs ${manifest.modules[dependency].title}: add "${dependency}" or remove "${name}"`,
        );
      }
    }
  }
  return problems;
}

const ordered = (manifest, names) => Object.keys(manifest.modules).filter((n) => names.includes(n));

/** Turning a module on adds what it needs; turning it off removes what needs it. */
export function toggleModule(manifest, kept, name, on) {
  const next = new Set(kept);
  const add = (module) => {
    next.add(module);
    for (const dependency of manifest.modules[module].dependsOn ?? []) add(dependency);
  };
  const remove = (module) => {
    next.delete(module);
    for (const [other, definition] of Object.entries(manifest.modules)) {
      if (next.has(other) && (definition.dependsOn ?? []).includes(module)) remove(other);
    }
  };
  if (on) add(name);
  else remove(name);
  return ordered(manifest, [...next]);
}

export function profileModules(manifest, profile) {
  const names = Object.keys(manifest.modules);
  if (profile === 'full') return names;
  if (profile === 'minimal') return [];
  return names.filter((name) => manifest.modules[name].recommended);
}

export function deriveProfile(manifest, kept) {
  for (const profile of ['recommended', 'full', 'minimal']) {
    const modules = profileModules(manifest, profile);
    if (modules.length === kept.length && modules.every((name) => kept.includes(name))) {
      return profile;
    }
  }
  return 'custom';
}

/** The starter modules each app keeps for a stack selection, in each app's manifest order. */
export function appModules(manifest, kept, appManifests) {
  const selection = {};
  for (const app of APPS) {
    const wanted = unique(kept.flatMap((name) => manifest.modules[name]?.apps?.[app] ?? []));
    selection[app] = appManifests
      ? Object.keys(appManifests[app].modules).filter((name) => wanted.includes(name))
      : wanted;
  }
  return selection;
}

/**
 * Checks that every stack selection gives each starter a selection it accepts, and that every
 * optional starter module can be reached. Returns the problems; empty when the mapping is sound.
 */
export function mappingProblems(manifest, appManifests) {
  const problems = [];
  const names = Object.keys(manifest.modules);
  for (const app of APPS) {
    const reachable = new Set(names.flatMap((name) => manifest.modules[name].apps?.[app] ?? []));
    for (const name of reachable) {
      if (!appManifests[app].modules[name]) {
        problems.push(`${app}: "${name}" is not a module of ${appManifests[app].starter}`);
      }
    }
    for (const name of Object.keys(appManifests[app].modules)) {
      if (!reachable.has(name)) problems.push(`${app}: no stack module keeps "${name}"`);
    }
  }
  if (problems.length > 0) return problems;
  for (const kept of validSelections(manifest)) {
    const selection = appModules(manifest, kept, appManifests);
    for (const app of APPS) {
      for (const name of selection[app]) {
        for (const dependency of appManifests[app].modules[name].dependsOn ?? []) {
          if (!selection[app].includes(dependency)) {
            problems.push(`[${kept.join(', ')}] gives ${app} "${name}" without "${dependency}"`);
          }
        }
      }
    }
  }
  return problems;
}

/** Every selection of stack modules that satisfies dependsOn. */
export function validSelections(manifest) {
  const names = Object.keys(manifest.modules);
  const selections = [];
  for (let mask = 0; mask < 2 ** names.length; mask += 1) {
    const kept = names.filter((_, index) => mask & (2 ** index));
    if (moduleSelectionProblems(manifest, kept).length === 0) selections.push(kept);
  }
  return selections;
}

/** Local API URLs as each client reaches the API on this computer (starter defaults). */
export function clientApiUrls(apiPort) {
  return { web: `http://127.0.0.1:${apiPort}`, mobile: `http://localhost:${apiPort}` };
}

const OVERRIDE_KEYS_LOCKED = ['modules', 'localApiUrl'];

/**
 * Builds each starter's init config from the stack inputs. Shared answers are given once;
 * technical names are derived per app with the starters' own functions (`libs`), and the
 * optional `api`, `web` and `mobile` objects override any of them (advanced settings).
 */
export function appConfigs(inputs, selection, libs, { apiPort = 4000 } = {}) {
  const { displayName, description, copyrightHolder } = inputs;
  const named = typeof displayName === 'string';
  const base =
    inputs.packageName ?? (named ? libs.api.toPackageName(displayName) || undefined : undefined);
  const withSuffix = (suffix) => (base ? `${base}-${suffix}` : undefined);
  const apiName = named && `${displayName} API`.length <= 30 ? `${displayName} API` : displayName;
  const urls = clientApiUrls(apiPort);
  const shared = { description, copyrightHolder };

  const api = libs.api.deriveInputs({
    displayName: apiName,
    packageName: withSuffix('api'),
    ...shared,
    databaseName: base ? libs.api.toDatabaseName(base) : undefined,
    problemTypeBaseUrl: inputs.problemTypeBaseUrl ?? null,
    ...inputs.api,
    modules: selection.api,
  });
  const web = libs.web.deriveInputs({
    displayName,
    packageName: withSuffix('web'),
    ...shared,
    siteUrl: inputs.siteUrl ?? libs.webSiteUrl,
    locales: inputs.locales,
    cookiePrefix: base ? libs.web.toCookiePrefix(base) : undefined,
    ...inputs.web,
    modules: selection.web,
    ...(selection.web.includes('auth') ? { localApiUrl: urls.web } : {}),
  });
  const slug = inputs.mobile?.slug ?? (named ? libs.mobile.toSlug(displayName) : undefined);
  const appId =
    typeof inputs.domain === 'string' && slug
      ? libs.mobile.toAppId(inputs.domain, slug)
      : undefined;
  const mobile = libs.mobile.deriveInputs({
    displayName,
    packageName: withSuffix('mobile'),
    ...shared,
    iosBundleIdentifier: appId,
    androidApplicationId: appId,
    ...inputs.mobile,
    modules: selection.mobile,
    ...(selection.mobile.includes('auth') ? { localApiUrl: urls.mobile } : {}),
  });
  return { api, web, mobile };
}

/**
 * Validates the stack inputs with each starter's own rules. Identical messages from several
 * apps are reported once, naming the apps.
 */
export function stackProblems(inputs, configs, manifest, libs) {
  const problems = [];
  const kept = Array.isArray(inputs.modules) ? inputs.modules : [];
  if (inputs.modules !== undefined && !Array.isArray(inputs.modules)) {
    problems.push('modules must be a list of stack modules (possibly empty)');
  }
  problems.push(...moduleSelectionProblems(manifest, kept));
  for (const app of APPS) {
    const overrides = inputs[app];
    if (overrides === undefined) continue;
    if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides)) {
      problems.push(`${app} must be an object of ${app} settings`);
      continue;
    }
    for (const key of OVERRIDE_KEYS_LOCKED) {
      if (key in overrides) {
        problems.push(`${app}.${key} is set by the stack; choose stack modules with "modules"`);
      }
    }
  }
  const mobileIdsGiven =
    inputs.mobile?.iosBundleIdentifier !== undefined ||
    inputs.mobile?.androidApplicationId !== undefined;
  let skipMobileIds = false;
  if (!mobileIdsGiven) {
    if (typeof inputs.domain !== 'string' || inputs.domain.trim() === '') {
      problems.push(
        "domain is required: your organization's domain, e.g. acme.com; the mobile app ID is derived from it",
      );
      skipMobileIds = true;
    } else if (configs.mobile.iosBundleIdentifier === undefined) {
      problems.push(`domain "${inputs.domain}" is not a domain such as acme.com`);
      skipMobileIds = true;
    }
  }
  const reported = new Map();
  const report = (app, message) => {
    if (!reported.has(message)) reported.set(message, []);
    reported.get(message).push(app);
  };
  const results = {
    api: libs.api.validateInputs(configs.api),
    web: libs.web.validateInputs(configs.web),
    mobile: libs.mobile.validateInputs(configs.mobile),
  };
  for (const app of APPS) {
    for (const message of results[app].problems) {
      if (skipMobileIds && app === 'mobile' && /BundleIdentifier|ApplicationId/.test(message)) {
        continue;
      }
      report(app, message);
    }
  }
  for (const [message, apps] of reported) problems.push(`${message} (${apps.join(', ')})`);
  const warnings = APPS.flatMap((app) => results[app].warnings.map((w) => `${w} (${app})`));
  return { problems, warnings };
}

const BLOCK = /@(?:module ([a-z][\w-]*)|(setup)):(start|end)\b/;
const TAG = /\s*(?:\/\/|#|<!--)\s*@module ([a-z][\w-]*)\s*(?:-->)?\s*$/;

/**
 * Applies module and setup markers to a root file: blocks of removed modules and every
 * `@setup` block disappear, tagged lines of removed modules disappear, and the markers of kept
 * modules are stripped, as the starters do.
 */
export function applyMarkers(text, kept) {
  const out = [];
  let skipping;
  for (const line of text.split('\n')) {
    const block = BLOCK.exec(line);
    if (block) {
      const name = block[1] ?? '@setup';
      const removed = block[2] === 'setup' || !kept.includes(name);
      if (block[3] === 'start' && skipping === undefined && removed) skipping = name;
      else if (block[3] === 'end' && skipping === name) skipping = undefined;
      continue;
    }
    if (skipping !== undefined) continue;
    const tag = TAG.exec(line);
    if (tag) {
      if (!kept.includes(tag[1])) continue;
      const rest = line.slice(0, tag.index);
      if (rest.trim() !== '') out.push(rest);
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

/** Root file name of an app's workflow: api-ci.yml, mobile.yml (the mobile starter's mobile.yml). */
export function workflowFileName(app, file) {
  return file === `${app}.yml` ? file : `${app}-${file}`;
}

/**
 * Moves an initialized app's workflow to the repository root: GitHub runs workflows only from
 * the root .github/workflows. Commands run in the app's folder, Node.js and the npm cache use
 * its files, runs start only for changes to the app, and concurrency groups stay apart.
 */
export function relocateWorkflow(text, app, file) {
  const dir = `apps/${app}`;
  const paths = `    paths: ['${dir}/**', '.github/workflows/${workflowFileName(app, file)}']\n`;
  let out = text
    .replace(/^name: (.+)$/m, (_, name) => `name: ${name === app ? app : `${app} ${name}`}`)
    .replace(/^(\s+group: )/m, `$1${app}-`)
    .replace(/^(\s+working-directory: )(?!apps\/)(\S+)$/gm, `$1${dir}/$2`)
    .replace(
      /^(\s+)node-version-file: \.nvmrc$/gm,
      `$1node-version-file: ${dir}/.nvmrc\n$1cache-dependency-path: ${dir}/package-lock.json`,
    )
    .replace(
      /^(\s+(?:- )?uses: ReactiveCircus\/android-emulator-runner@.*\n\s+with:\n)(\s+)/m,
      `$1$2working-directory: ${dir}\n$2`,
    )
    .replace(/^ {2}pull_request:\n(?! {4})/m, `  pull_request:\n${paths}`)
    .replace(/^( {2}push:\n {4}branches: \[main\]\n)/m, `$1${paths}`);
  out = out.replace(/^jobs:$/m, `defaults:\n  run:\n    working-directory: ${dir}\n\njobs:`);
  return out;
}

/**
 * One Renovate configuration for the repository: Renovate reads only the root file. Each app's
 * package rules keep their meaning, limited to the app's folder.
 */
export function mergeRenovate(root, apps) {
  const merged = { ...root, packageRules: [...(root.packageRules ?? [])] };
  for (const [app, config] of Object.entries(apps)) {
    for (const rule of config.packageRules ?? []) {
      const files = rule.matchFileNames?.map((file) => `apps/${app}/${file}`) ?? [`apps/${app}/**`];
      merged.packageRules.push({ ...rule, matchFileNames: files });
    }
  }
  return merged;
}
