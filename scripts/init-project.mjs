#!/usr/bin/env node
// Initializes the full stack (engineering-standards ADR-0011 and ADR-0017): fetches the pinned
// starter commits into apps/, asks once for the shared answers, runs each starter's own
// `npm run init` with derived inputs, coordinates the local API port and client URLs, then
// turns this template into the project. Nothing outside apps/ changes until every app is
// initialized, and a failure removes apps/ and restores the root files.
//
//   npm run init                                  interactive
//   npm run init -- --config stack.json --yes     non-interactive (docs/initialization.md)
//   npm run init -- --config stack.json --dry-run validate only; changes nothing
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  APPS,
  appConfigs,
  appModules,
  applyMarkers,
  deriveProfile,
  mergeRenovate,
  moduleSelectionProblems,
  profileModules,
  relocateWorkflow,
  stackProblems,
  toggleModule,
  workflowFileName,
} from './lib/stack.mjs';
import {
  displayLocation,
  fetchStarter,
  npmCommand,
  readStack,
  run,
  starterSource,
} from './lib/starters.mjs';

const MARKER = '.starter-kit.json';
const TOTAL = 6;
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const log = (message) => console.log(`[init] ${message}`);
const step = (number, title) => console.log(`\n[init] Step ${number}/${TOTAL}: ${title}`);

class StepError extends Error {
  constructor(stepNumber, message, output) {
    super(message);
    this.step = stepNumber;
    this.output = output;
  }
}

export function parseArgs(argv) {
  const args = { config: undefined, yes: false, dryRun: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--config') {
      args.config = argv[index + 1];
      index += 1;
      if (!args.config) throw new Error('--config needs a file');
    } else if (arg === '--yes') args.yes = true;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

function satisfiesEngine(version) {
  const [major, minor] = version.split('.').map(Number);
  return major === 26 && minor >= 15;
}

/** HEAD exists, the tree is clean (untracked files included) and nothing was initialized. */
export function verifyWorkspaceSafety(root, expectedHead) {
  let head;
  try {
    head = run('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root }).trim();
  } catch {
    throw new StepError(
      1,
      'This directory has no commit yet. Commit it once, then run init again:\n' +
        '  git init && git add -A && git commit -m "chore: import starter"',
    );
  }
  if (expectedHead !== undefined && head !== expectedHead) {
    throw new StepError(TOTAL, 'HEAD changed during initialization; the root was not changed.');
  }
  const untracked = expectedHead === undefined ? 'all' : 'normal';
  const status = run('git', ['status', '--porcelain=v1', `--untracked-files=${untracked}`], {
    cwd: root,
  });
  const unexpected = status
    .split('\n')
    .filter((line) => line !== '' && !(expectedHead !== undefined && line === '?? apps/'));
  if (unexpected.length > 0) {
    throw new StepError(
      1,
      'The working tree must be clean, including untracked files, so that nothing can be lost.\n' +
        `Commit, stash or remove these paths, then run init again:\n${unexpected.join('\n')}`,
    );
  }
  if (existsSync(path.join(root, MARKER))) {
    throw new StepError(1, `${MARKER} exists: this project was already initialized.`);
  }
  if (expectedHead === undefined && existsSync(path.join(root, 'apps'))) {
    throw new StepError(1, 'apps/ exists; remove it, then run init again.');
  }
  return head;
}

/** The starters' own input rules, derivations and prompt helper, from the fetched commits. */
async function loadLibraries(root) {
  const load = (file) => import(pathToFileURL(path.join(root, 'apps', file)).href);
  const [api, web, mobile, prompt, apiSetup] = await Promise.all([
    load('api/scripts/lib/inputs.mjs'),
    load('web/scripts/lib/inputs.mjs'),
    load('mobile/scripts/lib/identity.mjs'),
    load('web/scripts/lib/prompt.mjs'),
    load('api/scripts/setup-env.mjs'),
  ]);
  const webSiteUrl = readJson(path.join(root, 'apps/web/site.identity.json')).siteUrl;
  const manifests = Object.fromEntries(
    APPS.map((app) => [app, readJson(path.join(root, 'apps', app, 'starter.modules.json'))]),
  );
  return { api, web, mobile, prompt, apiSetup, webSiteUrl, manifests };
}

// --- Questions ---------------------------------------------------------------------------------

const firstProblem = (problems) => problems[0];

async function promptModules(prompter, manifest) {
  const names = Object.keys(manifest.modules);
  const titles = (list) => list.map((name) => manifest.modules[name].title).join(', ');
  const recommended = profileModules(manifest, 'recommended');
  const others = names.filter((name) => !recommended.includes(name));
  const profile = await prompter.select('Which features do you want?', [
    {
      value: 'recommended',
      label: 'Recommended',
      description: `${titles(recommended)}. A good start for most products.`,
    },
    { value: 'full', label: 'Full', description: `Everything, adding ${titles(others)}.` },
    {
      value: 'minimal',
      label: 'Minimal',
      description:
        'No optional features: the web and mobile apps and the API with its database, no sign-in.',
    },
    { value: 'custom', label: 'Custom', description: 'Choose each feature yourself.' },
  ]);
  if (profile !== 'custom') return profileModules(manifest, profile);
  return prompter.multiSelect(
    'Choose the features to keep',
    names.map((name) => ({
      value: name,
      label: manifest.modules[name].title,
      description: manifest.modules[name].description,
    })),
    {
      initial: recommended,
      toggle: (kept, name, on) => toggleModule(manifest, kept, name, on),
      validate: (kept) => moduleSelectionProblems(manifest, kept)[0],
    },
  );
}

export async function promptInputs(prompter, manifest, libs) {
  const { api, web, mobile } = libs;
  prompter.heading('Set up your full-stack project');
  prompter.note(
    'One set of questions for the web app, the mobile app and the API; press Enter to accept a ' +
      'suggestion. Ports, secrets and API addresses are set up for you.',
  );
  const displayName = await prompter.text('Project name', {
    hint: 'Shown in the web app, under the mobile app icon and in the API docs, e.g. "Acme Field".',
    validate: (value) =>
      firstProblem([
        ...api.validateDisplayName(value),
        ...web.validateDisplayName(value),
        ...mobile.validateDisplayName(value),
      ]),
  });
  const description = await prompter.text('One-sentence description', {
    initial: `${displayName}: a web app, a mobile app and their API.`,
    hint: 'Used in the README files and package.json files.',
    validate: (value) => (value ? undefined : 'A description is required'),
  });
  const copyrightHolder = await prompter.text('Copyright holder', {
    hint:
      "Who owns this code: your full name, or your company's legal name. It goes into every MIT " +
      'LICENSE as "Copyright (c) <year> <holder>". Ask your employer or client if unsure.',
    validate: (value) => (value ? undefined : 'Enter the owner as it should appear in LICENSE'),
  });
  const siteUrl = await prompter.text('Public web address', {
    initial: libs.webSiteUrl,
    hint:
      'Where people will open the web app in production, e.g. https://app.acme.com (no path). ' +
      `Not known yet? Keep ${libs.webSiteUrl}: development uses http://localhost:3000, and ` +
      'production refuses to start until SITE_URL is set.',
    validate: (value) => firstProblem(web.validateSiteUrl(value)),
  });
  const slug = mobile.toSlug(displayName);
  const domain = await prompter.text("Your organization's domain", {
    hint:
      'App stores identify the mobile app by this domain reversed, e.g. acme.com gives ' +
      `com.acme.${slug.replaceAll('-', '')}. Use a domain you or your company control; the ` +
      'identifier cannot change once the app is published. No domain? One you own, such as ' +
      'your-name.github.io, works too.',
    validate: (value) => {
      const id = mobile.toAppId(value, slug);
      if (!id) return 'Enter a domain such as acme.com';
      return firstProblem(mobile.validateAppId(id, 'The resulting identifier'));
    },
  });
  const modules = await promptModules(prompter, manifest);
  const locales = await prompter.select('Web app languages', [
    {
      value: ['en', 'tr'],
      label: 'English and Turkish',
      description: 'Shows how a second language works (Turkish under /tr); add your own later.',
    },
    { value: ['en'], label: 'English only', description: 'The Turkish example is removed.' },
  ]);

  const inputs = { displayName, description, copyrightHolder, siteUrl, domain, locales, modules };
  const selection = appModules(manifest, modules, libs.manifests);
  const configs = appConfigs(inputs, selection, libs);
  const names = [configs.api.packageName, configs.web.packageName, configs.mobile.packageName];
  prompter.note(
    `Technical settings: npm packages ${names.map((n) => `"${n ?? '(enter one)'}"`).join(', ')}; ` +
      `database "${configs.api.databaseName}"; cookie prefix "${configs.web.cookiePrefix}"; ` +
      `mobile app ID ${configs.mobile.iosBundleIdentifier}, URL scheme ${configs.mobile.scheme}.`,
  );
  const ready = stackProblems(inputs, configs, manifest, libs).problems.length === 0;
  const review = !ready
    ? true
    : await prompter.select('Technical settings', [
        { value: false, label: 'Use these suggestions', description: 'Recommended.' },
        { value: true, label: 'Review and change them' },
      ]);
  if (!review) return inputs;
  inputs.packageName = await prompter.text('npm package name prefix', {
    initial: api.toPackageName(displayName),
    hint: 'Lowercase words joined by hyphens; the apps are named <prefix>-api, -web and -mobile.',
    validate: (value) => firstProblem(api.validatePackageName(`${value}-mobile`)),
  });
  inputs.api = {
    databaseName: await prompter.text('PostgreSQL database name', {
      initial: api.toDatabaseName(inputs.packageName),
      validate: (value) => firstProblem(api.validateDatabaseName(value)),
    }),
  };
  inputs.web = {
    cookiePrefix: await prompter.text('Web cookie and storage name prefix', {
      initial: web.toCookiePrefix(inputs.packageName),
      hint: 'Names the session cookie (__Host-<prefix>-session) and browser storage keys.',
      validate: (value) => firstProblem(web.validateCookiePrefix(value)),
    }),
  };
  const appId = await prompter.text(
    'Mobile app ID (iOS bundle identifier and Android application ID)',
    {
      initial: configs.mobile.iosBundleIdentifier,
      validate: (value) => firstProblem(mobile.validateAppId(value, 'The app ID')),
    },
  );
  inputs.mobile = { iosBundleIdentifier: appId, androidApplicationId: appId };
  return inputs;
}

// --- Running the starters' initializers ---------------------------------------------------------

/**
 * Runs an app's `npm run init`, showing its step lines as progress. The full output is kept and
 * shown only when it fails.
 */
function runAppInit(app, cwd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(npmCommand, ['run', '--silent', 'init', '--', ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0' },
    });
    const lines = [];
    let pending = '';
    const collect = (chunk) => {
      pending += chunk.toString();
      const parts = pending.split('\n');
      pending = parts.pop();
      for (const line of parts) {
        lines.push(line);
        if (lines.length > 400) lines.shift();
        const progress = /^\[init\] (Step \d+\/\d+: .*)$/.exec(line);
        if (progress) console.log(`  ${app.padEnd(6)} ${progress[1]}`);
      }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', reject);
    child.on('close', (code) => {
      if (pending) lines.push(pending);
      if (code === 0) resolve(lines);
      else {
        const error = new Error(`${app}: its initializer failed (exit code ${code})`);
        error.output = lines.slice(-60).join('\n');
        reject(error);
      }
    });
  });
}

function writeConfig(directory, app, config) {
  const file = path.join(directory, `${app}.json`);
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  return file;
}

/** The API port the API's own setup chose (.env PORT), or undefined. */
export function readEnvValue(text, key) {
  const match = new RegExp(`^${key}=(.*)$`, 'm').exec(text);
  return match ? match[1].trim().replace(/^(['"])(.*)\1$/, '$2') : undefined;
}

// --- Composing the root ------------------------------------------------------------------------

/** Root file changes with an in-memory backup, so a failure can restore the template. */
function createChanges(root) {
  const backups = new Map();
  const remember = (file) => {
    const full = path.join(root, file);
    if (!backups.has(file)) backups.set(file, existsSync(full) ? readFileSync(full) : null);
  };
  return {
    write(file, content) {
      remember(file);
      writeFileSync(path.join(root, file), content);
    },
    remove(file) {
      const full = path.join(root, file);
      if (!existsSync(full)) return;
      if (statSync(full).isDirectory()) {
        for (const entry of readdirSync(full)) this.remove(path.join(file, entry));
        rmSync(full, { recursive: true, force: true });
        return;
      }
      remember(file);
      rmSync(full);
    },
    restore() {
      for (const [file, content] of backups) {
        const full = path.join(root, file);
        if (content === null) {
          rmSync(full, { force: true });
        } else {
          mkdirSync(path.dirname(full), { recursive: true });
          writeFileSync(full, content);
        }
      }
    },
  };
}

function composeRoot(root, { inputs, configs, kept, manifest, record, apiPort }) {
  const changes = createChanges(root);
  try {
    const renovate = {};
    for (const app of APPS) {
      const dir = path.join('apps', app);
      rmSync(path.join(root, dir, '.git'), { recursive: true, force: true });
      const workflows = path.join(root, dir, '.github/workflows');
      if (existsSync(workflows)) {
        for (const file of readdirSync(workflows)) {
          const text = readFileSync(path.join(workflows, file), 'utf8');
          changes.write(
            path.join('.github/workflows', workflowFileName(app, file)),
            relocateWorkflow(text, app, file),
          );
        }
      }
      rmSync(path.join(root, dir, '.github'), { recursive: true, force: true });
      const appRenovate = path.join(root, dir, 'renovate.json');
      if (existsSync(appRenovate)) {
        renovate[app] = readJson(appRenovate);
        rmSync(appRenovate);
      }
    }
    changes.write(
      'renovate.json',
      `${JSON.stringify(mergeRenovate(readJson(path.join(root, 'renovate.json')), renovate), null, 2)}\n`,
    );

    const tracked = run('git', ['ls-files'], { cwd: root }).split('\n').filter(Boolean);
    const setupOnly = manifest.setupOnly.paths;
    const isSetupOnly = (file) =>
      setupOnly.some((entry) => file === entry || file.startsWith(`${entry}/`));
    for (const file of tracked) {
      if (isSetupOnly(file) || file === 'package-lock.json') continue;
      const text = readFileSync(path.join(root, file), 'utf8');
      if (!/@module |@setup:/.test(text)) continue;
      changes.write(file, applyMarkers(text, kept));
    }

    const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
    changes.write(
      'README.md',
      readme.replace(/^# .*\n/, `# ${inputs.displayName}\n\n${inputs.description}\n`),
    );
    const license = readFileSync(path.join(root, 'LICENSE'), 'utf8');
    changes.write(
      'LICENSE',
      license.replace(
        /^Copyright \(c\) .*$/m,
        `Copyright (c) ${new Date().getFullYear()} ${inputs.copyrightHolder}`,
      ),
    );
    const pkg = readJson(path.join(root, 'package.json'));
    pkg.name = configs.api.packageName.replace(/-api$/, '');
    pkg.description = inputs.description;
    pkg.version = '0.1.0';
    for (const script of manifest.setupOnly.scripts) delete pkg.scripts[script];
    if (!kept.includes('auth')) delete pkg.scripts['test:integration'];
    changes.write('package.json', `${JSON.stringify(pkg, null, 2)}\n`);
    if (!kept.includes('auth')) changes.remove('scripts/integration.mjs');
    for (const entry of setupOnly) changes.remove(entry);

    if (!existsSync(path.join(root, 'node_modules'))) {
      run(npmCommand, ['ci', '--no-audit', '--no-fund'], { cwd: root });
    }
    run(npmCommand, ['exec', '--', 'prettier', '--write', '--log-level=warn', '.'], { cwd: root });
    run(npmCommand, ['run', '--silent', 'validate:root'], { cwd: root });
    changes.write(MARKER, `${JSON.stringify(record, null, 2)}\n`);
    log(`Root checks passed; the API listens on port ${apiPort} locally.`);
  } catch (error) {
    changes.restore();
    throw error;
  }
}

function nextSteps(kept, apiPort) {
  return [
    'Next steps',
    '  nvm use            # Node.js from .nvmrc (or fnm use / volta)',
    `  npm run dev        # PostgreSQL in Docker, migrations, API http://127.0.0.1:${apiPort}/docs, web http://localhost:3000`,
    '  npm run ios        # second terminal: the iOS simulator (Xcode and CocoaPods)',
    '  npm run android    # or the Android emulator (JDK 17 and the Android SDK)',
    ...(kept.includes('auth')
      ? ['  npm run test:integration   # web and mobile sign-in against this API (Docker)']
      : []),
    '',
    'Commit the changes ("git status" lists them); create-tamson-app commits them for you.',
  ].join('\n');
}

// --- Main ---------------------------------------------------------------------------------------

export async function main(argv = process.argv.slice(2), { cwd = process.cwd() } = {}) {
  const args = parseArgs(argv);
  if (args.help) {
    console.log('Usage: npm run init [-- --config <file>] [--yes] [--dry-run]');
    return 0;
  }
  const root = run('git', ['rev-parse', '--show-toplevel'], { cwd }).trim();
  const manifest = readJson(path.join(root, 'starter.modules.json'));
  const stack = readStack(root);
  const started = Date.now();
  let fetched = false;
  let completed = false;
  let prompter;
  const configDir = mkdtempSync(path.join(tmpdir(), 'fullstack-starter-config-'));
  const cleanup = () => {
    if (fetched && !completed) rmSync(path.join(root, 'apps'), { recursive: true, force: true });
    rmSync(configDir, { recursive: true, force: true });
  };
  const onSignal = () => {
    cleanup();
    console.error('\n[init] Cancelled; apps/ was removed and the root is unchanged.');
    process.exit(130);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    step(1, 'Check prerequisites and the workspace');
    const problems = [];
    if (!satisfiesEngine(process.versions.node)) {
      problems.push(`Node.js >=26.15.0 <27 is required (running ${process.versions.node})`);
    }
    for (const [tool, toolArgs] of [
      ['git', ['--version']],
      [npmCommand, ['--version']],
      ['tar', ['--version']],
    ]) {
      try {
        run(tool, toolArgs);
      } catch {
        problems.push(`${tool} is required on PATH`);
      }
    }
    if (problems.length > 0) throw new StepError(1, problems.join('\n  - '));
    const head = verifyWorkspaceSafety(root);

    step(2, 'Fetch the pinned starters and check the inputs');
    fetched = true;
    for (const app of APPS) {
      const entry = stack.apps[app];
      const source = starterSource(entry);
      try {
        fetchStarter(source, entry.commit, path.join(root, 'apps', app));
      } catch (error) {
        throw new StepError(
          2,
          `Cannot fetch ${entry.starter} ${entry.commit.slice(0, 12)} from ${displayLocation(source)}: ${error.message}`,
          source.kind === 'remote'
            ? 'Check your Git access to the starter repositories (they may be private), or set ' +
                'TAMSON_STARTERS_SOURCE to a directory with local clones of them.'
            : 'Check that the clone contains this commit (git fetch in that clone).',
        );
      }
      log(`${app.padEnd(6)} ${entry.starter} ${entry.commit.slice(0, 12)}`);
    }
    const libs = await loadLibraries(root);

    let inputs;
    if (args.config) {
      inputs = readJson(path.resolve(cwd, args.config));
    } else {
      prompter = libs.prompt.createPrompter();
      try {
        inputs = await promptInputs(prompter, manifest, libs);
      } catch (error) {
        if (error instanceof libs.prompt.PromptCancelled) {
          prompter.close();
          cleanup();
          log('Cancelled; nothing was changed.');
          return 1;
        }
        throw error;
      }
    }
    const kept = Array.isArray(inputs.modules) ? inputs.modules : [];
    const selection = appModules(manifest, kept, libs.manifests);
    const predictedPort = await libs.apiSetup.freePort(libs.apiSetup.LOCAL_API_PORT);
    let configs = appConfigs(inputs, selection, libs, { apiPort: predictedPort });
    const checked = stackProblems(inputs, configs, manifest, libs);
    if (checked.problems.length > 0) {
      throw new StepError(2, `Invalid input:\n  - ${checked.problems.join('\n  - ')}`);
    }
    for (const warning of checked.warnings) log(`Warning: ${warning}`);
    const profile = deriveProfile(manifest, kept);
    const titles = (names) =>
      names.map((name) => manifest.modules[name].title).join(', ') || 'none';
    const removed = Object.keys(manifest.modules).filter((name) => !kept.includes(name));
    console.log(`
[init] Plan
  Project      ${inputs.displayName}
  Apps         API ${configs.api.packageName} (database ${configs.api.databaseName}), web ${configs.web.packageName}, mobile ${configs.mobile.packageName} (${configs.mobile.iosBundleIdentifier})
  Features     ${titles(kept)} (${profile} profile)
  Left out     ${titles(removed)}
  Per app      api [${selection.api.join(', ')}]; web [${selection.web.join(', ')}]; mobile [${selection.mobile.join(', ')}]`);

    if (args.dryRun) {
      step(3, "Check each app's inputs with its own initializer (dry run)");
      for (const app of APPS) {
        await runAppInit(app, path.join(root, 'apps', app), [
          '--config',
          writeConfig(configDir, app, configs[app]),
          '--yes',
          '--dry-run',
        ]);
      }
      cleanup();
      log('Dry run passed; nothing was written.');
      return 0;
    }
    if (prompter && !args.yes) {
      const proceed = await prompter
        .confirm('Create the project with this plan?')
        .catch(() => false);
      if (!proceed) {
        prompter.close();
        cleanup();
        log('Cancelled; nothing was changed.');
        return 1;
      }
    }
    prompter?.close();

    let apiPort = predictedPort;
    const titlesByApp = { api: 'the API', web: 'the web app', mobile: 'the mobile app' };
    for (const [index, app] of APPS.entries()) {
      step(3 + index, `Initialize ${titlesByApp[app]} (${stack.apps[app].starter} npm run init)`);
      const appStarted = Date.now();
      await runAppInit(app, path.join(root, 'apps', app), [
        '--config',
        writeConfig(configDir, app, configs[app]),
        '--yes',
      ]).catch((error) => {
        throw new StepError(3 + index, error.message, error.output);
      });
      log(`${app} initialized in ${Math.round((Date.now() - appStarted) / 1000)} s`);
      if (app === 'api') {
        const envFile = path.join(root, 'apps/api/.env');
        const port = existsSync(envFile)
          ? Number(readEnvValue(readFileSync(envFile, 'utf8'), 'PORT'))
          : NaN;
        if (Number.isInteger(port) && port > 0) apiPort = port;
        configs = appConfigs(inputs, selection, libs, { apiPort });
      }
    }

    step(6, 'Compose the stack and check the root');
    verifyWorkspaceSafety(root, head);
    const record = {
      starter: manifest.starter,
      starterVersion: `${readJson(path.join(root, 'package.json')).version}+${head.slice(0, 12)}`,
      standardsVersion: manifest.standardsVersion,
      profile,
      modules: kept,
      apps: Object.fromEntries(
        APPS.map((app) => [
          app,
          { starter: stack.apps[app].starter, commit: stack.apps[app].commit },
        ]),
      ),
    };
    composeRoot(root, { inputs, configs, kept, manifest, record, apiPort });
    completed = true;
    cleanup();
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(`
[init] Done in ${seconds} s: ${inputs.displayName} (${profile} profile).
${nextSteps(kept, apiPort)}`);
    return 0;
  } catch (error) {
    prompter?.close();
    cleanup();
    const where = error instanceof StepError ? `Step ${error.step}/${TOTAL} failed` : 'Failed';
    console.error(`\n[init] ${where}: ${error.message}`);
    if (error.output) console.error(error.output);
    console.error(
      fetched
        ? '[init] apps/ was removed and the root files are unchanged; fix the cause and run init again.'
        : '[init] Nothing was changed.',
    );
    return 1;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main();
