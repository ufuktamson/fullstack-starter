// End-to-end tests of the full-stack initializer with fixture starters. Each fixture starter has
// the files the initializer reads (manifest, input rules, prompt helper, API setup) and an
// `npm run init` that records the config it receives. The real starters are exercised by the
// generations recorded in docs/verification.md.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { nextSteps, parseArgs, promptInputs } from './init-project.mjs';

const template = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (cwd, ...args) => {
  const result = spawnSync(
    'git',
    [
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};

const LIB = {
  api: `
export const toPackageName = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-');
export const toDatabaseName = (n) => n.replaceAll('-', '_');
export const validateDisplayName = (v) => (v ? [] : ['displayName is required']);
export const validatePackageName = () => [];
export const validateDatabaseName = () => [];
export const deriveInputs = (i) => ({ ...i });
export const validateInputs = (i) => ({ problems: i.copyrightHolder ? [] : ['copyrightHolder is required'], warnings: [] });
`,
  web: `
export const toCookiePrefix = (n) => n;
export const validateDisplayName = () => [];
export const validateSiteUrl = () => [];
export const validateCookiePrefix = () => [];
export const deriveInputs = (i) => ({ ...i, locales: i.locales ?? ['en', 'tr'] });
export const validateInputs = (i) => ({ problems: i.copyrightHolder ? [] : ['copyrightHolder is required'], warnings: [] });
`,
  mobile: `
export const toSlug = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-');
export const toAppId = (d, s) => d.split('.').reverse().join('.') + '.' + s.replaceAll('-', '');
export const validateAppId = () => [];
export const validateDisplayName = () => [];
export const deriveInputs = (i) => ({ ...i, scheme: 'acmefield' });
export const validateInputs = (i) => ({ problems: i.copyrightHolder ? [] : ['copyrightHolder is required'], warnings: [] });
`,
};

// Records the config, fails on request, and writes what a real initializer leaves behind.
const INIT = `
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
const app = process.env.FIXTURE_APP_NAME ?? JSON.parse(readFileSync('package.json', 'utf8')).name;
const args = process.argv.slice(2);
const configFile = args[args.indexOf('--config') + 1];
const config = JSON.parse(readFileSync(configFile, 'utf8'));
console.log('[init] Step 1/8: Validate inputs and prerequisites');
if (execFileSync('git', ['status', '--porcelain']).toString() !== '') process.exit(3);
if (app === 'api' && process.env.FIXTURE_BARRIER) {
  const barrier = process.env.FIXTURE_BARRIER;
  process.on('SIGTERM', async () => {
    await setTimeout(100);
    writeFileSync(barrier + '.stopped', String(existsSync(configFile) && existsSync('package.json')));
    process.exit(0);
  });
  writeFileSync(barrier + '.ready', process.cwd());
  while (!existsSync(barrier + '.resume')) await setTimeout(10);
}
if (process.env.FIXTURE_FAIL === app) { console.error('fixture failure in ' + app); process.exit(1); }
if (args.includes('--dry-run')) process.exit(0);
writeFileSync('received.json', JSON.stringify(config));
if (app === 'api') writeFileSync('.env', 'PORT=4005   # the API port\\n');
writeFileSync('.starter-kit.json', '{}');
`;

function fixtureStarter(directory, app, modules) {
  mkdirSync(path.join(directory, 'scripts/lib'), { recursive: true });
  mkdirSync(path.join(directory, '.github/workflows'), { recursive: true });
  const files = {
    'package.json': JSON.stringify({
      name: app,
      type: 'module',
      scripts: { init: 'node init.mjs' },
    }),
    'init.mjs': INIT,
    '.gitignore': '.env\nreceived.json\n',
    'starter.modules.json': JSON.stringify({ starter: `${app}-starter`, modules }),
    'renovate.json': JSON.stringify({ packageRules: [{ groupName: app }] }),
    '.github/workflows/ci.yml':
      'name: ci\non:\n  pull_request:\nconcurrency:\n  group: ci-x\njobs:\n  checks:\n    runs-on: ubuntu-24.04\n',
    [`scripts/lib/${app === 'mobile' ? 'identity' : 'inputs'}.mjs`]: LIB[app],
  };
  if (app === 'web') {
    files['site.identity.json'] = JSON.stringify({ siteUrl: 'https://example.com' });
    files['scripts/lib/prompt.mjs'] =
      'export class PromptCancelled extends Error {}\nexport function createPrompter() { throw new Error("no prompts in tests"); }\n';
  }
  if (app === 'api') {
    files['scripts/setup-env.mjs'] =
      'export const LOCAL_API_PORT = 4000;\nexport async function freePort(p) { return p; }\n';
  }
  for (const [file, content] of Object.entries(files)) {
    writeFileSync(path.join(directory, file), content);
  }
  git(directory, 'init', '-q', '-b', 'main');
  git(directory, 'add', '-A');
  git(directory, 'commit', '-q', '-m', 'fixture');
  return git(directory, 'rev-parse', 'HEAD');
}

let scratch;
let starters;
let commits;

function freshTemplate() {
  const directory = mkdtempSync(path.join(scratch, 'stack-'));
  cpSync(template, directory, {
    recursive: true,
    filter: (source) => path.basename(source) !== '.git' && !source.endsWith(`${path.sep}apps`),
  });
  const stack = JSON.parse(readFileSync(path.join(directory, 'stack.json'), 'utf8'));
  for (const app of ['api', 'web', 'mobile']) {
    stack.apps[app].starter = `${app}-fixture`;
    stack.apps[app].commit = commits[app];
  }
  writeFileSync(path.join(directory, 'stack.json'), `${JSON.stringify(stack, null, 2)}\n`);
  git(directory, 'init', '-q', '-b', 'main');
  git(directory, 'add', '-A');
  git(directory, 'commit', '-q', '-m', 'template');
  return directory;
}

function init(directory, config, args = ['--yes'], env = {}) {
  const file = path.join(scratch, `config-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(config));
  return spawnSync(process.execPath, ['scripts/init-project.mjs', '--config', file, ...args], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, TAMSON_STARTERS_SOURCE: starters, ...env },
  });
}

async function pauseDuringInit(directory, action) {
  const barrier = path.join(mkdtempSync(path.join(scratch, 'barrier-')), 'api');
  const file = path.join(path.dirname(barrier), 'config.json');
  writeFileSync(file, JSON.stringify(config));
  const child = spawn(process.execPath, ['scripts/init-project.mjs', '--config', file, '--yes'], {
    cwd: directory,
    env: { ...process.env, TAMSON_STARTERS_SOURCE: starters, FIXTURE_BARRIER: barrier },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (chunk) => (output += chunk));
  }
  const closed = new Promise((resolve) => child.once('close', resolve));
  const timeout = AbortSignal.timeout(10_000);
  try {
    while (!existsSync(barrier + '.ready')) {
      assert.equal(child.exitCode, null, output);
      await setTimeout(10, undefined, { signal: timeout });
    }
    const stagedApp = readFileSync(barrier + '.ready', 'utf8');
    assert.notEqual(stagedApp, path.join(directory, 'apps', 'api'));
    assert.equal(existsSync(path.join(directory, 'apps')), false);
    await action(child, barrier);
    const status = await closed;
    assert.equal(existsSync(stagedApp), false, 'the staged app is removed on exit');
    assert.ok(!readdirSync(directory).some((name) => name.startsWith('.fullstack-init-')));
    return { status, output };
  } finally {
    writeFileSync(barrier + '.resume', '');
    if (child.exitCode === null) child.kill('SIGTERM');
    await closed;
  }
}

const config = {
  displayName: 'Acme Field',
  description: 'Field work for Acme.',
  copyrightHolder: 'Acme $& Partners',
  domain: 'acme.com',
  modules: ['auth', 'redis'],
};

before(() => {
  scratch = mkdtempSync(path.join(tmpdir(), 'fullstack-init-test-'));
  starters = path.join(scratch, 'starters');
  commits = {
    api: fixtureStarter(path.join(starters, 'api-fixture'), 'api', {
      users: {},
      auth: { dependsOn: ['users'] },
      rbac: { dependsOn: ['auth'] },
      redis: {},
      queue: { dependsOn: ['redis'] },
      telemetry: {},
    }),
    web: fixtureStarter(path.join(starters, 'web-fixture'), 'web', {
      auth: {},
      query: {},
      state: {},
      uploads: {},
      telemetry: {},
    }),
    mobile: fixtureStarter(path.join(starters, 'mobile-fixture'), 'mobile', { auth: {} }),
  };
});

after(() => rmSync(scratch, { recursive: true, force: true }));

describe('init', () => {
  it('initializes every app with its share of the inputs and composes the root', () => {
    const directory = freshTemplate();
    const result = init(directory, config);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const received = (app) =>
      JSON.parse(readFileSync(path.join(directory, 'apps', app, 'received.json'), 'utf8'));
    assert.deepEqual(received('api').modules, ['users', 'auth', 'redis']);
    assert.equal(received('api').packageName, 'acme-field-api');
    assert.deepEqual(received('web').modules, ['auth']);
    // The API chose port 4005, so both clients sign in there.
    assert.equal(received('web').localApiUrl, 'http://127.0.0.1:4005');
    assert.equal(received('mobile').localApiUrl, 'http://localhost:4005');
    assert.equal(received('mobile').iosBundleIdentifier, 'com.acme.acmefield');

    for (const app of ['api', 'web', 'mobile']) {
      for (const gone of ['.git', '.github', 'renovate.json']) {
        assert.equal(existsSync(path.join(directory, 'apps', app, gone)), false, `${app}/${gone}`);
      }
    }
    const workflow = readFileSync(path.join(directory, '.github/workflows/api-ci.yml'), 'utf8');
    assert.match(workflow, /working-directory: apps\/api/);
    const renovate = JSON.parse(readFileSync(path.join(directory, 'renovate.json'), 'utf8'));
    assert.ok(renovate.packageRules.some((rule) => rule.matchFileNames?.[0] === 'apps/web/**'));

    const pkg = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'));
    assert.equal(pkg.name, 'acme-field');
    assert.equal(pkg.scripts.init, undefined);
    assert.ok(pkg.scripts['test:integration']);
    assert.match(
      readFileSync(path.join(directory, 'README.md'), 'utf8'),
      /^# Acme Field\n\nField work/,
    );
    assert.match(
      readFileSync(path.join(directory, 'LICENSE'), 'utf8'),
      /Copyright \(c\) \d{4} Acme \$& Partners/,
    );
    for (const removed of [
      'scripts/init-project.mjs',
      'scripts/lib',
      'stack.json',
      'starter.modules.json',
    ]) {
      assert.equal(existsSync(path.join(directory, removed)), false, removed);
    }
    const marker = JSON.parse(readFileSync(path.join(directory, '.starter-kit.json'), 'utf8'));
    assert.equal(marker.profile, 'custom');
    assert.equal(marker.apps.web.commit, commits.web);
    assert.match(result.stdout, /Review your project/);
    assert.doesNotMatch(result.stdout, /Step 1/);
    assert.match(result.stdout, /Acme Field is ready/);
    // The finished project passes its own root format check, completion marker included.
    const format = spawnSync(
      process.execPath,
      ['node_modules/prettier/bin/prettier.cjs', '--check', '.'],
      {
        cwd: directory,
        encoding: 'utf8',
      },
    );
    assert.equal(format.status, 0, format.stdout + format.stderr);
  });

  it('removes apps/ and leaves the root unchanged when an app fails', () => {
    const directory = freshTemplate();
    const result = init(directory, config, ['--yes'], { FIXTURE_FAIL: 'web' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Step 4\/6 failed: web: its initializer failed/);
    assert.match(result.stderr, /fixture failure in web/);
    assert.equal(existsSync(path.join(directory, 'apps')), false);
    assert.equal(git(directory, 'status', '--porcelain'), '');
  });

  it('validates without changing anything in a dry run, and rejects invalid inputs first', () => {
    const directory = freshTemplate();
    const dry = init(directory, config, ['--dry-run']);
    assert.equal(dry.status, 0, dry.stdout + dry.stderr);
    assert.match(dry.stdout, /Dry run passed/);
    assert.equal(git(directory, 'status', '--porcelain'), '');

    const invalid = init(directory, { ...config, copyrightHolder: '', modules: ['queue'] });
    assert.equal(invalid.status, 1);
    assert.match(
      invalid.stderr,
      /Background jobs \(BullMQ\) needs Shared cache and rate limits \(Redis\)/,
    );
    assert.match(invalid.stderr, /copyrightHolder is required \(api, web, mobile\)/);
    assert.equal(git(directory, 'status', '--porcelain'), '');
  });

  it('refuses a dirty working tree before fetching anything', () => {
    const directory = freshTemplate();
    writeFileSync(path.join(directory, 'notes.txt'), 'mine');
    const result = init(directory, config);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /working tree must be clean[\s\S]*notes\.txt/);
    assert.equal(existsSync(path.join(directory, 'apps')), false);
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    it(`waits for an active initializer before cleaning up on ${signal}`, async () => {
      const directory = freshTemplate();
      let marker;
      const result = await pauseDuringInit(directory, (child, barrier) => {
        marker = barrier + '.stopped';
        assert.equal(child.kill(signal), true);
      });
      assert.equal(result.status, 130, result.output);
      assert.equal(readFileSync(marker, 'utf8'), 'true', 'the child exited while staging existed');
      assert.equal(git(directory, 'status', '--porcelain'), '');
    });
  }

  it('preserves intervening tracked edits and refuses to apply the staged project', async () => {
    const directory = freshTemplate();
    const readme = path.join(directory, 'README.md');
    const edit = readFileSync(readme, 'utf8') + '\nMy notes.\n';
    const result = await pauseDuringInit(directory, (_child, barrier) => {
      writeFileSync(readme, edit);
      writeFileSync(barrier + '.resume', '');
    });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Step 6\/6 failed: The working tree must be clean/);
    assert.equal(readFileSync(readme, 'utf8'), edit);
    assert.equal(git(directory, 'status', '--porcelain'), 'M README.md');
  });

  it('refuses a destination apps directory created during staging and preserves its contents', async () => {
    const directory = freshTemplate();
    const apps = path.join(directory, 'apps');
    const userFile = path.join(apps, 'mine.txt');
    const result = await pauseDuringInit(directory, (_child, barrier) => {
      mkdirSync(apps);
      writeFileSync(userFile, 'my intervening file');
      writeFileSync(barrier + '.resume', '');
    });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Step 6\/6 failed: apps\/ already exists/);
    assert.equal(readFileSync(userFile, 'utf8'), 'my intervening file');
    assert.equal(git(directory, 'status', '--porcelain'), '?? apps/');
  });
});

describe('helpers', () => {
  it('lets dev report the selected web port', () => {
    assert.doesNotMatch(nextSteps([]), /Register|uploads|note-reports|tips|Tracing/);
    assert.match(
      nextSteps(['auth', 'uploads', 'queue']),
      /Register[\s\S]*uploads[\s\S]*note-reports/,
    );
    assert.match(nextSteps([]), /prints the selected web and API URLs/);
    assert.doesNotMatch(nextSteps([]), /localhost:3000/);
  });
  it('leaves production addresses and mobile identifiers out of the default questions', async () => {
    const manifest = JSON.parse(readFileSync(path.join(template, 'starter.modules.json'), 'utf8'));
    const inputs = await promptInputs(
      {
        heading() {},
        note() {},
        text(question, { initial }) {
          if (question === 'Project name') return 'Acme Demo';
          if (question === 'Who owns this code?') return 'Maya Chen';
          if (question === 'One-sentence description') return initial;
          assert.fail('Unexpected default question: ' + question);
        },
        select(_question, choices) {
          return choices[0].value;
        },
      },
      manifest,
      {
        api: {
          deriveInputs: (value) => value,
          toPackageName: () => 'acme-demo',
          toDatabaseName: () => 'acme_demo',
          validateInputs: () => ({ problems: [], warnings: [] }),
        },
        web: {
          deriveInputs: (value) => value,
          toCookiePrefix: () => 'acme-demo',
          validateInputs: () => ({ problems: [], warnings: [] }),
        },
        mobile: {
          deriveInputs: (value) => value,
          toSlug: () => 'acme-demo',
          toAppId: () => 'test.example.acmedemo',
          validateInputs: () => ({ problems: [], warnings: [] }),
        },
        manifests: {
          api: { modules: { users: {}, auth: {}, rbac: {}, telemetry: {} } },
          web: { modules: { auth: {}, telemetry: {}, query: {}, state: {} } },
          mobile: { modules: { auth: {} } },
        },
        webSiteUrl: 'https://example.com',
      },
    );
    assert.equal(inputs.copyrightHolder, 'Maya Chen');
    assert.equal(inputs.domain, 'example.test');
    assert.equal(inputs.siteUrl, undefined);
    assert.deepEqual(inputs.locales, ['en', 'tr']);
  });

  it('parses arguments', () => {
    assert.deepEqual(parseArgs(['--config', 'x.json', '--yes', '--dry-run']), {
      config: 'x.json',
      yes: true,
      dryRun: true,
      help: false,
    });
    assert.throws(() => parseArgs(['--force']), /Unknown argument/);
  });
});
