#!/usr/bin/env node
// Runs the stack from the repository root. Each app keeps its own scripts; this file only
// coordinates them: the API's port, the clients' API addresses, Docker services and processes.
//
//   npm run setup            install missing dependencies, create local env files, coordinate
//   npm run dev              PostgreSQL (and Redis) in Docker, migrations, API and web together
//   npm run services:stop    stop the Docker services
//   npm run check:contract   the clients vendor the API's auth contract unchanged
//   npm run validate         root checks, then every app's npm run validate
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv, stripVTControlCharacters, styleText } from 'node:util';

export const APPS = ['api', 'web', 'mobile'];
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const WEB_PORT = 3000;
/** Each client's local env file and the key that holds the API address it signs in with. */
export const CLIENTS = {
  web: { file: '.env.local', key: 'AUTH_API_URL', url: (port) => `http://127.0.0.1:${port}` },
  mobile: { file: '.env', key: 'EXPO_PUBLIC_API_URL', url: (port) => `http://localhost:${port}` },
};

export const CONTRACTS = {
  api: 'apps/api/contracts/reference-auth-api.json',
  web: 'apps/web/contracts/openapi.json',
  mobile: 'apps/mobile/contracts/openapi.json',
};

const ok = (text) => console.log(`${styleText('green', '✔', { stream: process.stdout })} ${text}`);
const fail = (text) =>
  console.error(`${styleText('red', '✖', { stream: process.stderr })} ${text}`);

/** A value from env file text: quotes removed, an unquoted value's inline comment ignored. */
export function readEnvValue(text, key) {
  const match = new RegExp(`^${key}=(.*)$`, 'm').exec(text);
  if (!match) return undefined;
  const raw = match[1].trim();
  const quoted = /^(['"])(.*?)\1(?:\s+#.*)?$/.exec(raw);
  return quoted ? quoted[2] : raw.replace(/\s+#.*$/, '');
}

export function setEnvValue(text, key, value) {
  return text.replace(new RegExp(`^${key}=.*$`, 'm'), () => `${key}=${value}`);
}

// Only track URLs at creation. Legacy files without a marker belong to the user.
const marker = 'TAMSON_GENERATED_API_URL';
export function trackClient(file, key, wanted) {
  const text = readText(file);
  if (text && readEnvValue(text, key) === wanted && !readEnvValue(text, marker)) {
    writeFileSync(file, text + '\n' + marker + '=' + wanted + '\n');
  }
}

export function alignClient(text, key, wanted) {
  const generated = readEnvValue(text, marker);
  if (
    !generated ||
    generated === wanted ||
    !text.split(/\r?\n/).includes(key + '=' + generated) ||
    parseEnv(text)[key] !== generated
  )
    return text;
  return setEnvValue(setEnvValue(text, key, wanted), marker, wanted);
}

/** The Docker services `npm run dev` starts: PostgreSQL, and Redis when the API uses it. */
export function composeServices(composeText, envText) {
  const services = ['postgres'];
  const redisEnabled = /^COMPOSE_PROFILES=.*\bredis\b/m.test(envText ?? '');
  if (/^ {2}redis:$/m.test(composeText) && redisEnabled) services.push('redis');
  return services;
}

/** Problems when the clients' copies of the auth contract differ from the API's. */
export function contractProblems(contents) {
  const present = Object.entries(contents).filter(([, text]) => text !== undefined);
  if (present.length === 0) return { problems: [], digest: undefined };
  if (present.length !== Object.keys(contents).length) {
    const missing = Object.keys(contents).filter((app) => contents[app] === undefined);
    return {
      problems: [
        `The auth contract is missing in ${missing.join(' and ')}; sign-in must be in every app`,
      ],
      digest: undefined,
    };
  }
  const digests = Object.fromEntries(
    present.map(([app, text]) => [app, createHash('sha256').update(text).digest('hex')]),
  );
  const problems = Object.entries(digests)
    .filter(([app, digest]) => app !== 'api' && digest !== digests.api)
    .map(
      ([app]) =>
        `${CONTRACTS[app]} differs from ${CONTRACTS.api}. The contract changes only together: ` +
        'update the API, copy its contract to both clients, adapt them, then run npm run validate',
    );
  return { problems, digest: digests.api };
}

// --- Commands ----------------------------------------------------------------------------------

function appDir(root, app) {
  return path.join(root, 'apps', app);
}

function requireApps(root) {
  const missing = APPS.filter((app) => !existsSync(path.join(appDir(root, app), 'package.json')));
  if (missing.length === 0) return true;
  fail(`apps/${missing.join(', apps/')} not found. In the template, run "npm run init" first.`);
  return false;
}

function runIn(cwd, command, args, options = {}) {
  return spawnSync(command, args, { cwd, stdio: 'inherit', ...options }).status ?? 1;
}

async function apiSetupModule(root) {
  return import(pathToFileURL(path.join(appDir(root, 'api'), 'scripts/setup-env.mjs')).href);
}

/** Resolve the web origin once so setup, predev and Next.js agree. */
export async function selectWebEnvironment({ isPortFree, freePort }, env = process.env) {
  const preferred = Number(env.PORT ?? WEB_PORT);
  if (!Number.isInteger(preferred) || preferred < 1 || preferred > 65535) {
    throw new Error('Set PORT to a number from 1 to 65535, or unset it to use port 3000.');
  }
  const port = (await isPortFree(preferred))
    ? preferred
    : await freePort(preferred + 1, { attempts: Math.min(50, 65535 - preferred) });
  let origin = env.SITE_URL ?? `http://localhost:${port}`;
  if (port !== preferred) {
    const configured = URL.parse(origin);
    if (
      configured &&
      ['localhost', '127.0.0.1', '[::1]'].includes(configured.hostname) &&
      Number(configured.port) === preferred
    ) {
      configured.port = String(port);
      origin = configured.origin;
    }
    console.log(`Port ${preferred} is in use: the web app uses ${port} for this run.`);
  }
  return { ...env, PORT: String(port), SITE_URL: origin };
}

function readText(file) {
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
}

/** `platformChecks: false` skips the mobile app's iOS and Android checks (npm run dev). */
export async function setup(root, { platformChecks = true, webEnv, startingDev = false } = {}) {
  if (!requireApps(root)) return 1;
  webEnv ??= await selectWebEnvironment(await apiSetupModule(root));
  for (const app of APPS) {
    if (existsSync(path.join(appDir(root, app), 'node_modules'))) continue;
    console.log(`\nInstalling apps/${app} dependencies (npm ci)…`);
    if (runIn(appDir(root, app), npm, ['ci', '--no-audit', '--no-fund']) !== 0) {
      fail(`npm ci failed in apps/${app}; its output above names the cause.`);
      return 1;
    }
  }
  if (!startingDev || verbose()) console.log('\nAPI (apps/api)');
  const setupApp = startingDev ? setupStep : runIn;
  const apiStatus = setupApp(appDir(root, 'api'), process.execPath, ['scripts/setup-env.mjs']);
  const apiEnv = readText(path.join(appDir(root, 'api'), '.env'));
  const apiPort = apiEnv === undefined ? undefined : readEnvValue(apiEnv, 'PORT');
  let status = apiStatus;
  for (const [app, client] of Object.entries(CLIENTS)) {
    if (!startingDev || verbose())
      console.log(`\n${app === 'web' ? 'Web app (apps/web)' : 'Mobile app (apps/mobile)'}`);
    const dir = appDir(root, app);
    const usesApi = readText(path.join(dir, '.env.example'))?.includes(`${client.key}=`) ?? false;
    const wanted = apiPort && usesApi ? client.url(apiPort) : undefined;
    const envFile = path.join(dir, client.file);
    const args = ['scripts/setup-env.mjs'];
    const creating = wanted && !existsSync(envFile);
    if (creating) args.push('--api-url', wanted);
    if (wanted && existsSync(envFile)) {
      const text = readFileSync(envFile, 'utf8');
      const aligned = alignClient(text, client.key, wanted);
      if (aligned !== text) {
        writeFileSync(envFile, aligned);
        ok(`${client.key} in apps/${app}/${client.file} now points to the API: ${wanted}.`);
      }
    }
    // The mobile check reports iOS and Android readiness; only the platform you build needs it.
    if (app === 'mobile' && !platformChecks && existsSync(envFile)) {
      if (!startingDev || verbose())
        console.log(
          '✔ .env exists; "npm run ios" and "npm run android" check their own prerequisites.',
        );
      continue;
    }
    const options = app === 'web' ? { env: webEnv } : {};
    if (setupApp(dir, process.execPath, args, options) !== 0 && app === 'web') status = 1;
    if (creating) trackClient(envFile, client.key, wanted);
  }
  if (!startingDev) console.log('');
  if (status !== 0) {
    fail('Setup found problems; each line marked ✖ above names the fix.');
    return 1;
  }
  if (!startingDev) ok(`Ready. API port ${apiPort ?? 'unknown'}. Start with npm run dev.`);
  return 0;
}

const verbose = () => process.env.TAMSON_VERBOSE === '1' || process.argv.includes('--verbose');

function prefixed(name, color, child) {
  const label = styleText(color, name.padEnd(4), { stream: process.stdout });
  for (const stream of [child.stdout, child.stderr]) {
    let pending = '';
    let omitContext = false;
    const show = (line) => {
      if (!verbose() && stream === child.stdout) {
        if (/\bINFO\b.*dependencies initialized\s*$/.test(line)) {
          omitContext = true;
          return;
        }
        if (omitContext && /^\s+context:\s*"InstanceLoader"/.test(line)) return;
        omitContext = false;
        if (!line.trim()) return;
      }
      process.stdout.write(`${label} | ${line}\n`);
    };
    stream.on('data', (chunk) => {
      pending += chunk.toString();
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) show(line);
    });
    stream.on('end', () => {
      if (pending) show(pending);
    });
  }
}

const routineSetup = [
  /^✔ (?:Local setup looks good\.|\.env(?:\.local)? already exists; it was left unchanged\.)$/,
  /^(?:Container|Network|Volume) \S+ (?:Creating|Created|Starting|Started|Waiting|Healthy|Running)$/,
  /^(?:Loaded Prisma config from |Prisma schema loaded from |Datasource "|Applying migration |All migrations have been successfully applied\.)/,
  /^(?:\d+ migrations? found|No pending migrations to apply\.|The following migration\(s\) have been applied:)/,
];

export function setupOutput({ status, stdout, stderr, error }, detailed = false) {
  const lines = (text) =>
    (text ?? '')
      .split('\n')
      .filter((line) => {
        const plain = stripVTControlCharacters(line).trim();
        return (
          detailed ||
          status !== 0 ||
          (plain &&
            (/\b(?:warn(?:ing)?|error|fatal|fail(?:ed|ure)?)\b/i.test(plain) ||
              !routineSetup.some((pattern) => pattern.test(plain))))
        );
      })
      .join('\n');
  return {
    output: lines(stdout),
    diagnostics: [lines(stderr), error?.message].filter(Boolean).join('\n'),
  };
}

function setupStep(cwd, command, args, options = {}) {
  if (verbose()) return runIn(cwd, command, args, options);
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
  const { output, diagnostics } = setupOutput(result);
  if (output) console.log(output);
  if (diagnostics) console.error(diagnostics);
  return result.status ?? 1;
}

export async function waitForReadiness(url, signal) {
  while (!signal.aborted) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
      });
      await response.body?.cancel();
      if (response.ok) return;
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
    }
    await setTimeout(400, undefined, { signal });
  }
  signal.throwIfAborted();
}

export async function dev(root) {
  if (!requireApps(root)) return 1;
  const apiSetup = await apiSetupModule(root);
  const webEnv = await selectWebEnvironment(apiSetup);
  console.log('Starting the local stack. For detailed logs, use npm run dev -- --verbose.');
  if ((await setup(root, { platformChecks: false, webEnv, startingDev: true })) !== 0) return 1;
  const api = appDir(root, 'api');
  const { PORT: _webPort, ...apiEnv } = process.env;
  const settings = readFileSync(path.join(api, '.env'), 'utf8');
  if (!apiSetup.localServices(settings, apiEnv)) {
    fail(
      'Custom database or environment detected. Review migrations, start your services, then run npm --prefix apps/api run start:dev and npm --prefix apps/web run dev separately.',
    );
    return 1;
  }
  const docker = spawnSync('docker', ['info'], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (docker.status !== 0) {
    if (docker.error) fail(docker.error.message);
    fail(
      'Docker is not running. The API needs PostgreSQL in Docker: start Docker Desktop (or ' +
        'another Docker engine), then run "npm run dev" again.',
    );
    return 1;
  }
  const services = composeServices(
    readFileSync(path.join(api, 'compose.yaml'), 'utf8'),
    readText(path.join(api, '.env')),
  );
  if (setupStep(api, 'docker', ['compose', 'up', '--detach', '--wait', ...services]) !== 0) {
    fail('Docker Compose could not start the services; its output above names the cause.');
    return 1;
  }
  if (
    setupStep(api, npm, ['run', '--silent', 'db:migrate'], {
      env: { ...apiEnv, DATABASE_URL: parseEnv(settings).DATABASE_URL },
    }) !== 0
  ) {
    fail('Migrations failed; the output above names the cause.');
    return 1;
  }

  const apiPort = readEnvValue(readFileSync(path.join(api, '.env'), 'utf8'), 'PORT');
  const apiUrl = `http://127.0.0.1:${apiPort}`;
  const webUrl = `http://localhost:${webEnv.PORT}`;
  const grouped = process.platform !== 'win32';
  const children = [
    [
      'api',
      'cyan',
      spawn(npm, ['run', '--silent', 'start:dev'], {
        cwd: api,
        env: apiEnv,
        detached: grouped,
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    ],
    [
      'web',
      'magenta',
      spawn(npm, ['run', '--silent', 'dev'], {
        cwd: appDir(root, 'web'),
        env: webEnv,
        detached: grouped,
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    ],
  ];
  return superviseDev(children, { apiUrl, webUrl, grouped, services });
}

export async function superviseDev(children, { apiUrl, webUrl, grouped, services = [] }) {
  let stopping = false;
  let failed = false;
  const readiness = new AbortController();
  const send = (signal) => {
    for (const [, , child] of children) {
      if (!child.pid) continue;
      try {
        if (grouped) process.kill(-child.pid, signal);
        else if (child.exitCode === null) child.kill(signal);
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
  };
  let killTimer;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    readiness.abort();
    send('SIGTERM');
    killTimer = globalThis.setTimeout(() => send('SIGKILL'), 5000).unref();
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const name of signals) process.on(name, stop);
  const closed = Promise.all(
    children.map(
      ([name, color, child]) =>
        new Promise((resolve) => {
          prefixed(name, color, child);
          child.on('error', (error) => {
            failed = true;
            fail(`${name}: ${error.message}`);
            stop();
          });
          child.on('close', (code, signal) => {
            if (!stopping) {
              failed = true;
              fail(
                `${name} stopped (${signal ?? `exit code ${code}`}); stopping the other process.`,
              );
              stop();
            }
            resolve();
          });
        }),
    ),
  );
  const signal = AbortSignal.any([readiness.signal, AbortSignal.timeout(120_000)]);
  try {
    await Promise.all([
      waitForReadiness(`${apiUrl}/health/ready`, signal),
      waitForReadiness(`${webUrl}/api/health`, signal),
    ]);
    if (!stopping) {
      console.log(
        `\nStack ready\n  Web         ${webUrl}\n  API         ${apiUrl}\n  Swagger     ${apiUrl}/docs`,
      );
      if (services.length) {
        const storage = services.includes('redis') ? 'PostgreSQL + Redis' : 'PostgreSQL';
        console.log(`  Database    ${storage} ready, migrations checked`);
      }
      console.log('  Mobile      npm run ios or npm run android (in another terminal)');
      console.log('  Ctrl+C stops the app servers. npm run services:stop stops Docker.');
    }
  } catch (error) {
    if (!stopping) {
      failed = true;
      fail(
        `The stack did not become ready: ${error.message}. Check the app logs or rerun with --verbose.`,
      );
      stop();
    }
  }
  await closed;
  clearTimeout(killTimer);
  for (const name of signals) process.off(name, stop);
  console.log('\nStopped. The Docker services keep running; "npm run services:stop" stops them.');
  return failed ? 1 : 0;
}

export function stopServices(root) {
  if (!requireApps(root)) return 1;
  return runIn(appDir(root, 'api'), 'docker', ['compose', 'stop']);
}

export function checkContract(root) {
  const contents = Object.fromEntries(
    Object.entries(CONTRACTS).map(([app, file]) => [app, readText(path.join(root, file))]),
  );
  const { problems, digest } = contractProblems(contents);
  if (problems.length > 0) {
    for (const problem of problems) fail(problem);
    return 1;
  }
  if (digest === undefined) ok('No shared auth contract: sign-in is not part of this project.');
  else
    ok(
      `The web and mobile apps vendor the API's auth contract unchanged (sha256 ${digest.slice(0, 12)}…).`,
    );
  return 0;
}

export function validate(root) {
  const results = [];
  const time = (name, action) => {
    const started = Date.now();
    const status = action();
    results.push([name, status, Math.round((Date.now() - started) / 1000)]);
  };
  console.log('\nRoot: formatting, script tests and the shared contract');
  time('root', () => runIn(root, npm, ['run', '--silent', 'validate:root']));
  for (const app of APPS) {
    if (!existsSync(path.join(appDir(root, app), 'package.json'))) continue;
    console.log(`\napps/${app}: npm run validate`);
    time(app, () => runIn(appDir(root, app), npm, ['run', '--silent', 'validate']));
  }
  console.log('\nResults');
  for (const [name, status, seconds] of results) {
    console.log(`  ${status === 0 ? 'PASS' : 'FAIL'}  ${name.padEnd(6)} ${seconds} s`);
  }
  return results.every(([, status]) => status === 0) ? 0 : 1;
}

const COMMANDS = {
  setup: (root) => setup(root),
  dev,
  stop: stopServices,
  'check-contract': checkContract,
  validate,
};

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const command = COMMANDS[process.argv[2]];
  if (!command) {
    fail(`Usage: node scripts/stack.mjs <${Object.keys(COMMANDS).join('|')}>`);
    return 1;
  }
  try {
    return await command(root);
  } catch (error) {
    fail(error.message);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main();
