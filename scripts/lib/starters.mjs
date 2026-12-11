// Fetches the pinned starter commits (setup-only). Commands run without a shell.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

export function run(command, args, { cwd, env, input } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    input,
    encoding: input === undefined ? 'utf8' : undefined,
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const stderr = Buffer.isBuffer(result.stderr) ? result.stderr.toString() : result.stderr;
    const error = new Error(`${command} ${args[0]} failed: ${stderr.trim().split('\n').at(-1)}`);
    error.output = stderr;
    throw error;
  }
  return result.stdout;
}

export function readStack(root) {
  return JSON.parse(readFileSync(path.join(root, 'stack.json'), 'utf8'));
}

/**
 * Where a starter is fetched from: TAMSON_STARTERS_SOURCE names a directory of local clones
 * (named after each starter); otherwise the repository URL in stack.json.
 */
export function starterSource(entry, env = process.env) {
  const directory = env.TAMSON_STARTERS_SOURCE;
  if (directory) return { kind: 'local', location: path.resolve(directory, entry.starter) };
  return { kind: 'remote', location: entry.repository };
}

/** Removes credentials from a URL before it is printed. */
export function displayLocation(source) {
  if (source.kind === 'local') return source.location;
  const url = URL.parse(source.location);
  if (!url) return source.location;
  url.username = '';
  url.password = '';
  return url.toString();
}

const COMMIT = /^[0-9a-f]{40}$/;

/**
 * Writes the committed files of `commit` into `destination` and records them as the only commit
 * of a fresh repository there, which the starter's initializer requires. Throws unless the
 * fetched commit is exactly the pinned one.
 */
export function fetchStarter(source, commit, destination) {
  if (!COMMIT.test(commit)) throw new Error(`stack.json pins "${commit}", not a full commit SHA`);
  let gitDir = source.location;
  let temporary;
  try {
    if (source.kind === 'remote') {
      temporary = mkdtempSync(path.join(tmpdir(), 'fullstack-starter-fetch-'));
      gitDir = temporary;
      run('git', ['init', '--bare', '--quiet', gitDir]);
      run(
        'git',
        ['fetch', '--depth=1', '--no-tags', '--quiet', '--end-of-options', source.location, commit],
        {
          cwd: gitDir,
        },
      );
    }
    const resolved = run(
      'git',
      ['rev-parse', '--verify', '--quiet', '--end-of-options', `${commit}^{commit}`],
      { cwd: gitDir },
    ).trim();
    if (resolved !== commit) throw new Error(`${commit} resolved to ${resolved}`);
    const archive = spawnSync('git', ['archive', '--format=tar', commit], {
      cwd: gitDir,
      maxBuffer: 1024 * 1024 * 1024,
    });
    if (archive.status !== 0) throw new Error(`git archive failed: ${archive.stderr}`);
    mkdirSync(destination, { recursive: true });
    run('tar', ['-x', '-f', '-', '-C', destination], { input: archive.stdout });
  } finally {
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
  const git = (...args) =>
    run(
      'git',
      [
        '-c',
        'user.name=fullstack-starter',
        '-c',
        'user.email=init@fullstack-starter.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd: destination },
    );
  git('init', '--quiet', '-b', 'main');
  git('add', '-A');
  git('commit', '--quiet', '--no-verify', '-m', `chore: start from ${commit}`);
  return commit;
}
