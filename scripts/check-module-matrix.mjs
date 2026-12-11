#!/usr/bin/env node
// Checks every valid selection of stack modules against the pinned starters' manifests: each
// app must receive a selection its own initializer accepts (dependsOn), and every optional
// starter module must be reachable. The starters' own matrices (their npm run check:modules)
// verify that each of those selections initializes and passes its gates. Setup-only.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { APPS, appModules, mappingProblems, validSelections } from './lib/stack.mjs';
import { fetchStarter, readStack, starterSource } from './lib/starters.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(path.join(root, 'starter.modules.json'), 'utf8'));
const stack = readStack(root);
const scratch = mkdtempSync(path.join(tmpdir(), 'fullstack-matrix-'));
try {
  const appManifests = {};
  for (const app of APPS) {
    const entry = stack.apps[app];
    const directory = path.join(scratch, app);
    fetchStarter(starterSource(entry), entry.commit, directory);
    appManifests[app] = JSON.parse(
      readFileSync(path.join(directory, 'starter.modules.json'), 'utf8'),
    );
  }
  const problems = mappingProblems(manifest, appManifests);
  const selections = validSelections(manifest);
  const distinct = Object.fromEntries(
    APPS.map((app) => [
      app,
      new Set(selections.map((kept) => appModules(manifest, kept, appManifests)[app].join(',')))
        .size,
    ]),
  );
  if (problems.length > 0) {
    for (const problem of problems) console.error(`✖ ${problem}`);
    process.exitCode = 1;
  } else {
    console.log(
      `✔ ${selections.length} stack selections map to valid starter selections ` +
        `(distinct: api ${distinct.api}, web ${distinct.web}, mobile ${distinct.mobile}); ` +
        'every optional starter module is reachable.',
    );
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
