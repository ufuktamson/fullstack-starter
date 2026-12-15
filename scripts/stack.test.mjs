import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { describe, it } from 'node:test';

import {
  CLIENTS,
  composeServices,
  contractProblems,
  needsAlignment,
  readEnvValue,
  selectWebEnvironment,
  setupOutput,
  setEnvValue,
  superviseDev,
} from './stack.mjs';

it('preserves startup diagnostics in concise mode and shows every line when requested', () => {
  const result = {
    status: 0,
    stdout: '✔ Local setup looks good.\nContainer api-db Healthy\nunexpected database note\n',
    stderr: 'Loaded Prisma config from prisma.config.ts.\nWarning: database extension is missing\n',
  };
  assert.deepEqual(setupOutput(result), {
    output: 'unexpected database note',
    diagnostics: 'Warning: database extension is missing',
  });
  for (const view of [setupOutput({ ...result, status: 1 }), setupOutput(result, true)]) {
    assert.equal(view.output, result.stdout);
    assert.equal(view.diagnostics, result.stderr);
  }
});

describe('web development environment', () => {
  it('selects and advertises a free port and matching origin before preflight', async () => {
    const ports = {
      isPortFree: async (port) => port !== 3000,
      freePort: async (start) => {
        assert.equal(start, 3001);
        return start;
      },
    };
    assert.deepEqual(await selectWebEnvironment(ports, {}), {
      PORT: '3001',
      SITE_URL: 'http://localhost:3001',
    });
    assert.deepEqual(
      await selectWebEnvironment(ports, { PORT: '3000', SITE_URL: 'http://127.0.0.1:3000' }),
      { PORT: '3001', SITE_URL: 'http://127.0.0.1:3001' },
    );
    assert.deepEqual(
      await selectWebEnvironment(ports, { PORT: '3005', SITE_URL: 'https://dev.example.com' }),
      { PORT: '3005', SITE_URL: 'https://dev.example.com' },
    );
    await assert.rejects(selectWebEnvironment(ports, { PORT: '0' }), /Set PORT/);
  });
});

describe('client API addresses', () => {
  it('follows the API port for local addresses only', () => {
    const wanted = CLIENTS.web.url(4001);
    assert.equal(wanted, 'http://127.0.0.1:4001');
    assert.equal(CLIENTS.mobile.url(4001), 'http://localhost:4001');
    assert.equal(needsAlignment('http://127.0.0.1:4000', wanted), true);
    assert.equal(needsAlignment('http://localhost:4000', CLIENTS.mobile.url(4001)), true);
    assert.equal(needsAlignment(wanted, wanted), false);
    for (const custom of [
      'http://localhost:8080',
      'https://localhost:4000',
      'http://localhost:4000/custom',
    ]) {
      assert.equal(needsAlignment(custom, wanted), false);
    }
    assert.equal(needsAlignment('http://127.0.0.1:4010', wanted), false, 'the auth stub stays');
    assert.equal(needsAlignment('https://api.acme.com', wanted), false, 'a remote API stays');
    assert.equal(needsAlignment(undefined, wanted), false);
  });

  it('reads and replaces one env value, keeping the rest', () => {
    const text = '# comment\nAUTH_API_URL=http://127.0.0.1:4000\nSESSION_SECRET=abc\n';
    assert.equal(readEnvValue(text, 'AUTH_API_URL'), 'http://127.0.0.1:4000');
    assert.equal(readEnvValue('PORT="4002"\n', 'PORT'), '4002');
    // The API's .env.example documents PORT with an inline comment.
    assert.equal(readEnvValue('PORT=4000      # setup uses 4000\n', 'PORT'), '4000');
    assert.equal(readEnvValue('A="x # y"  # note\n', 'A'), 'x # y');
    assert.equal(readEnvValue(text, 'PORT'), undefined);
    assert.equal(
      setEnvValue(text, 'AUTH_API_URL', 'http://127.0.0.1:4001'),
      '# comment\nAUTH_API_URL=http://127.0.0.1:4001\nSESSION_SECRET=abc\n',
    );
  });
});

describe('Docker services', () => {
  const compose = 'services:\n  postgres:\n    image: postgres\n  redis:\n    profiles: [redis]\n';
  it('starts Redis only when the API uses it', () => {
    assert.deepEqual(composeServices(compose, 'COMPOSE_PROFILES=redis\n'), ['postgres', 'redis']);
    assert.deepEqual(composeServices(compose, 'PORT=4000\n'), ['postgres']);
    assert.deepEqual(composeServices('services:\n  postgres:\n', 'COMPOSE_PROFILES=redis'), [
      'postgres',
    ]);
  });
});

describe('shared auth contract', () => {
  it('passes identical copies and projects without sign-in', () => {
    const same = { api: '{"a":1}', web: '{"a":1}', mobile: '{"a":1}' };
    assert.deepEqual(contractProblems(same).problems, []);
    assert.match(contractProblems(same).digest, /^[0-9a-f]{64}$/);
    assert.deepEqual(contractProblems({ api: undefined, web: undefined, mobile: undefined }), {
      problems: [],
      digest: undefined,
    });
  });

  it('names a client whose copy differs, and sign-in missing from an app', () => {
    const { problems } = contractProblems({ api: '{"a":1}', web: '{"a":2}', mobile: '{"a":1}' });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^apps\/web\/contracts\/openapi.json differs/);
    assert.deepEqual(contractProblems({ api: '{}', web: undefined, mobile: '{}' }).problems, [
      'The auth contract is missing in web; sign-in must be in every app',
    ]);
  });
});

it(
  'stops both dev child processes on SIGHUP and removes the listener',
  { skip: process.platform === 'win32', timeout: 10_000 },
  async () => {
    const initialListeners = process.listenerCount('SIGHUP');
    const children = ['api', 'web'].map((name) => [
      name,
      'cyan',
      spawn(process.execPath, ['-e', 'console.log("running"); setInterval(() => {}, 1000)'], {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    ]);
    try {
      const started = children.map(([, , child]) => once(child.stdout, 'data'));
      const done = superviseDev(children, {
        apiUrl: 'http://127.0.0.1:1',
        webUrl: 'http://127.0.0.1:1',
        grouped: true,
      });
      await Promise.all(started);
      process.kill(process.pid, 'SIGHUP');
      assert.equal(await done, 0);
      assert.equal(process.listenerCount('SIGHUP'), initialListeners);
      for (const [, , child] of children) {
        assert.throws(() => process.kill(child.pid, 0), { code: 'ESRCH' });
      }
    } finally {
      for (const [, , child] of children) {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }
    }
  },
);
