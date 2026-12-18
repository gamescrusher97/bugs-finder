import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { check } from '../src/check.js';
import { aab, dex, elf, reader } from './make.js';

const today = '2026-12-19', here = p => fileURLToPath(new URL(p, import.meta.url));
const PERM = 'android.permission.';
// A correct app: every test changes one thing, so a finding can only come from that change.
const good = () => ({
  attrs: { package: 'com.example.app', versionCode: '5', versionName: '1.2' }, minSdk: 24, targetSdk: 36, permissions: [],
  app: { icon: '@mipmap/icon' }, meta: {},
  components: [{ tag: 'activity', name: '.Main', exported: 'true', filter: { action: 'android.intent.action.MAIN', category: 'android.intent.category.LAUNCHER' } }],
  files: { 'dex/classes.dex': dex(['com.example.app.Main']) }, signer: 'Release Key',
});
const run = async (change = () => {}, options = {}) => { const a = good(); change(a); return check(reader(aab(a)), { today, ...options }); };
const ids = r => r.findings.map(f => f.id);
const find = (r, id) => r.findings.find(f => f.id === id);

test('a correct app has no findings', async () => {
  const r = await run();
  assert.deepEqual(r.findings, []);
  assert.equal(r.app.package, 'com.example.app');
  assert.equal(r.app.versionCode, 5);
  assert.equal(r.app.targetSdk, 36);
});

// [finding, level, change, options]
const CASES = [
  ['version-code', 'error', a => { a.attrs.versionCode = '0'; }],
  ['version-name', 'warning', a => { a.attrs.versionName = ''; }],
  ['target-sdk', 'error', a => { a.targetSdk = 35; }],
  ['debuggable', 'error', a => { a.app.debuggable = 'true'; }],
  ['test-only', 'error', a => { a.app.testOnly = 'true'; }],
  ['cleartext', 'warning', a => { a.app.usesCleartextTraffic = 'true'; }],
  ['icon', 'error', a => { delete a.app.icon; }],
  ['exported-missing', 'error', a => { delete a.components[0].exported; }],
  ['open-component', 'warning', a => { a.components.push({ tag: 'provider', name: '.Main', exported: 'true' }); }],
  ['no-launcher', 'warning', a => { delete a.components[0].filter; }],
  ['sensitive-permission', 'warning', a => { a.permissions.push(PERM + 'READ_SMS'); }],
  ['fgs-permission', 'error', a => { a.components.push({ tag: 'service', name: '.Main', foregroundServiceType: 'location' }); }],
  ['unsigned', 'error', a => { a.signer = null; }],
  ['debug-key', 'error', a => { a.signer = 'Android Debug'; }],
  ['no-64-bit', 'error', a => { a.files['lib/armeabi-v7a/liba.so'] = 'x'; }],
  ['abi-gap', 'warning', a => { a.files['lib/arm64-v8a/liba.so'] = elf(16384); a.files['lib/arm64-v8a/libb.so'] = elf(16384); a.files['lib/x86_64/liba.so'] = elf(16384); }],
  ['page-size-16k', 'warning', a => { a.files['lib/arm64-v8a/liba.so'] = elf(4096); }],
  ['page-size-16k', 'error', a => { a.files['lib/arm64-v8a/liba.so'] = elf(4096); }, { today: '2027-02-01' }],
  ['missing-class', 'error', a => { a.components.push({ tag: 'service', name: 'com.example.app.Gone' }); }],
  ['ad-id', 'warning', a => { a.files['dex/classes2.dex'] = dex(['com.applovin.sdk.AppLovinSdk']); }],
  ['ad-id-declared', 'info', a => { a.permissions.push('com.google.android.gms.permission.AD_ID'); }],
  ['admob-app-id', 'error', a => { a.components.push({ tag: 'provider', name: 'com.google.android.gms.ads.MobileAdsInitProvider' }); a.files['dex/classes2.dex'] = dex(['com.google.android.gms.ads.MobileAdsInitProvider']); }, { store: 'huawei', also: ['google-ads-on-huawei'] }],
  ['admob-test-id', 'warning', a => { a.meta['com.google.android.gms.ads.APPLICATION_ID'] = 'ca-app-pub-3940256099942544~3347511713'; }],
  ['billing-version', 'error', a => { a.files['root/billing.properties'] = 'version=7.1.1\nclient=billing\n'; }],
  ['billing-version', 'warning', a => { a.meta['com.google.android.play.billingclient.version'] = '8.0.0'; }, { today: '2027-06-01' }],
  ['google-billing-on-huawei', 'warning', a => { a.files['root/billing.properties'] = 'version=9.0.0\n'; }, { store: 'huawei' }],
  ['google-ads-on-huawei', 'warning', a => { a.files['dex/classes2.dex'] = dex(['com.google.android.gms.ads.MobileAds']); }, { store: 'huawei' }],
  ['huawei-sdk-on-play', 'info', a => { a.files['dex/classes2.dex'] = dex(['com.huawei.hms.api.Api']); }],
  ['private-file', 'error', a => { a.files['assets/.env'] = 'A=1'; }],
  ['source-map', 'warning', a => { a.files['assets/app.js.map'] = '{"sourcesContent":["x"]}'; }],
  ['dev-server', 'error', a => { a.files['assets/capacitor.config.json'] = '{"server":{"url":"http://192.168.1.5:3000"}}'; }],
  ['web-debugging', 'warning', a => { a.files['assets/capacitor.config.json'] = '{"android":{"webContentsDebuggingEnabled":true}}'; }],
  ['capacitor-config', 'error', a => { a.files['assets/capacitor.config.json'] = '{'; }],
  ['missing-file', 'error', a => { a.files['assets/public/index.html'] = '<script src="js/App.js"></script>'; a.files['assets/public/js/app.js'] = ''; }],
  ['missing-import', 'warning', a => { a.files['assets/public/index.html'] = '<script type="module" src="app.js"></script>'; a.files['assets/public/app.js'] = 'import { x } from "./gone.js";'; }],
  ['dev-address', 'warning', a => { a.files['assets/public/index.html'] = ''; a.files['assets/public/app.js'] = 'fetch("http://localhost:3000/api")'; }],
  ['other-store-name', 'info', a => { a.files['assets/public/index.html'] = 'Rate us on Google Play'; }, { store: 'huawei' }],
  ['duplicate-files', 'info', a => { const big = Buffer.from(Array.from({ length: 9e5 }, (_, i) => (i * i * 7919 + (i >> 3)) & 255)); a.files['assets/a.bin'] = big; a.files['assets/b.bin'] = big; a.stored = true; }],
];
for (const [id, level, change, options] of CASES) {
  test(`${id} (${level})`, async () => {
    const { also = [], ...rest } = options || {}, r = await run(change, rest);
    assert.deepEqual(ids(r), [id, ...also]);
    assert.equal(r.findings[0].level, level);
  });
}

// The keys are put together here so that this file itself holds nothing that looks like a key.
for (const [name, key] of [
  ['Private key', `-----BEGIN ${'PRIVATE'} KEY-----\\n${'A'.repeat(64)}`], ['AWS access key', 'AKIA' + 'B'.repeat(16)], ['Stripe secret key', 'sk_' + 'live_' + 'c'.repeat(24)],
  ['GitHub token', 'ghp' + '_' + 'd'.repeat(36)], ['Slack token', 'xoxb' + '-' + '1'.repeat(24)], ['Google OAuth client secret', 'GOCSPX' + '-' + 'e'.repeat(28)],
]) {
  test(`finds a ${name} in files and code, and does not print it`, async () => {
    for (const change of [a => { a.files['assets/config.json'] = `{"k":"${key}"}`; }, a => { a.files['dex/classes.dex'] = dex(['com.example.app.Main'], [key]); }]) {
      const r = await run(change), f = find(r, 'secret');
      assert.ok(f.title.startsWith(name));
      assert.ok(!JSON.stringify(r).includes(key));
    }
  });
}

test('does not report normal things', async () => {
  const r = await run(a => {
    a.permissions.push(PERM + 'FOREGROUND_SERVICE_LOCATION', PERM + 'INTERNET');
    a.components.push({ tag: 'service', name: '.Main', foregroundServiceType: '8', exported: 'false' });
    a.components.push({ tag: 'service', name: '.Main', exported: 'true', filter: { action: 'android.media.browse.MediaBrowserService' } });
    a.files['lib/arm64-v8a/liba.so'] = elf(16384);
    a.files['root/billing.properties'] = 'version=9.0.0\n';
    a.files['assets/google.json'] = `{"key":"AIza${'x'.repeat(35)}","text":"-----BEGIN PRIVATE KEY-----"}`;
    a.files['assets/public/index.html'] = '<!-- <script src="old.js"></script> --><a href="/gone">x</a><script src="app.js?v=2"></script><script src="capacitor.js"></script><img src="https://example.com/a.png"><script>var s = \'<img src="x.png">\'</script>';
    a.files['assets/public/app.js'] = 'const a = 1;';
  });
  assert.deepEqual(r.findings, []);
});

test('script errors come from the checker that is passed in', async () => {
  const seen = [];
  const r = await run(a => { a.files['assets/public/index.html'] = ''; a.files['assets/public/a.js'] = 'let'; a.files['assets/public/b.js'] = 'export default 1'; },
    { checkScript: (code, isModule) => { seen.push([code, isModule]); return code === 'let' ? 'line 1: bad' : null; } });
  assert.deepEqual(seen, [['let', false], ['export default 1', true]]);
  assert.deepEqual(find(r, 'script-error').where, ['assets/public/a.js: line 1: bad']);
});

test('compares with the previous build', async () => {
  const old = good(); old.permissions.push(PERM + 'INTERNET'); old.files['lib/x86_64/liba.so'] = old.files['lib/arm64-v8a/liba.so'] = elf(16384);
  const against = (change, o = old) => run(a => { a.files['lib/arm64-v8a/liba.so'] = elf(16384); a.files['lib/x86_64/liba.so'] = elf(16384); a.attrs.versionCode = '6'; a.permissions.push(PERM + 'INTERNET'); change(a); }, { previous: reader(aab(o)) });
  assert.deepEqual(ids(await against(() => {})), []);
  assert.deepEqual(ids(await against(a => { a.attrs.versionCode = '5'; })), ['version-not-higher']);
  assert.deepEqual(ids(await against(a => { a.signer = 'Other Key'; })), ['key-changed']);
  assert.deepEqual(ids(await against(a => { a.minSdk = 26; })), ['min-sdk-higher']);
  assert.deepEqual(ids(await against(a => { delete a.files['lib/x86_64/liba.so']; })), ['abi-removed']);
  assert.deepEqual(find(await against(a => { a.permissions.push(PERM + 'CAMERA'); }), 'new-permissions').where, [PERM + 'CAMERA']);
  assert.deepEqual(ids(await against(a => { a.attrs.package = 'com.example.other'; a.components[0].name = 'com.example.app.Main'; })), ['package-changed']);
});

test('refuses files that are not an app', async () => {
  await assert.rejects(check(reader(Buffer.from('hello'))), /not an APK or AAB/);
});

// sample.apk was built with the real Android tools: binary manifest, real dex code, v2 signature.
test('reads a real APK', async () => {
  const r = await check(reader(readFileSync(here('fixtures/sample.apk'))), { today });
  assert.deepEqual({ ...r.app, size: 0 }, { package: 'com.example.preflight', versionName: '1.0', versionCode: 3, kind: 'apk', minSdk: 26, targetSdk: 34, abis: [], size: 0, signed: ['v1', 'v2', 'v3'] });
  assert.deepEqual(ids(r).sort(), ['apk-for-play', 'cleartext', 'debug-key', 'fgs-permission', 'missing-class', 'missing-file', 'sensitive-permission', 'target-sdk']);
  assert.deepEqual(find(r, 'missing-class').where, ['com.example.preflight.MissingReceiver']);
});

test('command line: exit codes and formats', () => {
  const cli = (...args) => spawnSync(process.execPath, [here('../bin/bugs-finder.js'), ...args], { encoding: 'utf8' }), apk = here('fixtures/sample.apk');
  assert.equal(cli(apk).status, 1);
  assert.equal(cli(apk, '--fail-on', 'never').status, 0);
  assert.equal(JSON.parse(cli(apk, '--format', 'json').stdout).app.package, 'com.example.preflight');
  assert.match(cli(apk, '--format', 'markdown').stdout, /^### com\.example\.preflight/);
  assert.equal(cli('nothing.apk').status, 2);
  assert.equal(cli(apk, '--store', 'apple').status, 2);
  assert.equal(cli('--help').status, 0);
});
