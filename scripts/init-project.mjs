#!/usr/bin/env node
// Initializes the full stack (engineering-standards ADR-0011 and ADR-0017): fetches the pinned
// starter commits into a disposable copy, asks once for the shared answers, runs each starter's own
// `npm run init` with derived inputs, coordinates the local API port and client URLs, then
// applies the verified stack to the original clean checkout.
//
//   npm run init                                  interactive
//   npm run init -- --config stack.json --yes     non-interactive (docs/initialization.md)
//   npm run init -- --config stack.json --dry-run validate only; changes nothing
import {
  featureChoices,
  finishSetup,
  languageName,
  progress,
  projectSummary,
  trackOperation,
  verbose,
  welcome,
} from './lib/onboarding.mjs';
import { spawn } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate, setTimeout } from 'node:timers/promises';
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
import { CLIENTS, trackClient, readEnvValue } from './stack.mjs';

const MARKER = '.starter-kit.json';
const TOTAL = 6;
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const log = (message) => {
  if (verbose() || /^(Warning|Cancelled|Dry run)/.test(message)) console.log(message);
};
const step = (number, title) => progress(number, TOTAL, title);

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
export function verifyWorkspaceSafety(root, expectedHead, staging) {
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
  const phase = expectedHead === undefined ? 1 : TOTAL;
  if (lstatSync(path.join(root, 'apps'), { throwIfNoEntry: false })) {
    throw new StepError(phase, 'apps/ already exists. Move it aside before running init.');
  }
  const scope = staging ? ['--', '.', `:(exclude,literal)${path.basename(staging)}`] : [];
  const status = run('git', ['status', '--porcelain=v1', '--untracked-files=all', ...scope], {
    cwd: root,
  }).trimEnd();
  if (status) {
    throw new StepError(
      phase,
      'The working tree must be clean, including untracked files, so that nothing can be lost.\n' +
        `Commit, stash or remove these paths, then run init again:\n${status}`,
    );
  }
  if (existsSync(path.join(root, MARKER))) {
    throw new StepError(1, `${MARKER} exists: this project was already initialized.`);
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
  const recommended = profileModules(manifest, 'recommended');
  const profile = await prompter.select('Which features do you want?', [
    {
      value: 'recommended',
      label: 'Recommended',
      description:
        'Start with a practical set of features for most projects. Review your choices before creating it.',
    },
    {
      value: 'full',
      label: 'Full',
      description:
        'Try every optional feature, including the ones you can leave out of a smaller project.',
    },
    {
      value: 'minimal',
      label: 'Minimal',
      description:
        'No optional features: the web and mobile apps and the API with its database, no sign-in.',
    },
    {
      value: 'custom',
      label: 'Custom',
      description: 'Read what each feature does and pick only what you need.',
    },
  ]);
  if (profile !== 'custom') return profileModules(manifest, profile);
  return prompter.multiSelect('Choose the features to keep', featureChoices(manifest), {
    initial: recommended,
    toggle: (kept, name, on) => toggleModule(manifest, kept, name, on),
    validate: (kept) => moduleSelectionProblems(manifest, kept)[0],
  });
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
  const copyrightHolder = await prompter.text('Who owns this code?', {
    hint:
      'Enter the person or company that owns the code, for example Maya Chen or Acme Ltd. ' +
      'The name you enter appears in the MIT license. Check with your employer or client if you are unsure.',
    validate: (value) => (value ? undefined : 'Enter the owner as it should appear in LICENSE'),
  });
  const modules = await promptModules(prompter, manifest);
  const locales = await prompter.select('Web app languages', [
    {
      value: ['en', 'tr'],
      label: 'English + Turkish example',
      description: 'English is the default. Turkish under /tr shows how to add another language.',
    },
    {
      value: ['en'],
      label: 'English only',
      description: 'Keep just English. You can add translations later.',
    },
  ]);

  const inputs = {
    displayName,
    description,
    copyrightHolder,
    domain: 'example.test',
    locales,
    modules,
  };
  const selection = appModules(manifest, modules, libs.manifests);
  const configs = appConfigs(inputs, selection, libs);
  const ready = stackProblems(inputs, configs, manifest, libs).problems.length === 0;
  const review = !ready
    ? true
    : await prompter.select('Advanced settings', [
        { value: false, label: 'Use development defaults', description: 'Recommended.' },
        { value: true, label: 'Edit advanced settings' },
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
  inputs.siteUrl = await prompter.text('Production web address', {
    initial: libs.webSiteUrl,
    hint: 'Use your HTTPS origin before deploying. The placeholder is for local setup.',
    validate: (value) => firstProblem(web.validateSiteUrl(value)),
  });
  inputs.domain = await prompter.text('Organization domain (optional)', {
    initial: 'example.test',
    hint: 'Used to suggest your mobile ID. Choose a domain you control before shipping.',
    validate: (value) =>
      mobile.toAppId(value, mobile.toSlug(displayName))
        ? undefined
        : 'Enter a domain such as acme.com',
  });
  const suggestedId = mobile.toAppId(inputs.domain, mobile.toSlug(displayName));
  const appId = await prompter.text(
    'Mobile app ID (iOS bundle identifier and Android application ID)',
    {
      initial: suggestedId,
      validate: (value) => firstProblem(mobile.validateAppId(value, 'The app ID')),
    },
  );
  inputs.mobile = { iosBundleIdentifier: appId, androidApplicationId: appId };
  return inputs;
}

// --- Running the starters' initializers ---------------------------------------------------------

/** Put npm and its descendants in their own process group so cancellation reaches all of them. */
async function runNpm(
  cwd,
  args,
  {
    signal,
    scratch,
    label = `npm ${args[0]}`,
    onLine = (line) => {
      if (verbose() || /\b(?:warn(?:ing)?|error|fatal)\b/i.test(line)) console.log(line);
    },
    nestedApp = false,
    operation,
  },
) {
  signal.throwIfAborted();
  const grouped = process.platform !== 'win32';
  const { FORCE_COLOR: _forceColor, ...env } = process.env;
  const child = spawn(npmCommand, args, {
    cwd,
    detached: grouped,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...env,
      NO_COLOR: '1',
      TMPDIR: scratch,
      TMP: scratch,
      TEMP: scratch,
      ...(nestedApp ? { TAMSON_INIT_NESTED: '1' } : {}),
    },
  });
  const activity = operation && trackOperation(operation);
  const lines = [];
  for (const stream of [child.stdout, child.stderr]) {
    let pending = '';
    const collect = (line) => {
      lines.push(line);
      if (lines.length > 60) lines.shift();
      if (activity && (verbose() || /\b(?:warn(?:ing)?|error|fatal)\b/i.test(line))) {
        activity.write(() => onLine(line));
      } else if (!activity) onLine(line);
    };
    stream.setEncoding('utf8').on('data', (chunk) => {
      const parts = (pending + chunk).split('\n');
      pending = parts.pop();
      parts.forEach(collect);
    });
    stream.on('end', () => {
      if (pending) collect(pending);
    });
  }
  let spawnError;
  child.on('error', (error) => {
    spawnError = error;
  });
  const closed = new Promise((resolve) => child.once('close', resolve));
  const send = (name) => {
    if (!child.pid) return;
    try {
      if (grouped) process.kill(-child.pid, name);
      else child.kill(name);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  };
  let cancellation;
  const cancel = () => {
    cancellation = (async () => {
      send('SIGTERM');
      await Promise.race([closed, setTimeout(3000, undefined, { ref: false })]);
      // A descendant can outlive npm even after its streams close.
      send('SIGKILL');
    })();
  };
  signal.addEventListener('abort', cancel, { once: true });
  let succeeded = false;
  try {
    const code = await closed;
    await cancellation;
    signal.throwIfAborted();
    if (spawnError) throw spawnError;
    if (code !== 0) {
      const error = new Error(`${label} (exit code ${code})`);
      error.output = lines.join('\n');
      throw error;
    }
    succeeded = true;
  } finally {
    activity?.finish(succeeded);
    signal.removeEventListener('abort', cancel);
  }
}

function runAppInit(app, cwd, args, commandOptions) {
  return runNpm(cwd, ['run', '--silent', 'init', '--', ...args], {
    ...commandOptions,
    nestedApp: true,
    operation: args.includes('--dry-run')
      ? 'Check ' + app + ' inputs'
      : 'Install and verify ' + app,
    label: `${app}: its initializer failed`,
    onLine(line) {
      const progress = /^\[init\] (Step \d+\/\d+: .*)$/.exec(line);
      if (verbose() && progress) console.log('  ' + app.padEnd(6) + ' ' + progress[1]);
      else if (
        verbose() ||
        (/\b(?:warn(?:ing)?|error|fatal)\b/i.test(line) && !line.startsWith('(Use '))
      )
        console.log('  ' + app + ': ' + line);
    },
  });
}

function writeConfig(directory, app, config) {
  const file = path.join(directory, `${app}.json`);
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  return file;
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
    write(file, content, { exclusive = false } = {}) {
      if (exclusive) {
        writeFileSync(path.join(root, file), content, { flag: 'wx' });
        backups.set(file, null);
        return;
      }
      remember(file);
      writeFileSync(path.join(root, file), content);
    },
    remove(file) {
      const full = path.join(root, file);
      if (!existsSync(full)) return;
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

async function composeRoot(root, { inputs, configs, kept, manifest, record }, commandOptions) {
  const write = (file, content) => writeFileSync(path.join(root, file), content);
  const remove = (file) => rmSync(path.join(root, file), { recursive: true, force: true });
  const renovate = {};
  for (const app of APPS) {
    const dir = path.join('apps', app);
    rmSync(path.join(root, dir, '.git'), { recursive: true, force: true });
    const workflows = path.join(root, dir, '.github/workflows');
    if (existsSync(workflows)) {
      for (const file of readdirSync(workflows)) {
        const text = readFileSync(path.join(workflows, file), 'utf8');
        write(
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
  write(
    'renovate.json',
    `${JSON.stringify(mergeRenovate(readJson(path.join(root, 'renovate.json')), renovate), null, 2)}\n`,
  );

  const tracked = run('git', ['ls-files', '-z'], { cwd: root }).split('\0').filter(Boolean);
  const setupOnly = manifest.setupOnly.paths;
  const isSetupOnly = (file) =>
    setupOnly.some((entry) => file === entry || file.startsWith(`${entry}/`));
  for (const file of tracked) {
    if (isSetupOnly(file) || file === 'package-lock.json') continue;
    const text = readFileSync(path.join(root, file), 'utf8');
    if (!/@module |@setup:/.test(text)) continue;
    write(file, applyMarkers(text, kept));
  }

  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  write(
    'README.md',
    readme.replace(/^# .*\n/, () => `# ${inputs.displayName}\n\n${inputs.description}\n`),
  );
  const license = readFileSync(path.join(root, 'LICENSE'), 'utf8');
  write(
    'LICENSE',
    license.replace(
      /^Copyright \(c\) .*$/m,
      () => `Copyright (c) ${new Date().getFullYear()} ${inputs.copyrightHolder}`,
    ),
  );
  const pkg = readJson(path.join(root, 'package.json'));
  pkg.name = configs.api.packageName.replace(/-api$/, '');
  pkg.description = inputs.description;
  pkg.version = '0.1.0';
  for (const script of manifest.setupOnly.scripts) delete pkg.scripts[script];
  if (!kept.includes('auth')) delete pkg.scripts['test:integration'];
  write('package.json', `${JSON.stringify(pkg, null, 2)}\n`);
  if (!kept.includes('auth')) remove('scripts/integration.mjs');
  for (const entry of setupOnly) remove(entry);

  await runNpm(root, ['ci', '--no-audit', '--no-fund'], {
    ...commandOptions,
    operation: 'Install stack dependencies',
  });
  await runNpm(
    root,
    ['exec', '--', 'prettier', '--write', '--log-level=warn', '.'],
    commandOptions,
  );
  await runNpm(root, ['run', '--silent', 'validate:root'], {
    ...commandOptions,
    label: 'Root validation failed',
    operation: 'Verify the stack',
  });
  write(MARKER, `${JSON.stringify(record, null, 2)}\n`);
}

/** Applies only the validated template files and apps from this run. */
function applyProject(root, project, head, staging) {
  verifyWorkspaceSafety(root, head, staging);
  const tracked = new Set(
    run('git', ['ls-files', '-z'], { cwd: root }).split('\0').filter(Boolean),
  );
  const workflows = '.github/workflows';
  const generated = readdirSync(path.join(project, workflows))
    .map((name) => path.join(workflows, name))
    .filter((file) => !tracked.has(file));
  for (const file of [...generated, MARKER]) {
    if (lstatSync(path.join(root, file), { throwIfNoEntry: false })) {
      throw new StepError(TOTAL, `${file} already exists. Move it aside before running init.`);
    }
  }

  const apps = path.join(root, 'apps');
  const dependencies = path.join(root, 'node_modules');
  const changes = createChanges(root);
  const emptied = new Set();
  let reservedDependencies = false;
  let installedDependencies = false;
  // Reserve the destination exclusively. If anything is added to the reserved directory,
  // rename fails and rollback only attempts to remove an empty directory.
  mkdirSync(apps);
  try {
    for (const file of [...tracked, ...generated]) {
      const original = path.join(root, file);
      const staged = path.join(project, file);
      if (!existsSync(staged)) {
        changes.remove(file);
        emptied.add(path.dirname(original));
      } else {
        const content = readFileSync(staged);
        if (!existsSync(original) || !readFileSync(original).equals(content)) {
          changes.write(file, content, { exclusive: !tracked.has(file) });
        }
      }
    }
    for (const dir of [...emptied].sort((a, b) => b.length - a.length)) {
      if (dir !== root) removeEmptyDirectory(dir);
    }
    if (!lstatSync(dependencies, { throwIfNoEntry: false })) {
      mkdirSync(dependencies);
      reservedDependencies = true;
      renameSync(path.join(project, 'node_modules'), dependencies);
      installedDependencies = true;
    }
    changes.write(MARKER, readFileSync(path.join(project, MARKER)), { exclusive: true });
    renameSync(path.join(project, 'apps'), apps);
  } catch (error) {
    changes.restore();
    if (installedDependencies) {
      renameSync(dependencies, path.join(project, 'node_modules'));
    } else if (reservedDependencies) {
      removeEmptyDirectory(dependencies);
    }
    removeEmptyDirectory(apps);
    throw error;
  }
}

function removeEmptyDirectory(directory) {
  try {
    rmdirSync(directory);
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
  }
}

export function nextSteps(kept) {
  return [
    'Next steps',
    '  nvm use            # Node.js from .nvmrc (or fnm use / volta)',
    '  Start Docker with Compose v2.',
    '  npm run dev        # starts services and prints the selected web and API URLs',
    '  Open the printed Swagger URL and try GET /health/ready.',
    ...(kept.includes('auth')
      ? [
          '  Register on the web app and sign in on mobile with the same account. In Swagger use POST /v1/auth/sessions and Authorize with the access token.',
        ]
      : []),
    '  Try POST /v1/notes in Swagger.',
    ...(kept.includes('rbac')
      ? [
          '  In another terminal run (cd apps/api && node scripts/demo-admin.mjs) to try GET /v1/admin/users as a temporary admin.',
        ]
      : []),
    ...(kept.includes('query') ? ['  Check service status on Home.'] : []),
    ...(kept.includes('state') ? ['  Dismiss tips on Home and reload.'] : []),
    ...(kept.includes('uploads') ? ['  Open /uploads to test file progress.'] : []),
    ...(kept.includes('queue') ? ['  Try POST /v1/note-reports in Swagger.'] : []),
    ...(kept.includes('telemetry')
      ? ['  Trace export requires an OpenTelemetry collector and starts disabled.']
      : []),
    '  npm run ios        # second terminal: the iOS simulator (macOS, Xcode and CocoaPods 1.16+)',
    '  npm run android    # or the Android emulator (JDK 17 and Android SDK 37)',
    '  Use npm run services:stop after stopping the apps.',
    '',
  ].join('\n');
}

// --- Main ---------------------------------------------------------------------------------------

export async function main(argv = process.argv.slice(2), { cwd = process.cwd() } = {}) {
  const args = parseArgs(argv.filter((arg) => arg !== '--verbose' && arg !== '--plain'));
  if (argv.includes('--plain')) process.env.TAMSON_PLAIN = '1';
  if (argv.includes('--verbose')) process.env.TAMSON_VERBOSE = '1';
  if (args.help) {
    console.log(
      'Usage: npm run init [-- --config <file>] [--yes] [--dry-run] [--verbose] [--plain]',
    );
    return 0;
  }
  welcome();
  const root = run('git', ['rev-parse', '--show-toplevel'], { cwd }).trim();
  let staging;
  let scratch;
  let prompter;
  const cancellation = new AbortController();
  const { signal } = cancellation;
  const onSignal = () => cancellation.abort();
  const ask = async (prompt) => {
    signal.throwIfAborted();
    let abort;
    const interrupted = new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
    });
    try {
      return await Promise.race([prompt(), interrupted]);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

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
    staging = mkdtempSync(path.join(root, '.fullstack-init-'));
    scratch = mkdtempSync(path.join(tmpdir(), 'tamson-stack-'));
    const commandOptions = { signal, scratch };
    const project = path.join(staging, 'project');
    fetchStarter({ kind: 'local', location: root }, head, project);
    const manifest = readJson(path.join(project, 'starter.modules.json'));
    const stack = readStack(project);

    step(2, 'Fetch the pinned starters and check the inputs');
    for (const app of APPS) {
      await setImmediate();
      signal.throwIfAborted();
      const entry = stack.apps[app];
      const source = starterSource(entry);
      try {
        fetchStarter(source, entry.commit, path.join(project, 'apps', app));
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
    const libs = await loadLibraries(project);

    let inputs;
    if (args.config) {
      inputs = readJson(path.resolve(cwd, args.config));
    } else {
      prompter = libs.prompt.createPrompter();
      try {
        inputs = await ask(() => promptInputs(prompter, manifest, libs));
      } catch (error) {
        if (error instanceof libs.prompt.PromptCancelled) {
          log('Cancelled; nothing was changed.');
          return 1;
        }
        throw error;
      }
    }
    const kept = Array.isArray(inputs.modules) ? inputs.modules : [];
    const selection = appModules(manifest, kept, libs.manifests);
    const predictedPort = await libs.apiSetup.freePort(libs.apiSetup.LOCAL_API_PORT);
    signal.throwIfAborted();
    let configs = appConfigs(inputs, selection, libs, { apiPort: predictedPort });
    const checked = stackProblems(inputs, configs, manifest, libs);
    if (checked.problems.length > 0) {
      throw new StepError(2, `Invalid input:\n  - ${checked.problems.join('\n  - ')}`);
    }
    for (const warning of checked.warnings) log(`Warning: ${warning}`);
    const profile = deriveProfile(manifest, kept);
    console.log(
      projectSummary({
        ...inputs,
        profile,
        features: kept.map((name) => manifest.modules[name].title),
        extras: [
          'Apps: API, web, and mobile',
          'Web languages: ' + configs.web.locales.map(languageName).join(', '),
          'Services: PostgreSQL' + (kept.includes('redis') ? ' and Redis' : ''),
        ],
      }),
    );

    if (args.dryRun) {
      step(3, "Check each app's inputs with its own initializer (dry run)");
      for (const app of APPS) {
        await runAppInit(
          app,
          path.join(project, 'apps', app),
          ['--config', writeConfig(scratch, app, configs[app]), '--yes', '--dry-run'],
          commandOptions,
        );
      }
      log('Dry run passed; nothing was written.');
      return 0;
    }
    if (prompter && !args.yes) {
      const proceed = await ask(() => prompter.confirm('Create the project with this plan?')).catch(
        (error) => {
          if (error instanceof libs.prompt.PromptCancelled) return false;
          throw error;
        },
      );
      if (!proceed) {
        log('Cancelled; nothing was changed.');
        return 1;
      }
    }
    prompter?.close();

    let apiPort = predictedPort;
    const titlesByApp = { api: 'the API', web: 'the web app', mobile: 'the mobile app' };
    for (const [index, app] of APPS.entries()) {
      step(3 + index, `Set up ${titlesByApp[app]}`);
      await runAppInit(
        app,
        path.join(project, 'apps', app),
        ['--config', writeConfig(scratch, app, configs[app]), '--yes'],
        commandOptions,
      ).catch((error) => {
        throw new StepError(3 + index, error.message, error.output);
      });
      if (app === 'api') {
        const envFile = path.join(project, 'apps/api/.env');
        const port = existsSync(envFile)
          ? Number(readEnvValue(readFileSync(envFile, 'utf8'), 'PORT'))
          : NaN;
        if (Number.isInteger(port) && port > 0) apiPort = port;
        configs = appConfigs(inputs, selection, libs, { apiPort });
      } else if (configs[app].localApiUrl) {
        const client = CLIENTS[app];
        trackClient(
          path.join(project, 'apps', app, client.file),
          client.key,
          configs[app].localApiUrl,
        );
      }
    }

    step(6, 'Compose the stack and check the root');
    const record = {
      starter: manifest.starter,
      starterVersion: `${readJson(path.join(project, 'package.json')).version}+${head.slice(0, 12)}`,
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
    await composeRoot(project, { inputs, configs, kept, manifest, record }, commandOptions);
    await setImmediate();
    signal.throwIfAborted();
    applyProject(root, project, head, staging);
    log(`Root checks passed; the API listens on port ${apiPort} locally.`);
    finishSetup(inputs.displayName, profile, nextSteps(kept));
    return 0;
  } catch (error) {
    if (signal.aborted) {
      if (process.stdin.isRaw) {
        process.stdin.setRawMode(false);
        process.stdout.write('\u001b[?25h');
      }
      process.stdin.pause();
      console.error('\n[init] Cancelled; the staged project was discarded.');
      return 130;
    }
    const where = error instanceof StepError ? `Step ${error.step}/${TOTAL} failed` : 'Failed';
    console.error(`\n[init] ${where}: ${error.message}`);
    if (error.output) console.error(error.output);
    console.error(
      '[init] Fix the cause and run init again. Staging files from this run were discarded.',
    );
    return 1;
  } finally {
    prompter?.close();
    if (staging) rmSync(staging, { recursive: true, force: true });
    if (scratch) rmSync(scratch, { recursive: true, force: true });
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main();
