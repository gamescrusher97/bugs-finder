// Checks an app by its link: a Google Play page, an APK, or a web page that links to an APK. Needs Node.js, a browser may not read other websites.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { check, sortFindings } from './check.js';
import { checkListing, parsePlay, playId } from './listing.js';
import { RULES_UPDATED } from './rules.js';

const MB = 1048576;
const APP_FILE = /\.(apk|aab)$/i;
// With a real name for the tool, so a website owner can see who asked.
const HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; BugsFinder/1.0; +https://github.com/gamescrusher97/bugs-finder)', 'accept-language': 'en', accept: '*/*' };

// Addresses that are not on the public internet. A link must never reach this computer or the network around it.
const PRIVATE = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) PRIVATE.addSubnet(net, bits, 'ipv4');
const PUBLIC6 = new BlockList();
PUBLIC6.addSubnet('2000::', 3, 'ipv6');
// Address ranges inside 2000::/3 that can carry a private IPv4 address.
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]]) PRIVATE.addSubnet(net, bits, 'ipv6');
export const isPublic = ip => (isIP(ip) === 4 ? !PRIVATE.check(ip, 'ipv4') : isIP(ip) === 6 && PUBLIC6.check(ip, 'ipv6') && !PRIVATE.check(ip, 'ipv6'));

class LinkError extends Error {}
const refuse = () => new LinkError('This link does not lead to a public website.');

// The address that was checked is the address that is used, so a name cannot change between the two.
function lookup(host, options, done) {
  dns.lookup(host, { ...options, all: true }, (e, list) => {
    if (e) return done(new LinkError(`The website ${host} was not found.`));
    if (!list.length || !list.every(a => isPublic(a.address))) return done(refuse());
    return options.all ? done(null, list) : done(null, list[0].address, list[0].family);
  });
}

function open(url, signal, allow) {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return reject(new LinkError('Use a link that starts with https://'));
    if (!allow && ((isIP(host) && !isPublic(host)) || (url.port && !['80', '443', '8080', '8443'].includes(url.port)))) return reject(refuse());
    const req = (url.protocol === 'https:' ? https : http).get(url, { headers: HEADERS, signal, ...(allow ? {} : { lookup }) }, resolve);
    req.on('error', reject);
    return undefined;
  });
}

/** Opens a link and follows redirects. Every step is checked again. */
async function get(link, { signal, allow }) {
  let url = new URL(link);
  for (let i = 0; i < 6; i++) {
    const res = await open(url, signal, allow);
    if (![301, 302, 303, 307, 308].includes(res.statusCode) || !res.headers.location) return { res, url, status: res.statusCode };
    res.destroy();
    url = new URL(res.headers.location, url);
  }
  throw new LinkError('The link has too many redirects.');
}

async function body(res, max, tooLarge) {
  const parts = [];
  let size = 0;
  if (Number(res.headers['content-length']) > max) { res.destroy(); throw new LinkError(tooLarge); }
  for await (const part of res) {
    size += part.length;
    if (size > max) { res.destroy(); throw new LinkError(tooLarge); }
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function status(link, o) {
  try {
    const { res, status: s } = await get(link, { ...o, signal: AbortSignal.any([o.signal, AbortSignal.timeout(12000)]) });
    res.destroy();
    return s < 400 ? 'ok' : s === 404 || s === 410 ? 'missing' : 'unknown';
  } catch (e) {
    return e instanceof LinkError && /not found/.test(e.message) ? 'missing' : 'unknown';
  }
}

async function appAds(website, o) {
  const { hostname } = new URL(website), base = hostname.replace(/^www\./, '');
  const hosts = [...new Set([hostname, base])];
  let answer = 'missing';
  for (const h of hosts) {
    const s = await status(`https://${h}/app-ads.txt`, o);
    if (s === 'ok') return 'ok';
    if (s === 'unknown') answer = 'unknown';
  }
  // A name such as apps.example.com may keep the file on example.com, so we cannot be sure that it is missing.
  return base.split('.').length > 2 && !/\.(github\.io|web\.app|firebaseapp\.com|blogspot\.com|netlify\.app|vercel\.app|pages\.dev)$/.test(base) ? 'unknown' : answer;
}

async function checkPlay(id, o) {
  const { res, status: s } = await get(`${o.play}/store/apps/details?id=${id}&hl=en&gl=US`, o);
  if (s === 404) { res.destroy(); throw new LinkError(`Google Play has no public page for ${id}. It may be unpublished, still in testing, or not offered in the United States.`); }
  if (s !== 200) { res.destroy(); throw new LinkError(`Google Play did not answer (error ${s}). Try again later.`); }
  const app = parsePlay((await body(res, 8 * MB, 'The Google Play page is too large.')).toString('utf8'));
  const [privacy, website, ads] = await Promise.all([
    app.privacy ? status(app.privacy, o) : 'missing', app.website ? status(app.website, o) : 'missing', app.ads && app.website ? appAds(app.website, o).catch(() => 'unknown') : 'unknown']);
  return sortFindings({ app: { ...app, package: app.package || id, kind: 'listing' }, store: 'play', rulesUpdated: RULES_UPDATED, findings: [] }, checkListing(app, { privacy, website, appAds: ads }, o));
}

// Links to an app file or to Google Play in a web page.
function linksIn(html, base) {
  const urls = [...html.matchAll(/(?:href|data-url|data-href)\s*=\s*["']([^"']+)["']/gi)].map(m => { try { return new URL(m[1].replaceAll('&amp;', '&'), base); } catch { return null; } }).filter(Boolean);
  return { files: [...new Set(urls.filter(u => APP_FILE.test(u.pathname)).map(String))], play: urls.map(u => playId(u.href)).find(Boolean) };
}

/**
 * @param link Google Play page, APK or AAB file, or a web page with a link to one
 * @param options the options of check(), and maxSize in bytes, timeout in ms.
 *                allowPrivate and play (address of the store) are only for tests.
 */
export async function checkLink(link, { maxSize = 500 * MB, timeout = 120000, allowPrivate = false, play = 'https://play.google.com', ...options } = {}) {
  const text = String(link).trim();
  let url;
  try { url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`); } catch { throw new LinkError('This is not a valid link.'); }
  const o = { signal: AbortSignal.timeout(timeout), allow: allowPrivate, play, today: options.today };
  const tooLarge = `The app is larger than ${Math.round(maxSize / MB)} MB. Download it and check the file instead.`;
  try {
    const id = playId(url.href);
    if (id) return await checkPlay(id, o);
    if (url.hostname === 'play.google.com') throw new LinkError('Open the app on Google Play and copy that link. It contains "details?id=".');
    let note = '', { res, url: at, status: s } = await get(url, o);
    if (s === 200 && /text\/html/i.test(res.headers['content-type'] || '')) {
      const found = linksIn((await body(res, 8 * MB, 'The web page is too large.')).toString('utf8'), at);
      if (!found.files.length && found.play) return await checkPlay(found.play, o);
      if (!found.files.length) throw new LinkError('There is no APK link on this page. Copy the link of the download button, or download the APK and check the file.');
      if (found.files.length > 1) note = `The page links to ${found.files.length} app files. This is the first one.`;
      ({ res, url: at, status: s } = await get(found.files[0], o));
    }
    if (s !== 200) { res.destroy(); throw new LinkError(s === 404 ? 'There is nothing at this link (error 404).' : `The website refused the download (error ${s}). Download the APK and check the file instead.`); }
    const data = await body(res, maxSize, tooLarge);
    if (data.readUInt16BE?.(0) !== 0x504b) throw new LinkError('The link does not lead to an APK or AAB file.');
    const r = await check({ size: data.length, read: async (from, n) => data.subarray(from, from + n) }, options);
    return { ...r, link: { address: at.origin + at.pathname, note } };
  } catch (e) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') throw new LinkError('The website took too long to answer.');
    if (e instanceof RangeError) throw new LinkError('The link does not lead to an APK or AAB file.');
    if (e.code && !(e instanceof LinkError)) throw new LinkError(`The website could not be reached (${e.code}).`);
    throw e;
  }
}
