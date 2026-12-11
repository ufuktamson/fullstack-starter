// Setup-only presentation shared by convention across the independent starters.
import { writeFileSync } from 'node:fs';
import { styleText } from 'node:util';

export const verbose = () => process.env.TAMSON_VERBOSE === '1';
export const nested = () => process.env.TAMSON_INIT_NESTED === '1';

export function welcome() {
  if (nested() || process.env.TAMSON_INIT_RESULT) return;
  const name = 'Tamson Starter Kits';
  const plain = process.env.TAMSON_PLAIN === '1' || process.env.TERM === 'dumb';
  console.log(plain ? name : styleText('bold', name, { stream: process.stdout }));
  console.log('Start with working code. Learn what powers it.\n');
}

export function featureChoices(manifest) {
  return Object.entries(manifest.modules).map(([value, feature]) => ({
    value,
    label: feature.title,
    description:
      feature.description +
      (feature.dependsOn?.length
        ? ' Requires ' +
          feature.dependsOn.map((name) => manifest.modules[name].title).join(', ') +
          ' (added automatically in the interactive picker).'
        : ' No optional dependencies.'),
  }));
}

export function projectSummary({ displayName, copyrightHolder, profile, features, extras = [] }) {
  return [
    '',
    'Review your project',
    '  Name: ' + displayName,
    '  Code owner (in the license): ' + copyrightHolder,
    '  Profile: ' + profile,
    '  Features:',
    ...(features.length ? features.map((feature) => '    - ' + feature) : ['    - Core only']),
    ...extras.map((item) => '  ' + item),
  ].join('\n');
}

export function finishSetup(displayName, profile, steps) {
  if (nested()) return;
  const title = displayName + ' is ready (' + profile + ' profile).';
  const file = process.env.TAMSON_INIT_RESULT;
  if (file) {
    try {
      writeFileSync(file, JSON.stringify({ title, steps }), { flag: 'wx', mode: 0o600 });
      return;
    } catch (error) {
      console.error('Could not hand off the startup instructions: ' + error.message);
    }
  }
  console.log('\n' + title + '\n' + steps);
}

export function progress(number, total, title) {
  if (!nested() || verbose()) console.log('  [' + number + '/' + total + '] ' + title);
}

export const languageName = (code) => ({ en: 'English', tr: 'Turkish (example)' })[code] ?? code;

/** Report a running command without leaving a timer or a partial terminal line behind. */
export function trackOperation(
  title,
  { stream = process.stdout, interval, enabled = !nested() } = {},
) {
  if (!enabled) return { write: (report) => report(), finish() {} };
  const rich =
    stream.isTTY && !verbose() && process.env.TAMSON_PLAIN !== '1' && process.env.TERM !== 'dumb';
  const started = Date.now();
  const elapsed = () => Math.floor((Date.now() - started) / 1000) + 's';
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  let frame = 0;
  const draw = () => {
    const line = title + ' (' + elapsed() + ')';
    if (rich)
      stream.write(
        '\r\u001b[K  ' +
          frames[frame++ % frames.length] +
          ' ' +
          line.slice(0, Math.max(1, (stream.columns ?? 80) - 5)),
      );
    else stream.write('  Working: ' + line + '\n');
  };
  const clear = () => {
    if (rich) stream.write('\r\u001b[K');
  };
  draw();
  const timer = setInterval(draw, interval ?? (rich ? 100 : 10_000)).unref();
  return {
    write(report) {
      clear();
      report();
      if (rich) draw();
    },
    finish(success) {
      clearInterval(timer);
      clear();
      stream.write((success ? '  ✔ ' : '  ✖ ') + title + ' (' + elapsed() + ')\n');
    },
  };
}
