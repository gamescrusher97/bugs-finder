import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { checkListing, parsePlay, playId } from '../src/listing.js';
import { checkLink, isPublic } from '../src/link.js';
import { describe } from '../src/check.js';

const today = '2026-12-19', apk = readFileSync(new URL('fixtures/sample.apk', import.meta.url));
const ids = list => list.map(f => f.id);

// A Google Play page with only the parts that are read.
function playPage({ title = 'My App', version = '1.2', target = 36, ads = true, privacy = 'https://example.com/p', website = 'https://example.com' } = {}) {
  const a = [];
  a[0] = [title]; a[13] = ['10+']; a[68] = ['Me']; a[77] = ['com.example.app'];
  a[48] = ads ? ['Contains ads'] : null;
  a[69] = website ? [[null, null, null, null, null, [null, null, website]]] : null;
  a[99] = privacy ? [[null, null, null, null, null, [null, null, privacy]]] : null;
  a[140] = [version ? [[version]] : [null, []], [[[target]], [null, []]]];
  a[145] = [[null, [1797378908]]];
  return `<script>AF_initDataCallback({key: 'ds:5', hash: '9', data:${JSON.stringify([null, [null, null, a]])}, sideChannel: {}});</script>`;
}

test('Google Play links', () => {
  assert.equal(playId('https://play.google.com/store/apps/details?id=com.example.app&hl=hi'), 'com.example.app');
  assert.equal(playId('market://details?id=com.example.app'), 'com.example.app');
  for (const bad of ['https://play.google.com/store/apps', 'https://evil.com/store/apps/details?id=com.a.b', 'https://play.google.com/store/apps/details?id=a/../b', 'x']) assert.equal(playId(bad), null);
});

test('a Google Play page is read', () => {
  const app = parsePlay(playPage({ title: 'Tom &amp; Co' }));
  assert.deepEqual([app.title, app.package, app.developer, app.version, app.targetSdk, app.updated, app.ads], ['Tom & Co', 'com.example.app', 'Me', '1.2', 36, '2026-12-15', true]);
  assert.equal(parsePlay(playPage({ version: '' })).targetSdk, 0, 'builds differ per phone: no target SDK');
  assert.throws(() => parsePlay('<html>'), /could not be read/);
});

test('store page findings', () => {
  const ok = { privacy: 'ok', website: 'ok', appAds: 'ok' };
  const run = (page, web) => ids(checkListing(parsePlay(playPage(page)), { ...ok, ...web }, { today })).filter(x => x !== 'listing-only');
  assert.deepEqual(run({}), []);
  assert.deepEqual(run({}, { privacy: 'unknown', website: 'unknown', appAds: 'unknown' }), [], 'a site that blocks us is not a problem of the app');
  assert.deepEqual(run({ privacy: '' }), ['listing-privacy']);
  assert.deepEqual(run({}, { privacy: 'missing' }), ['listing-privacy-broken']);
  assert.deepEqual(run({ target: 34 }), ['listing-target-sdk']);
  assert.deepEqual(run({ target: 35 }), ['listing-target-sdk-update']);
  assert.deepEqual(run({}, { appAds: 'missing' }), ['listing-app-ads']);
  assert.deepEqual(run({ ads: false }, { appAds: 'missing' }), []);
  assert.deepEqual(run({ website: '' }), ['listing-app-ads']);
  assert.deepEqual(run({}, { website: 'missing' }), ['listing-website']);
  for (const title of ['Best Music Player', '#1 Game', 'Game (free)', 'Photo Editor - No Ads']) assert.deepEqual(run({ title }), ['listing-title'], title);
  for (const title of ['Freedom Run', 'Laptop Stand', 'News Today', 'Stopwatch', 'Bestiary']) assert.deepEqual(run({ title }), [], title);
  assert.deepEqual(run({ title: 'Game 🎮' }), ['listing-title-emoji']);
});

test('only public addresses are opened', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', 'x']) assert.equal(isPublic(ip), false, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.equal(isPublic(ip), true, ip);
});

test('links to this computer and other schemes are refused', async () => {
  for (const l of ['http://127.0.0.1/a.apk', 'http://2130706433/a.apk', 'http://0x7f.1/a.apk', 'http://[::1]/a.apk', 'http://[::ffff:7f00:1]/', 'http://localhost/a.apk', 'https://8.8.8.8:22/', 'http://169.254.169.254/latest']) await assert.rejects(checkLink(l), /public website/, l);
  for (const l of ['file:///etc/passwd', 'ftp://example.com/a.apk', 'https://user:pw@example.com/']) await assert.rejects(checkLink(l), /starts with https/, l);
  await assert.rejects(checkLink('https://play.google.com/store/apps'), /copy that link/);
  await assert.rejects(checkLink('http://'), /not a valid link/);
});

test('links on a website', async t => {
  const pages = {
    '/app.apk': [200, 'application/octet-stream', apk], '/zip.apk': [200, 'application/zip', 'PK no'], '/text.apk': [200, 'text/plain', 'hello'], '/empty.apk': [200, 'application/zip', ''],
    '/page': [200, 'text/html', '<a href="/style.css"></a><a href="app.apk?v=1&amp;x=2">Get</a><a href=\'/old.apk\'>Old</a>'], '/none': [200, 'text/html', '<a href="/x.zip">'],
    '/blocked': [403, 'text/html', 'no'], '/toplay': [200, 'text/html', '<a href="https://play.google.com/store/apps/details?id=com.example.app">'],
    '/store/apps/details': [200, 'text/html', null],
  };
  const server = http.createServer((q, r) => {
    const path = q.url.split('?')[0];
    if (path === '/move') { r.writeHead(302, { location: '/app.apk' }).end(); return; }
    if (path === '/loop') { r.writeHead(302, { location: '/loop' }).end(); return; }
    if (path === '/slow') return;
    const [s, type, data] = pages[path] ?? [404, 'text/plain', ''];
    r.writeHead(s, { 'content-type': type }).end(data ?? playPage({ website: base, privacy: `${base}/gone` }));
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.closeAllConnections(); server.close(); });
  const run = (path, o) => checkLink(base + path, { allowPrivate: true, play: base, today, ...o });

  for (const path of ['/app.apk', '/move', '/page']) assert.equal((await run(path)).app.package, 'com.example.preflight', path);
  assert.match((await run('/page')).link.note, /2 app files/);
  assert.match(describe(await run('/app.apk')).facts, /from http:\/\/127/);
  const listing = await run('/toplay');
  assert.equal(listing.app.kind, 'listing');
  assert.ok(ids(listing.findings).includes('listing-privacy-broken'));
  assert.match(describe(listing).title, /^My App \(com\.example\.app\)$/);
  for (const [path, message, o] of [['/zip.apk', /not an APK/], ['/text.apk', /not lead to an APK/], ['/empty.apk', /not lead to an APK/], ['/none', /no APK link/], ['/blocked', /refused/], ['/nothing', /404/], ['/loop', /redirects/], ['/slow', /too long/, { timeout: 300 }], ['/app.apk', /larger than/, { maxSize: 100 }]]) {
    await assert.rejects(run(path, o), message, path);
  }
});
