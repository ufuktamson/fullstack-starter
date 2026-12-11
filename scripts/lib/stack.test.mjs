import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import {
  appConfigs,
  appModules,
  applyMarkers,
  deriveProfile,
  mappingProblems,
  mergeRenovate,
  moduleSelectionProblems,
  profileModules,
  relocateWorkflow,
  stackProblems,
  toggleModule,
  validSelections,
  workflowFileName,
} from './stack.mjs';

const manifest = JSON.parse(readFileSync(new URL('../../starter.modules.json', import.meta.url)));

// The module graphs of the pinned starters (their starter.modules.json, modules only).
const appManifests = {
  api: {
    starter: 'nestjs-starter',
    modules: {
      users: {},
      auth: { dependsOn: ['users'] },
      rbac: { dependsOn: ['auth'] },
      redis: {},
      queue: { dependsOn: ['redis'] },
      telemetry: {},
    },
  },
  web: {
    starter: 'nextjs-starter',
    modules: { auth: {}, query: {}, state: {}, uploads: {}, telemetry: {} },
  },
  mobile: { starter: 'react-native-starter', modules: { auth: {} } },
};

describe('stack modules', () => {
  it('maps every valid stack selection to selections the starters accept', () => {
    assert.deepEqual(mappingProblems(manifest, appManifests), []);
    assert.equal(validSelections(manifest).length, 3 * 3 * 2 ** 4);
  });

  it('reports a starter module no stack module keeps, and a module a starter lacks', () => {
    const extra = structuredClone(appManifests);
    extra.web.modules.payments = {};
    assert.deepEqual(mappingProblems(manifest, extra), ['web: no stack module keeps "payments"']);
    const missing = structuredClone(appManifests);
    delete missing.mobile.modules.auth;
    assert.deepEqual(mappingProblems(manifest, missing), [
      'mobile: "auth" is not a module of react-native-starter',
    ]);
  });

  it('keeps sign-in consistent across the three apps', () => {
    assert.deepEqual(appModules(manifest, ['auth', 'rbac'], appManifests), {
      api: ['users', 'auth', 'rbac'],
      web: ['auth'],
      mobile: ['auth'],
    });
    assert.deepEqual(appModules(manifest, [], appManifests), { api: [], web: [], mobile: [] });
  });

  it('derives profiles and explains missing dependencies', () => {
    assert.deepEqual(profileModules(manifest, 'recommended'), [
      'auth',
      'rbac',
      'telemetry',
      'query',
      'state',
    ]);
    assert.equal(deriveProfile(manifest, profileModules(manifest, 'full')), 'full');
    assert.equal(deriveProfile(manifest, []), 'minimal');
    assert.equal(deriveProfile(manifest, ['auth']), 'custom');
    assert.deepEqual(moduleSelectionProblems(manifest, ['queue', 'nope']), [
      'Background jobs (BullMQ) needs Shared cache and rate limits (Redis): add "redis" or remove "queue"',
      'Unknown module "nope"; available: auth, rbac, redis, queue, telemetry, query, state, uploads',
    ]);
  });

  it('adds what a module needs and removes what needs it', () => {
    assert.deepEqual(toggleModule(manifest, [], 'rbac', true), ['auth', 'rbac']);
    assert.deepEqual(toggleModule(manifest, ['auth', 'rbac', 'query'], 'auth', false), ['query']);
  });
});

// Simple stand-ins for the starters' derivation and validation functions.
const libs = {
  api: {
    toPackageName: (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    toDatabaseName: (name) => name.replaceAll('-', '_'),
    deriveInputs: (inputs) => ({ ...inputs }),
    validateInputs: (inputs) => ({
      problems: inputs.copyrightHolder ? [] : ['copyrightHolder is required'],
      warnings: [],
    }),
  },
  web: {
    toCookiePrefix: (name) => name,
    deriveInputs: (inputs) => ({ ...inputs, locales: inputs.locales ?? ['en', 'tr'] }),
    validateInputs: (inputs) => ({
      problems: inputs.copyrightHolder ? [] : ['copyrightHolder is required'],
      warnings: inputs.siteUrl.startsWith('http:') ? ['siteUrl uses http'] : [],
    }),
  },
  mobile: {
    toSlug: (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    toAppId: (domain, slug) =>
      /^[a-z]+\.[a-z]+$/.test(domain)
        ? `${domain.split('.').reverse().join('.')}.${slug.replaceAll('-', '')}`
        : undefined,
    deriveInputs: (inputs) => ({ ...inputs }),
    validateInputs: (inputs) => ({
      problems: [
        ...(inputs.copyrightHolder ? [] : ['copyrightHolder is required']),
        ...(inputs.iosBundleIdentifier ? [] : ['iosBundleIdentifier is required']),
      ],
      warnings: [],
    }),
  },
  webSiteUrl: 'https://example.com',
};

describe('app configs', () => {
  const inputs = {
    displayName: 'Acme Field',
    description: 'Field work.',
    copyrightHolder: 'Acme Ltd',
    domain: 'acme.com',
    modules: ['auth'],
  };
  const selection = appModules(manifest, inputs.modules, appManifests);

  it('gives each app derived names, shared answers and the coordinated API address', () => {
    const configs = appConfigs(inputs, selection, libs, { apiPort: 4001 });
    assert.equal(configs.api.displayName, 'Acme Field API');
    assert.equal(configs.api.packageName, 'acme-field-api');
    assert.equal(configs.api.databaseName, 'acme_field');
    assert.equal(configs.api.problemTypeBaseUrl, null);
    assert.equal(configs.web.packageName, 'acme-field-web');
    assert.equal(configs.web.cookiePrefix, 'acme-field');
    assert.equal(configs.web.siteUrl, 'https://example.com');
    assert.equal(configs.web.localApiUrl, 'http://127.0.0.1:4001');
    assert.equal(configs.mobile.localApiUrl, 'http://localhost:4001');
    assert.equal(configs.mobile.iosBundleIdentifier, 'com.acme.acmefield');
    assert.equal(configs.mobile.androidApplicationId, 'com.acme.acmefield');
    for (const app of ['api', 'web', 'mobile']) {
      assert.equal(configs[app].copyrightHolder, 'Acme Ltd');
      assert.deepEqual(configs[app].modules, selection[app]);
    }
  });

  it('leaves API addresses out without sign-in, and lets advanced settings win', () => {
    const configs = appConfigs(
      { ...inputs, modules: [], packageName: 'field', api: { databaseName: 'ops' } },
      appModules(manifest, [], appManifests),
      libs,
    );
    assert.equal(configs.web.localApiUrl, undefined);
    assert.equal(configs.mobile.localApiUrl, undefined);
    assert.equal(configs.api.packageName, 'field-api');
    assert.equal(configs.api.databaseName, 'ops');
  });

  it('keeps names that would be too long for the API title', () => {
    const name = 'A Thirty Character Long Name X';
    const configs = appConfigs({ ...inputs, displayName: name }, selection, libs);
    assert.equal(configs.api.displayName, name);
  });

  it('reports shared problems once and asks for the domain in plain words', () => {
    const bad = { ...inputs, copyrightHolder: '', domain: undefined, api: { modules: [] } };
    const { problems } = stackProblems(bad, appConfigs(bad, selection, libs), manifest, libs);
    assert.deepEqual(problems, [
      'api.modules is set by the stack; choose stack modules with "modules"',
      "domain is required: your organization's domain, e.g. acme.com; the mobile app ID is derived from it",
      'copyrightHolder is required (api, web, mobile)',
    ]);
    const http = { ...inputs, siteUrl: 'http://acme.test' };
    const result = stackProblems(http, appConfigs(http, selection, libs), manifest, libs);
    assert.deepEqual(result, { problems: [], warnings: ['siteUrl uses http (web)'] });
  });
});

describe('root files', () => {
  it('applies module and setup markers', () => {
    const text = [
      '# Title',
      '<!-- @setup:start -->',
      'template only',
      '<!-- @setup:end -->',
      '<!-- @module auth:start -->',
      'sign-in docs',
      '<!-- @module auth:end -->',
      'npm run test:integration # @module auth',
      'end',
    ].join('\n');
    assert.equal(
      applyMarkers(text, ['auth']),
      ['# Title', 'sign-in docs', 'npm run test:integration', 'end'].join('\n'),
    );
    assert.equal(applyMarkers(text, []), ['# Title', 'end'].join('\n'));
  });

  it('moves an app workflow to the root, scoped to the app', () => {
    const workflow = [
      'name: ci',
      '',
      'on:',
      '  pull_request:',
      '  push:',
      '    branches: [main]',
      '',
      'concurrency:',
      '  group: ci-${{ github.ref }}',
      '',
      'jobs:',
      '  checks:',
      '    steps:',
      '      - uses: actions/setup-node@abc # v7',
      '        with:',
      '          node-version-file: .nvmrc',
      '          cache: npm',
      '      - name: Gradle',
      '        working-directory: android',
      '        run: ./gradlew assembleDebug',
      '      - uses: ReactiveCircus/android-emulator-runner@def # v2',
      '        with:',
      '          api-level: 36',
      '',
    ].join('\n');
    const moved = relocateWorkflow(workflow, 'mobile', 'ci.yml');
    assert.equal(workflowFileName('mobile', 'ci.yml'), 'mobile-ci.yml');
    assert.equal(workflowFileName('mobile', 'mobile.yml'), 'mobile.yml');
    assert.equal(
      moved,
      [
        'name: mobile ci',
        '',
        'on:',
        '  pull_request:',
        "    paths: ['apps/mobile/**', '.github/workflows/mobile-ci.yml']",
        '  push:',
        '    branches: [main]',
        "    paths: ['apps/mobile/**', '.github/workflows/mobile-ci.yml']",
        '',
        'concurrency:',
        '  group: mobile-ci-${{ github.ref }}',
        '',
        'defaults:',
        '  run:',
        '    working-directory: apps/mobile',
        '',
        'jobs:',
        '  checks:',
        '    steps:',
        '      - uses: actions/setup-node@abc # v7',
        '        with:',
        '          node-version-file: apps/mobile/.nvmrc',
        '          cache-dependency-path: apps/mobile/package-lock.json',
        '          cache: npm',
        '      - name: Gradle',
        '        working-directory: apps/mobile/android',
        '        run: ./gradlew assembleDebug',
        '      - uses: ReactiveCircus/android-emulator-runner@def # v2',
        '        with:',
        '          working-directory: apps/mobile',
        '          api-level: 36',
        '',
      ].join('\n'),
    );
  });

  it('merges Renovate rules, each limited to its app', () => {
    const merged = mergeRenovate(
      { extends: ['config:recommended'], packageRules: [{ groupName: 'root' }] },
      {
        api: { packageRules: [{ groupName: 'Prisma' }] },
        web: { packageRules: [{ groupName: 'x', matchFileNames: ['package.json'] }] },
      },
    );
    assert.deepEqual(merged, {
      extends: ['config:recommended'],
      packageRules: [
        { groupName: 'root' },
        { groupName: 'Prisma', matchFileNames: ['apps/api/**'] },
        { groupName: 'x', matchFileNames: ['apps/web/package.json'] },
      ],
    });
  });
});
