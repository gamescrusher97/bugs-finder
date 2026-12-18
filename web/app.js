import { check, describe } from '../src/check.js';

const $ = id => document.getElementById(id), result = $('result');
const GROUPS = [['error', 'Must fix'], ['warning', 'Check this'], ['info', 'Good to know']];
const LIMIT = 8;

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
  const { summary } = r, d = describe(r);
  result.replaceChildren(
    el('h2', {}, d.title),
    el('p', { className: 'meta' }, d.facts),
    el('p', { className: `verdict ${summary.error ? 'error' : 'ok'}` }, `${summary.error ? `${summary.error} to fix` : 'Nothing that must be fixed'}, ${summary.warning} to check`),
    ...GROUPS.filter(([level]) => summary[level]).flatMap(([level, name]) => [el('h3', {}, name), el('ul', { className: 'findings' }, ...r.findings.filter(f => f.level === level).map(finding))]),
    el('p', { className: 'meta' }, `Store rules as of ${r.rulesUpdated}.`),
  );
}

function fail(text) {
  result.replaceChildren(el('p', { className: 'error' }, text));
}

async function start() {
  const file = $('file').files[0], previous = $('previous').files[0], button = $('check');
  if (!file) { fail('Choose an APK or AAB file first.'); $('file').focus(); return; }
  button.disabled = true;
  button.textContent = 'Checking...';
  result.replaceChildren();
  try {
    show(await check(reader(file), { store: document.querySelector('input[name=store]:checked').value, previous: previous ? reader(previous) : null, checkScript }));
  } catch (e) {
    fail(`Could not check the file. ${e.message}`);
  }
  button.disabled = false;
  button.textContent = 'Check the app';
  result.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

// A result belongs to what was chosen when the button was pressed, so it goes away when something changes.
function changed() {
  $('file-name').textContent = $('file').files[0]?.name ?? 'Choose an APK or AAB file';
  result.replaceChildren();
}

const form = document.querySelector('form'), drop = $('drop');
form.addEventListener('change', changed);
form.addEventListener('submit', e => { e.preventDefault(); if (!$('check').disabled) start(); });
for (const t of ['dragenter', 'dragover']) drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); });
for (const t of ['dragleave', 'drop']) drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); });
drop.addEventListener('drop', e => { if (e.dataTransfer.files.length) { $('file').files = e.dataTransfer.files; changed(); } });
changed();
