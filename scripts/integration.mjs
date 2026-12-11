#!/usr/bin/env node
// @module auth
// Sign-in across the stack: starts this project's API with Docker Compose under its own project
// name and throwaway secrets, then runs the web app's live journeys and the mobile app's live
// auth client against it, sharing accounts in both directions. Your development database and
// .env files are not used. Requires Docker and installed app dependencies (npm run setup).
// Belongs to the optional auth module and is removed with it.
//
//   npm run test:integration             (PLAYWRIGHT_CHANNEL=chrome uses your installed Chrome)
//   npm run test:integration -- --keep   leaves the containers running for inspection
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = (name) => path.join(root, 'apps', name);
const keep = process.argv.includes('--keep');
const { freePort } = await import(
  pathToFileURL(path.join(app('api'), 'scripts/setup-env.mjs')).href
);
const project = `${JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).name}-integration`;
const apiPort = await freePort(3300);
const ttlSeconds = '60';
const apiUrl = `http://127.0.0.1:${apiPort}`;
const usesRedis = /^ {2}redis:$/m.test(readFileSync(path.join(app('api'), 'compose.yaml'), 'utf8'));

const scratch = mkdtempSync(path.join(tmpdir(), 'stack-integration-'));
const envFile = path.join(scratch, 'compose.env');
const overrideFile = path.join(scratch, 'compose.override.yaml');
// Generated for this run only and deleted afterwards; never printed.
writeFileSync(
  envFile,
  [
    `POSTGRES_PASSWORD=${randomBytes(24).toString('hex')}`,
    `JWT_ACCESS_SECRET=${randomBytes(32).toString('base64url')}`,
    ...(usesRedis ? ['COMPOSE_PROFILES=redis', `REDIS_PORT=${await freePort(56390)}`] : []),
    `API_PORT=${apiPort}`,
    `POSTGRES_PORT=${await freePort(55440)}`,
    '',
  ].join('\n'),
  { mode: 0o600 },
);
// The tests act as a trusted proxy for each simulated visitor, and one journey waits for an
// access token to expire.
writeFileSync(
  overrideFile,
  `services:\n  api:\n    environment:\n      ACCESS_TOKEN_TTL_SECONDS: '${ttlSeconds}'\n      TRUST_PROXY: 'uniquelocal'\n`,
);

const compose = [
  'compose',
  '--project-name',
  project,
  '--env-file',
  envFile,
  '-f',
  path.join(app('api'), 'compose.yaml'),
  '-f',
  overrideFile,
];
const composeCommand = (...rest) => ['docker', ...compose, ...rest];
const step = (title) => console.log(`\n[integration] ${title}`);
const run = (command, args, options = {}) =>
  spawnSync(command, args, { stdio: 'inherit', ...options }).status === 0;

const suffix = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
const liveEnv = {
  ...process.env,
  LIVE_SHARED_EMAIL: `web-${suffix}@example.com`,
  LIVE_SHARED_PASSWORD: `web shared ${randomBytes(6).toString('hex')}`,
  LIVE_SHARED_DISPLAY_NAME: 'Web Registered',
  LIVE_MOBILE_EMAIL: `mobile-${suffix}@example.com`,
  LIVE_MOBILE_PASSWORD: `mobile shared ${randomBytes(6).toString('hex')}`,
  LIVE_API_URL: apiUrl,
  AUTH_LIVE_API_URL: apiUrl,
  LIVE_ACCESS_TOKEN_TTL_SECONDS: ttlSeconds,
  LIVE_API_STOP_COMMAND: JSON.stringify(composeCommand('stop', 'api')),
  LIVE_API_START_COMMAND: JSON.stringify(composeCommand('up', '--detach', '--wait', 'api')),
};

const results = [];
try {
  step(`API: docker compose up (${project}, ${apiUrl}, access tokens ${ttlSeconds} s)`);
  execFileSync('docker', [...compose, 'up', '--detach', '--build', '--wait'], { stdio: 'inherit' });

  step('Web: build');
  if (!run('npm', ['run', 'build'], { cwd: app('web') })) throw new Error('The web build failed');

  step('Web: live journeys (registers the shared account)');
  results.push([
    'Web live journeys',
    run('npm', ['run', 'test:e2e:live', '--', '--grep-invert', '@after-mobile'], {
      cwd: app('web'),
      env: liveEnv,
    }),
  ]);

  step('Mobile: live auth client (signs in with the web account, registers its own)');
  results.push([
    'Mobile live auth client',
    run('npm', ['run', 'test:live'], { cwd: app('mobile'), env: liveEnv }),
  ]);

  step('Web: sign in with the account registered on mobile');
  results.push([
    'Web with the mobile account',
    run(
      'npm',
      [
        'run',
        'test:e2e:live',
        '--',
        '--grep',
        '@after-mobile',
        '--output',
        'test-results/live-after-mobile',
      ],
      { cwd: app('web'), env: liveEnv },
    ),
  ]);
} catch (error) {
  results.push(['setup', false]);
  console.error(error instanceof Error ? error.message : error);
} finally {
  if (keep) {
    console.log(
      `\n[integration] Kept. Remove with: ${composeCommand('down', '--volumes').join(' ')}`,
    );
  } else {
    spawnSync('docker', [...compose, 'down', '--volumes'], { stdio: 'ignore' });
    rmSync(scratch, { recursive: true, force: true });
  }
}

console.log('\n[integration] Results');
for (const [name, passed] of results) console.log(`  ${passed ? 'PASS' : 'FAIL'}  ${name}`);
process.exitCode = results.every(([, passed]) => passed) ? 0 : 1;
