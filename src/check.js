// The checks. Pure JavaScript with no dependencies: the same file runs in Node and in a browser.
import { openZip } from './zip.js';
import { parseBinaryXml, parseProtoXml, childrenOf } from './manifest.js';
import { readDex } from './dex.js';
import { loadAlignment } from './elf.js';
import { readSigning } from './signing.js';
import { SECRETS, mask } from './secrets.js';
import * as R from './rules.js';

const TEXT = /\.(js|mjs|cjs|json|html?|xml|txt|properties|ya?ml|env|ini|cfg|conf|css|ts|map|pem|key)$/i;
const MAX_TEXT = 20 * 1024 * 1024;
const ABI64 = { 'armeabi-v7a': 'arm64-v8a', x86: 'x86_64' };
const PERM = 'android.permission.';
const mb = n => (n / 1048576).toFixed(1) + ' MB';

// Reads everything the checks need from one APK or AAB.
async function load(reader) {
  const zip = await openZip(reader);
  const kind = zip.entries.has('base/manifest/AndroidManifest.xml') ? 'aab' : 'apk';
  const manifestEntry = zip.entries.get(kind === 'aab' ? 'base/manifest/AndroidManifest.xml' : 'AndroidManifest.xml');
  if (!manifestEntry) throw new Error('No AndroidManifest.xml found, so this is not an Android app.');
  const manifest = (kind === 'aab' ? parseProtoXml : parseBinaryXml)(await zip.bytes(manifestEntry));

  // `path` is where the file is in an installed app, the same for an APK and for every module of an AAB.
  const modules = kind === 'aab' ? [...zip.entries.keys()].map(n => n.match(/^([^/]+)\/manifest\/AndroidManifest\.xml$/)?.[1]).filter(Boolean) : [];
  const files = [];
  for (const entry of zip.entries.values()) {
    if (entry.name.endsWith('/')) continue;
    if (kind === 'apk') { files.push({ path: entry.name, module: 'base', entry }); continue; }
    const cut = entry.name.indexOf('/'), module = entry.name.slice(0, cut);
    if (modules.includes(module)) files.push({ path: entry.name.slice(cut + 1).replace(/^(dex|root)\//, ''), module, entry });
  }

  const app = childrenOf(manifest, 'application')[0] || { attrs: {}, children: [] };
  const sdk = childrenOf(manifest, 'uses-sdk')[0]?.attrs || {};
  const pkg = manifest.attrs.package;
  return {
    zip, kind, files, manifest, app, pkg,
    versionCode: Number(manifest.attrs.versionCode || 0), versionName: manifest.attrs.versionName || '',
    minSdk: Number(sdk.minSdkVersion || 1), targetSdk: Number(sdk.targetSdkVersion || sdk.minSdkVersion || 1),
    permissions: [...new Set(['uses-permission', 'uses-permission-sdk-23'].flatMap(t => childrenOf(manifest, t)).map(n => n.attrs.name))],
    components: ['activity', 'activity-alias', 'service', 'receiver', 'provider'].flatMap(t => childrenOf(app, t)),
    meta: Object.fromEntries(childrenOf(app, 'meta-data').map(n => [n.attrs.name, n.attrs.value])),
    abis: [...new Set(files.map(f => f.path.match(/^lib\/([^/]+)\//)?.[1]).filter(Boolean))].sort(),
    signing: await readSigning(zip, reader), size: reader.size,
  };
}

/**
 * @param reader { size, read(offset, length) } for the APK or AAB
 * @param options store 'play' | 'huawei', previous: reader of the build that is live now,
 *                checkScript(code, isModule): error text or null, today: 'YYYY-MM-DD'
 */
export async function check(reader, { store = 'play', previous = null, checkScript = null, today = new Date().toISOString().slice(0, 10) } = {}) {
  const a = await load(reader), findings = [];
  // error: the store refuses it or the app breaks. warning: likely problem. info: worth knowing.
  const add = (level, id, title, fix, { source = '', where = [] } = {}) => findings.push({ level, id, title, fix, source, where: [...new Set(where)] });
  const ctx = { a, add, store, today, checkScript, play: store === 'play', huawei: store === 'huawei' };

  version(ctx);
  manifestRules(ctx);
  permissions(ctx);
  signing(ctx);
  await nativeLibs(ctx);
  const code = await readCode(ctx);
  components(ctx, code);
  await sdks(ctx, code);
  await textFiles(ctx, code);
  size(ctx);
  if (previous) compare(ctx, await load(previous));

  return sortFindings({
    app: { package: a.pkg, versionName: a.versionName, versionCode: a.versionCode, kind: a.kind, minSdk: a.minSdk, targetSdk: a.targetSdk, abis: a.abis, size: a.size, signed: a.signing.schemes },
    store, rulesUpdated: R.RULES_UPDATED, findings: [],
  }, findings);
}

// The app in words: a heading and one line of facts. Used by every output.
export function describe({ app: a, store, link }) {
  if (a.kind === 'listing') return { title: `${a.title} (${a.package})`, facts: ['Google Play page', a.developer && `by ${a.developer}`, a.version && `version ${a.version}`, a.updated && `updated ${a.updated}`, a.installs && `${a.installs} downloads`].filter(Boolean).join(', ') };
  return {
    title: `${a.package} ${a.versionName} (${a.versionCode})`,
    facts: `${a.kind.toUpperCase()}, ${mb(a.size)}, Android SDK ${a.minSdk} to ${a.targetSdk}, checked for ${store === 'play' ? 'Google Play' : 'HUAWEI AppGallery'}${link ? `, from ${link.address}${link.note ? `. ${link.note}` : ''}` : ''}`,
  };
}

// Adds findings to a report, worst first, and counts them again.
export function sortFindings(report, more) {
  const rank = { error: 0, warning: 1, info: 2 }, count = l => report.findings.filter(f => f.level === l).length;
  report.findings.push(...more);
  report.findings.sort((x, y) => rank[x.level] - rank[y.level]);
  report.summary = { error: count('error'), warning: count('warning'), info: count('info') };
  return report;
}

function version({ a, add, play, today }) {
  if (!(a.versionCode >= 1 && a.versionCode <= 2100000000)) add('error', 'version-code', `Version code ${a.versionCode} is not allowed`, 'Use a whole number from 1 to 2100000000.');
  if (!a.versionName) add('warning', 'version-name', 'The version name is empty', 'Set versionName, for example 1.0.0.');
  if (!play) return;
  const features = childrenOf(a.manifest, 'uses-feature').filter(n => n.attrs.required !== 'false').map(n => n.attrs.name);
  const form = features.includes('android.hardware.type.watch') ? 'wear' : features.includes('android.hardware.type.automotive') ? 'automotive'
    : features.includes('android.software.leanback') ? 'tv' : 'phone';
  const need = R.TARGET_SDK[form];
  if (a.targetSdk < need && today >= R.TARGET_SDK.from) {
    add('error', 'target-sdk', `Target SDK is ${a.targetSdk}, Google Play needs ${need} or higher`, `Set targetSdk to ${need} and test the app on that Android version.`, { source: R.TARGET_SDK.source });
  }
  if (a.kind === 'apk') add('warning', 'apk-for-play', 'This is an APK, but new apps on Google Play must be uploaded as an AAB', 'Build an Android App Bundle (bundleRelease). Ignore this if you only test the APK.', { source: R.APP_BUNDLE });
}

function manifestRules({ a, add }) {
  const on = k => a.app.attrs[k] === 'true';
  if (on('debuggable')) add('error', 'debuggable', 'The app is debuggable', 'Upload a release build. A debuggable app is refused, and anyone can read its data.');
  if (on('testOnly')) add('error', 'test-only', 'The app is marked test only and cannot be installed normally', 'Build it with Gradle (assembleRelease or bundleRelease), not with the Run button of Android Studio.');
  if (on('usesCleartextTraffic')) add('warning', 'cleartext', 'The app allows unencrypted http:// connections', 'Remove usesCleartextTraffic, or allow only the hosts that need it in a network security config.', { source: R.CLEARTEXT });
  if (!a.app.attrs.icon) add('error', 'icon', 'The app has no icon', 'Set android:icon on <application>.');

  const filtered = n => childrenOf(n, 'intent-filter').length > 0;
  const noExported = a.components.filter(n => n.name !== 'provider' && filtered(n) && n.attrs.exported === undefined);
  if (a.targetSdk >= 31 && noExported.length) {
    add('error', 'exported-missing', 'android:exported is missing, so Android 12 and newer refuse to install the app', 'Add android:exported="true" or "false" to each one.', { source: R.EXPORTED, where: noExported.map(n => n.attrs.name) });
  }
  const own = a.pkg.split('.').slice(0, 2).join('.') + '.';
  // Services that Android itself connects to (media, tiles, keyboards...) have to be open.
  const system = n => childrenOf(n, 'intent-filter').some(f => childrenOf(f, 'action').some(x => /^(android|androidx|com\.google\.android)\./.test(x.attrs.name || '')));
  const open = a.components.filter(n => ['service', 'provider'].includes(n.name) && n.attrs.exported === 'true' && !n.attrs.permission && !n.attrs.readPermission && !system(n) && fullName(a, n.attrs.name).startsWith(own));
  if (open.length) add('warning', 'open-component', 'Other apps can use these parts of your app without any permission', 'Set android:exported="false" unless other apps really need them.', { where: open.map(n => n.attrs.name) });

  const launcher = a.components.some(n => childrenOf(n, 'intent-filter').some(f => childrenOf(f, 'category').some(c => /\.(LAUNCHER|LEANBACK_LAUNCHER)$/.test(c.attrs.name || ''))));
  if (!launcher) add('warning', 'no-launcher', 'No screen has a launcher entry, so no app icon appears on the phone', 'Add the MAIN and LAUNCHER intent filter to your first activity.');
}

function permissions({ a, add, play }) {
  if (play) {
    for (const r of R.SENSITIVE) {
      const hit = r.names.filter(n => a.permissions.includes(n));
      if (hit.length) add('warning', 'sensitive-permission', `Restricted permission: ${hit.map(n => n.replace(PERM, '')).join(', ')}`, `${r.why} Remove it, or fill in the declaration in Play Console.`, { source: r.source });
    }
  }
  if (a.targetSdk < 34) return;
  for (const s of a.components.filter(n => n.name === 'service' && n.attrs.foregroundServiceType)) {
    const t = s.attrs.foregroundServiceType, bits = Number(t);
    const types = R.FGS_TYPES.filter(x => (Number.isNaN(bits) ? t.split('|').includes(x.name) : bits & x.bit));
    const missing = types.filter(x => !a.permissions.includes(x.permission));
    if (missing.length) add('error', 'fgs-permission', `The app crashes when ${s.attrs.name.split('.').pop()} starts: a foreground service permission is missing`, `Add ${missing.map(x => x.permission).join(', ')} to the manifest.`, { source: R.FGS, where: [s.attrs.name] });
  }
}

function signing({ a, add }) {
  const s = a.signing;
  if (!s.schemes.length) add('error', 'unsigned', 'The file is not signed', 'Sign it with your upload key.');
  else if (s.debug) add('error', 'debug-key', 'The file is signed with the Android debug key', 'Sign it with your own release or upload key.');
  else if (a.kind === 'apk' && a.targetSdk >= 30 && s.schemes.every(x => x === 'v1')) add('error', 'signature-v2', 'Only the old v1 signature is present, so Android 11 and newer refuse to install the app', 'Sign it with apksigner, which adds signature scheme v2.');
}

async function nativeLibs({ a, add, play, today }) {
  const libs = a.files.map(f => ({ ...f, m: f.path.match(/^lib\/([^/]+)\/([^/]+\.so)$/) })).filter(f => f.m).map(f => ({ entry: f.entry, abi: f.m[1], name: f.m[2] }));
  const set = abi => new Set(libs.filter(l => l.abi === abi).map(l => l.name));

  for (const [abi32, abi64] of Object.entries(ABI64)) {
    if (a.abis.includes(abi32) && !a.abis.includes(abi64) && play) add('error', 'no-64-bit', `There are ${abi32} libraries but no ${abi64} ones`, `Add ${abi64} to your ABI filters. Google Play refuses apps without 64-bit code.`, { source: R.ABI_64 });
  }
  // A phone uses one ABI folder only, so a library that is missing there cannot be loaded.
  const all = [...new Set(libs.map(l => l.name))];
  for (const abi of a.abis) {
    const have = set(abi), missing = all.filter(n => !have.has(n));
    if (missing.length) add('warning', 'abi-gap', `${missing.length} native ${missing.length === 1 ? 'library is' : 'libraries are'} missing for ${abi}: the app may crash on those phones`, `Add the missing files, or remove ${abi} from your ABI filters.`, { where: missing.map(n => `lib/${abi}/${n}`) });
  }

  const bad = [], misplaced = [];
  for (const l of libs.filter(x => x.abi === 'arm64-v8a' || x.abi === 'x86_64')) {
    const align = loadAlignment(await a.zip.bytes(l.entry, 4096));
    if (align && align < 16384) bad.push(`lib/${l.abi}/${l.name}`);
    else if (a.kind === 'apk' && l.entry.method === 0 && (await a.zip.dataOffset(l.entry)) % 16384) misplaced.push(`lib/${l.abi}/${l.name}`);
  }
  const level = play && today >= R.PAGE_16K.blocksUpdatesFrom && a.targetSdk >= R.PAGE_16K.minTargetSdk ? 'error' : 'warning';
  if (bad.length) add(level, 'page-size-16k', `${bad.length} native ${bad.length === 1 ? 'library does' : 'libraries do'} not support 16 KB memory pages`, `Update these libraries, or rebuild them with NDK r28 or newer. They fail on phones with 16 KB pages${play ? `, and Google Play blocks such updates from ${R.PAGE_16K.blocksUpdatesFrom}` : ''}.`, { source: R.PAGE_16K.source, where: bad });
  if (misplaced.length) add(level, 'zip-align-16k', `${misplaced.length} native ${misplaced.length === 1 ? 'library is' : 'libraries are'} not placed on a 16 KB boundary in the APK`, 'Use Android Gradle Plugin 8.5.1 or newer, or run zipalign -P 16 4 before signing.', { source: R.PAGE_16K.source, where: misplaced });
}

async function readCode({ a }) {
  const classes = new Set(), strings = [];
  for (const f of a.files.filter(f => /\.dex$/.test(f.path))) {
    const d = readDex(await a.zip.bytes(f.entry));
    for (const c of d.classes) classes.add(c);
    strings.push({ path: f.path, text: d.strings.join('\n') });
  }
  return { classes, strings };
}

const fullName = (a, n) => (n.startsWith('.') ? a.pkg + n : n.includes('.') ? n : `${a.pkg}.${n}`);

function components({ a, add }, { classes }) {
  if (!classes.size) return;
  const need = a.components.map(n => (n.name === 'activity-alias' ? n.attrs.targetActivity : n.attrs.name));
  need.push(a.app.attrs.name, a.app.attrs.appComponentFactory);
  const missing = [...new Set(need.filter(Boolean).map(n => fullName(a, n)))].filter(n => !classes.has(n));
  if (missing.length) add('error', 'missing-class', `${missing.length} ${missing.length === 1 ? 'class is' : 'classes are'} named in the manifest but not in the app: it crashes when Android opens ${missing.length === 1 ? 'it' : 'them'}`, 'Fix the name, add the missing library, or add a keep rule for R8/ProGuard. Remove the manifest entry if it is not used.', { where: missing });
}

async function sdks({ a, add, play, huawei, today }, { classes, strings }) {
  const has = prefix => { for (const c of classes) if (c.startsWith(prefix)) return true; return false; };
  const ads = Object.entries(R.AD_SDKS).filter(([, p]) => has(p)).map(([n]) => n);
  const adId = a.permissions.includes('com.google.android.gms.permission.AD_ID');

  if (play && ads.length && !adId && a.targetSdk >= 33) add('warning', 'ad-id', `Ad SDKs found (${ads.join(', ')}), but the AD_ID permission is missing`, 'Without it the advertising ID is all zeros and ads earn less. Add com.google.android.gms.permission.AD_ID, unless the app is for children.', { source: R.AD_ID });
  if (play && adId) add('info', 'ad-id-declared', 'The app can read the advertising ID', 'Answer "Yes" in Play Console under App content > Advertising ID, and name it in Data safety.', { source: R.AD_ID });

  const admobId = a.meta['com.google.android.gms.ads.APPLICATION_ID'];
  if (a.components.some(n => n.attrs.name === 'com.google.android.gms.ads.MobileAdsInitProvider') && !admobId) add('error', 'admob-app-id', 'The AdMob app ID is missing, so the app crashes on start', 'Add the com.google.android.gms.ads.APPLICATION_ID meta-data entry to the manifest.');
  if (admobId?.includes('3940256099942544')) add('warning', 'admob-test-id', 'The AdMob app ID is Google\'s test ID', 'Use your own app ID, otherwise the ads earn nothing.');

  const props = a.files.find(f => f.path === 'billing.properties');
  const billing = a.meta['com.google.android.play.billingclient.version'] || (props && new TextDecoder().decode(await a.zip.bytes(props.entry)).match(/^version=(.+)$/m)?.[1].trim());
  if (billing && play) {
    const major = parseInt(billing, 10), until = R.BILLING.until[major];
    if (major < R.BILLING.oldest || (until && today > until)) add('error', 'billing-version', `Play Billing Library ${billing} is no longer accepted`, 'Update com.android.billingclient:billing to the newest version.', { source: R.BILLING.source });
    else if (until && (new Date(until) - new Date(today)) / 864e5 < 120) add('warning', 'billing-version', `Play Billing Library ${billing} is accepted only until ${until}`, 'Plan an update of com.android.billingclient:billing.', { source: R.BILLING.source });
  }

  if (huawei) {
    // With the HUAWEI version next to it, the app most likely picks the right one while it runs.
    const iap = has('com.huawei.hms.iap.'), leave = 'Leave it out of the AppGallery build to make the app smaller, and check that the app never opens it there.';
    if (billing) add(iap ? 'info' : 'warning', 'google-billing-on-huawei', 'Google Play Billing is in this build: buying with it does not work on phones without Google services', iap ? leave : 'Use HUAWEI IAP in the AppGallery build.', { source: R.HUAWEI_REVIEW });
    if (ads.includes('AdMob')) add(ads.includes('HUAWEI Ads') ? 'info' : 'warning', 'google-ads-on-huawei', 'AdMob is in this build: it may show no ads on phones without Google services', ads.includes('HUAWEI Ads') ? leave : 'Use HUAWEI Ads or another network in the AppGallery build.');
  }
  if (play && has('com.huawei.hms.') && strings.length) add('info', 'huawei-sdk-on-play', 'HUAWEI Mobile Services code is in this build', 'If it is not used, leave it out of the Google Play build to make the app smaller.');
}

async function textFiles({ a, add, checkScript, huawei }, { strings }) {
  const decoder = new TextDecoder(), texts = [];
  for (const f of a.files) {
    if (TEXT.test(f.path) && !/^(res|META-INF)\//.test(f.path) && f.path !== 'AndroidManifest.xml' && f.entry.size <= MAX_TEXT) texts.push({ path: f.path, text: decoder.decode(await a.zip.bytes(f.entry)) });
  }
  const resources = a.files.filter(f => /^resources\.(arsc|pb)$/.test(f.path));
  for (const f of resources) strings.push({ path: f.path, text: decoder.decode(await a.zip.bytes(f.entry)) });

  for (const [name, re] of SECRETS) {
    const where = [];
    for (const t of [...texts, ...strings]) for (const m of t.text.matchAll(re)) where.push(`${t.path}: ${mask(m[0])}`);
    if (where.length) add('error', 'secret', `${name} inside the app`, 'Anyone can unpack the app and use it. Cancel this key now, make a new one, and keep it on your server.', { where });
  }
  const private_ = a.files.map(f => f.path).filter(p => /(^|\/)(\.env(\.[\w.]+)?|\.git\/.*|[^/]+\.(jks|keystore|p12|pfx))$/i.test(p));
  if (private_.length) add('error', 'private-file', 'Private files are packed into the app', 'Remove them from your assets and build again. Change any password or key they hold.', { where: private_ });
  const maps = texts.filter(t => /\.map$/.test(t.path) && t.text.includes('"sourcesContent"'));
  if (maps.length) add('warning', 'source-map', 'Source maps are packed into the app: they show your original source code', 'Turn source maps off for the release build.', { where: maps.map(t => t.path) });

  web({ a, add, checkScript, huawei }, texts);
}

// Apps made with Capacitor, Cordova or a plain WebView: broken pages here mean a blank screen on the phone.
function web({ a, add, checkScript, huawei }, texts) {
  const config = texts.find(t => t.path === 'assets/capacitor.config.json');
  if (config) {
    let c = {};
    try { c = JSON.parse(config.text); } catch { add('error', 'capacitor-config', 'capacitor.config.json is not valid JSON', 'Run npx cap sync again.', { where: [config.path] }); }
    if (c.server?.url) add('error', 'dev-server', `The app loads its pages from ${c.server.url}, not from the files inside it`, 'Remove server.url from capacitor.config, then run npx cap sync. It is only for live reload while developing.', { where: [config.path] });
    if (c.android?.webContentsDebuggingEnabled) add('warning', 'web-debugging', 'WebView debugging is on: anyone with a cable can inspect the app', 'Remove webContentsDebuggingEnabled from capacitor.config.', { where: [config.path] });
  }

  const root = ['assets/public/', 'assets/www/'].find(r => a.files.some(f => f.path === r + 'index.html'));
  if (!root) return;
  const paths = new Set(a.files.map(f => f.path)), pages = texts.filter(t => t.path.startsWith(root));
  const resolve = (from, ref) => { try { return decodeURIComponent(new URL(ref, 'http://x/' + (ref.startsWith('/') ? root : from)).pathname.slice(1)); } catch { return ''; } };
  const local = (from, ref) => resolve(from, ref.startsWith('/') ? '.' + ref : ref);
  const missing = [], modules = new Set(), lost = [];

  for (const p of pages.filter(t => /\.html?$/i.test(t.path))) {
    const html = p.text.replace(/<!--[\s\S]*?-->/g, '');
    for (const [, attrs] of html.matchAll(/<script\b([^>]*)>/gi)) {
      const src = attrs.match(/\bsrc\s*=\s*["']?([^"'\s>]+)/i)?.[1];
      if (src && /\btype\s*=\s*["']?module/i.test(attrs)) modules.add(local(p.path, src));
    }
    const plain = html.replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, '$1').replace(/<a\b[^>]*>/gi, '');
    for (const [, ref] of plain.matchAll(/<[a-z][^>]*?\s(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
      if (/^([a-z][a-z0-9+.-]*:|\/\/|#)|[{}$<]/i.test(ref)) continue;
      const path = local(p.path, ref);
      if (path && !path.endsWith('/') && !paths.has(path) && !/(^|\/)(cordova|capacitor)[\w.]*\.js$/.test(path)) missing.push(`${p.path} -> ${ref}`);
    }
  }
  if (missing.length) add('error', 'missing-file', 'Pages load files that are not in the app', 'Add the files or fix the paths. Upper and lower case must match on Android.', { where: missing });

  const broken = [];
  for (const s of pages.filter(t => /\.m?js$/i.test(t.path))) {
    const isModule = modules.has(s.path) || s.path.endsWith('.mjs') || /(^|[;}\n])\s*(import\s*[{*"'\w]|export\s*[{*\w])/.test(s.text);
    const error = checkScript?.(s.text, isModule);
    if (error) broken.push(`${s.path}: ${error}`);
    if (isModule) for (const [, ref] of s.text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'](\.{1,2}\/[^"'?#`]+)["']/g)) if (!paths.has(resolve(s.path, ref))) lost.push(`${s.path} -> ${ref}`);
  }
  if (broken.length) add('error', 'script-error', 'JavaScript files with a syntax error do not run at all', 'Fix the line below. This often shows as a blank screen.', { where: broken });
  if (lost.length) add('warning', 'missing-import', 'Scripts import files that are not in the app', 'Build the web part again and copy all files.', { where: lost });

  const dev = [];
  for (const t of pages.filter(t => /\.(m?js|html?|json)$/i.test(t.path))) for (const m of t.text.matchAll(/\bhttps?:\/\/(?:localhost|127\.0\.0\.1|10\.0\.2\.2|192\.168\.\d+\.\d+):\d+/g)) dev.push(`${t.path}: ${m[0]}`);
  if (dev.length) add('warning', 'dev-address', 'Addresses of your own computer are in the code: they do not work on other phones', 'Use your real server address. Ignore this if the line only runs while developing.', { where: dev });

  if (huawei) {
    const named = [];
    for (const t of pages) for (const m of t.text.matchAll(/.{0,40}(?:\bGoogle Play\b(?! services)|play\.google\.com\/store).{0,30}/gi)) named.push(`${t.path}: ${m[0].trim()}`);
    if (named.length) add('info', 'other-store-name', 'Google Play is named in the pages of the AppGallery build', 'Make sure users from AppGallery never see these texts.', { where: named });
  }
}

function size({ a, add, play }) {
  if (play && a.kind === 'apk' && a.size > R.SIZE.apk) add('info', 'apk-size', `The APK is ${mb(a.size)}, the limit for APKs on Google Play is 100 MB`, 'An App Bundle has a much higher limit and sends each phone only what it needs.', { source: R.SIZE.source });
  const base = a.files.filter(f => f.module === 'base').reduce((n, f) => n + f.entry.csize, 0);
  if (play && a.kind === 'aab' && base > R.SIZE.baseModule) add('warning', 'base-size', `The base module is ${mb(base)}, the download limit is 500 MB`, 'Move large files to an asset pack.', { source: R.SIZE.source });

  const groups = new Map();
  for (const f of a.files.filter(f => f.entry.size > 50000 && !f.path.startsWith('lib/'))) {
    const key = `${f.entry.crc}:${f.entry.size}`;
    groups.set(key, [...(groups.get(key) || []), f]);
  }
  const same = [...groups.values()].filter(g => g.length > 1), waste = same.reduce((n, g) => n + g[0].entry.csize * (g.length - 1), 0);
  if (waste > 512 * 1024) add('info', 'duplicate-files', `The same files are packed more than once (${mb(waste)} wasted)`, 'Keep one copy of each.', { where: same.map(g => g.map(f => f.path).join(' = ')) });
}

function compare({ a, add }, old) {
  if (a.pkg !== old.pkg) { add('error', 'package-changed', `The app ID changed from ${old.pkg} to ${a.pkg}`, 'Stores treat this as a different app. Use the same applicationId.'); return; }
  if (a.versionCode <= old.versionCode) add('error', 'version-not-higher', `Version code ${a.versionCode} is not higher than ${old.versionCode}`, `Set versionCode to ${old.versionCode + 1} or more.`);
  if (a.targetSdk < old.targetSdk) add('error', 'target-sdk-lower', `Target SDK went down from ${old.targetSdk} to ${a.targetSdk}`, 'Android and the stores do not accept a lower target SDK in an update.');
  const hex = c => c && [...c].join();
  if (a.kind === old.kind && a.signing.cert && old.signing.cert && hex(a.signing.cert) !== hex(old.signing.cert)) add('error', 'key-changed', 'This build is signed with a different key than the previous one', 'Sign it with the same key, otherwise the update is refused.');
  if (a.minSdk > old.minSdk) add('warning', 'min-sdk-higher', `Minimum SDK went up from ${old.minSdk} to ${a.minSdk}`, 'Users on older Android versions get no more updates.');
  const lost = old.abis.filter(x => !a.abis.includes(x));
  if (lost.length) add('warning', 'abi-removed', `These phone types are no longer supported: ${lost.join(', ')}`, 'Add the ABI again, unless you removed it on purpose.');
  const fresh = a.permissions.filter(p => !old.permissions.includes(p));
  if (fresh.length) add('warning', 'new-permissions', 'New permissions since the previous build', 'Check that you need them, and update your privacy policy and store forms. A library update can add them silently.', { where: fresh });
  if (a.kind === old.kind && a.size > old.size * 1.2) add('info', 'size-growth', `The file grew from ${mb(old.size)} to ${mb(a.size)}`, 'Check for files that were added by mistake.');
}
