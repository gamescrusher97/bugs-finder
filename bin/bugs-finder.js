#!/usr/bin/env node
import { open, stat, mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import vm from 'node:vm';
import { check, describe, sortFindings } from '../src/check.js';
import { checkLink } from '../src/link.js';
import { pickDevice, runOnDevice } from './device.js';

const HELP = `Checks an Android app before you upload it to Google Play or HUAWEI AppGallery.
Nothing is uploaded: the file never leaves your computer.

  bugs-finder <app.aab | app.apk | link> [options]

  A link can be a Google Play page (checks the store page), an APK on a website,
  or a web page that links to an APK.

  --store play|huawei     store to check for (default: play)
  --previous <file>       the build that is live now, to find changes that break the update
  --run                   also install the APK and run it: finds crashes, freezes, blank screens
  --device <serial>       device for --run, when more than one is connected
  --format text|json|markdown
  --fail-on error|warning|never   when to exit with code 1 (default: error)
  --help, --version

Exit codes: 0 = fine, 1 = problems found, 2 = the file could not be checked.`;

async function fileReader(path) {
  const h = await open(path), { size } = await stat(path);
  return {
    size, close: () => h.close(),
    async read(offset, length) { const b = new Uint8Array(length), { bytesRead } = await h.read(b, 0, length, offset); return b.subarray(0, bytesRead); },
  };
}

// Compiles a script without running it.
function scriptChecker(dir) {
  return (code, isModule) => {
    if (!isModule) {
      try { new vm.Script(code, { filename: 'script' }); return null; } catch (e) { return `line ${e.stack.match(/^script:(\d+)/)?.[1] ?? '?'}: ${e.message}`; }
    }
    const file = join(dir, 'module.mjs');
    writeFileSync(file, code);
    const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (r.status === 0) return null;
    return `line ${r.stderr.match(/module\.mjs:(\d+)/)?.[1] ?? '?'}: ${r.stderr.match(/^\w*Error: .*$/m)?.[0] ?? 'syntax error'}`;
  };
}

const MARK = { error: ['✖', 31, 'Must fix'], warning: ['▲', 33, 'Check this'], info: ['●', 36, 'Good to know'] };
const LIMIT = 8;
const shorten = list => (list.length > LIMIT ? [...list.slice(0, LIMIT), `and ${list.length - LIMIT} more (see --format json)`] : list);

function text(r, color) {
  const c = (n, s) => (color ? `\x1b[${n}m${s}\x1b[0m` : s), d = describe(r), out = [];
  out.push(c(1, d.title), c(2, d.facts));
  for (const level of ['error', 'warning', 'info']) {
    const list = r.findings.filter(f => f.level === level), [mark, n, name] = MARK[level];
    if (list.length) out.push('', c(n, `${name} (${list.length})`));
    for (const f of list) {
      out.push(`${c(n, mark)} ${c(1, f.title)} ${c(2, f.id)}`, `  ${f.fix}`, ...shorten(f.where).map(w => c(2, `    ${w}`)));
      if (f.source) out.push(c(2, `  ${f.source}`));
    }
  }
  out.push('', r.summary.error ? c(31, `${r.summary.error} to fix, ${r.summary.warning} to check.`) : c(32, `Nothing that must be fixed, ${r.summary.warning} to check.`), c(2, `Store rules as of ${r.rulesUpdated}. The stores make the final decision.`), c(2, 'Made by Games Crusher 97, https://gamescrusher97.com'));
  return out.join('\n');
}

function markdown(r) {
  const esc = s => s.replace(/[<>|]/g, m => ({ '<': '&lt;', '>': '&gt;', '|': '\\|' })[m]);
  const out = [`### ${describe(r).title}`, '', `**${r.summary.error} to fix, ${r.summary.warning} to check**`, ''];
  for (const f of r.findings) {
    out.push(`- ${MARK[f.level][0]} **${esc(f.title)}** \`${f.id}\`  `, `  ${esc(f.fix)}${f.source ? ` [Source](${f.source})` : ''}`, ...shorten(f.where).map(w => `  - \`${w.replaceAll('`', "'")}\``));
  }
  return out.join('\n');
}

async function main() {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      store: { type: 'string', default: 'play' }, previous: { type: 'string' }, run: { type: 'boolean' }, device: { type: 'string' }, format: { type: 'string', default: 'text' },
      'fail-on': { type: 'string', default: 'error' }, help: { type: 'boolean' }, version: { type: 'boolean' },
    },
  });
  if (o.version) { console.log(JSON.parse(await readFile(new URL('../package.json', import.meta.url))).version); return 0; }
  if (o.help || !positionals.length) { console.log(HELP); return o.help ? 0 : 2; }
  const allow = (name, list) => { if (!list.includes(o[name])) throw new Error(`--${name} must be one of: ${list.join(', ')}`); };
  allow('store', ['play', 'huawei']); allow('format', ['text', 'json', 'markdown']); allow('fail-on', ['error', 'warning', 'never']);
  if (positionals.length > 1) throw new Error('Check one file or link at a time.');

  const dir = await mkdtemp(join(tmpdir(), 'bugs-finder-')), readers = [];
  try {
    const read = async p => { const r = await fileReader(p); readers.push(r); return r; };
    const link = /^(https?|market):/i.test(positionals[0]), options = { store: o.store, previous: o.previous ? await read(o.previous) : null, checkScript: scriptChecker(dir) };
    const r = link ? await checkLink(positionals[0], options) : await check(await read(positionals[0]), options);
    if (o.run || o.device) {
      if (link) throw new Error('--run needs an APK file, not a link.');
      if (r.app.kind !== 'apk') throw new Error('--run needs an APK. Build one with assembleRelease, or make one from the AAB with bundletool.');
      sortFindings(r, await runOnDevice(positionals[0], r.app.package, pickDevice(o.device)));
    }
    console.log(o.format === 'json' ? JSON.stringify(r, null, 2) : o.format === 'markdown' ? markdown(r) : text(r, process.stdout.isTTY && !process.env.NO_COLOR));
    const bad = { error: r.summary.error, warning: r.summary.error + r.summary.warning, never: 0 }[o['fail-on']];
    return bad ? 1 : 0;
  } finally {
    for (const r of readers) await r.close();
    await rm(dir, { recursive: true, force: true });
  }
}

main().then(code => { process.exitCode = code; }, e => {
  console.error(e.code === 'ENOENT' ? `File not found: ${e.path}` : `Could not check it: ${e.message}`);
  process.exitCode = 2;
});
