import { check } from '../src/check.js';

const $ = id => document.getElementById(id), result = $('result');
const GROUPS = [['error', 'Must fix'], ['warning', 'Check this'], ['info', 'Good to know']];
const LIMIT = 8;
let run = 0;

const reader = file => ({ size: file.size, read: async (o, n) => new Uint8Array(await file.slice(o, o + n).arrayBuffer()) });

// Compiles a script without running it. Modules cannot be compiled this way in a browser, so they are skipped.
function checkScript(code, isModule) {
  if (isModule) return null;
  try { new Function(code); return null; } catch (e) { return e instanceof SyntaxError ? e.message : null; }
}

function el(tag, props = {}, ...children) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...children.filter(c => c !== null));
  return n;
}

function finding(f) {
  const where = f.where.slice(0, LIMIT).map(w => el('li', {}, w));
  if (f.where.length > LIMIT) where.push(el('li', {}, `and ${f.where.length - LIMIT} more`));
  return el('li', {}, el('strong', { className: f.level }, f.title), el('p', {}, f.fix), where.length ? el('ul', {}, ...where) : null,
    f.source ? el('a', { href: f.source, target: '_blank', rel: 'noopener' }, 'Read the rule') : null);
}

function show(r) {
  const { app, summary } = r;
  result.replaceChildren(
    el('h2', {}, `${app.package} ${app.versionName}`),
    el('p', { className: 'meta' }, `${app.kind.toUpperCase()}, version code ${app.versionCode}, ${(app.size / 1048576).toFixed(1)} MB, Android SDK ${app.minSdk} to ${app.targetSdk}`),
    el('p', { className: `verdict ${summary.error ? 'error' : 'ok'}` }, `${summary.error ? `${summary.error} to fix` : 'Nothing that must be fixed'}, ${summary.warning} to check`),
    ...GROUPS.filter(([level]) => summary[level]).flatMap(([level, name]) => [el('h3', {}, name), el('ul', { className: 'findings' }, ...r.findings.filter(f => f.level === level).map(finding))]),
    el('p', { className: 'meta' }, `Store rules as of ${r.rulesUpdated}.`),
  );
}

async function start() {
  const file = $('file').files[0], previous = $('previous').files[0], mine = ++run;
  if (!file) return;
  $('file-name').textContent = file.name;
  result.replaceChildren(el('p', {}, 'Checking...'));
  try {
    const r = await check(reader(file), { store: document.querySelector('input[name=store]:checked').value, previous: previous ? reader(previous) : null, checkScript });
    if (mine === run) show(r);
  } catch (e) {
    if (mine === run) result.replaceChildren(el('p', { className: 'error' }, `Could not check the file. ${e.message}`));
  }
}

document.querySelector('form').addEventListener('change', start);
const drop = $('drop');
for (const t of ['dragenter', 'dragover']) drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); });
for (const t of ['dragleave', 'drop']) drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); });
drop.addEventListener('drop', e => { if (e.dataTransfer.files.length) { $('file').files = e.dataTransfer.files; start(); } });
start();
