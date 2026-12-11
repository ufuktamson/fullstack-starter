import assert from 'node:assert/strict';
import { it } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { spawnSync } from 'node:child_process';

import { projectSummary, trackOperation } from './onboarding.mjs';

it('lists features on separate lines below the code owner and profile', () => {
  const summary = projectSummary({
    displayName: 'Stack',
    copyrightHolder: 'Example Ltd',
    profile: 'custom',
    features: ['Cache (Redis)', 'Jobs (BullMQ)'],
  });
  assert.match(summary, /Code owner \(in the license\): Example Ltd/);
  assert.ok(summary.includes('  Features:\n    - Cache (Redis)\n    - Jobs (BullMQ)'));
});

it('reports elapsed progress periodically without ANSI and stops the timer on completion', async () => {
  const updates = [];
  const activity = trackOperation('Install stack dependencies', {
    enabled: true,
    interval: 5,
    stream: { write: (line) => updates.push(line) },
  });
  try {
    await setTimeout(25);
    assert.ok(updates.length > 1);
    assert.ok(
      updates.every((line) => /^  Working: Install stack dependencies \(\d+s\)\n$/.test(line)),
    );
  } finally {
    activity.finish(true);
  }
  assert.match(updates.at(-1), /✔ Install stack dependencies \(\d+s\)/);
  const count = updates.length;
  await setTimeout(15);
  assert.equal(updates.length, count);
});

it('renders a spinner and clears it before warnings and a failure in a terminal', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { trackOperation } from './scripts/lib/onboarding.mjs';
    const stream = Object.assign(process.stdout, { isTTY: true, columns: 80 });
    const operation = trackOperation('Install dependencies', { stream, enabled: true });
    operation.write(() => stream.write('Warning: registry unavailable\\n'));
    operation.finish(false);
  `,
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, TERM: 'xterm', TAMSON_PLAIN: '0', TAMSON_VERBOSE: '0' },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes('⠋ Install dependencies (0s)'));
  assert.ok(result.stdout.includes('\r\u001b[KWarning: registry unavailable\n'));
  assert.match(result.stdout, /✖ Install dependencies \(\d+s\)/);
  assert.doesNotMatch(result.stdout, /✔/);
});
