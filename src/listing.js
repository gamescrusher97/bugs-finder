// Checks a public Google Play page. Google does not hand out the app file, so only the store listing can be checked this way.
import * as R from './rules.js';

const decode = s => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/&(amp|lt|gt|quot|#39);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[n]).trim();

/** The app id of a Google Play link, or null. */
export function playId(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const id = u.hostname === 'play.google.com' && u.pathname.startsWith('/store/apps/details') ? u.searchParams.get('id') : u.protocol === 'market:' ? u.searchParams.get('id') : null;
  return /^[A-Za-z][\w]*(\.[A-Za-z][\w]*)+$/.test(id || '') ? id : null;
}

/** Reads the facts from the HTML of a Google Play page (asked for with hl=en). */
export function parsePlay(html) {
  const raw = html.match(/AF_initDataCallback\(\{key: 'ds:5'[^]*?data:([^]*?), sideChannel: \{\}\}\);/)?.[1];
  let a;
  try { a = JSON.parse(raw)[1][2]; } catch { /* handled below */ }
  const get = (...path) => path.reduce((o, k) => o?.[k], a);
  if (!get(0, 0)) throw new Error('The Google Play page could not be read. Google may have changed it.');
  const version = get(140, 0, 0, 0) || '';
  return {
    title: decode(get(0, 0)), package: get(77, 0) || '', developer: decode(get(68, 0)), version,
    // Google shows one target SDK only when every phone gets the same build.
    targetSdk: version ? Number(get(140, 1, 0, 0, 0)) || 0 : 0,
    updated: get(145, 0, 1, 0) ? new Date(get(145, 0, 1, 0) * 1000).toISOString().slice(0, 10) : '',
    ads: !!get(48), privacy: get(99, 0, 5, 2) || '', website: get(69, 0, 5, 2) || '', installs: get(13, 0) || '',
  };
}

const PROMO = /(^|[^\w])(#\s?1|no\.? ?1|number one|best|top|new|popular|free|no ads|ad[- ]free|discount|sale|\d+% off|download now|install now|update now|editor'?s choice|app of the year)(?=$|[^\w])/i;
const EMOJI = /\p{Extended_Pictographic}/u;

/**
 * @param app from parsePlay
 * @param web { privacy, website, appAds }: 'ok', 'missing' or 'unknown' (the site did not let us look)
 */
export function checkListing(app, web, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const findings = [];
  const add = (level, id, title, fix, source = '', where = []) => findings.push({ level, id, title, fix, source, where });

  if (!app.privacy) add('error', 'listing-privacy', 'The store page has no privacy policy', 'Add a link to your privacy policy in Play Console. Every app needs one.', R.USER_DATA);
  else if (web.privacy === 'missing') add('error', 'listing-privacy-broken', 'The privacy policy link does not open', 'Put the page back online or correct the link in Play Console.', R.USER_DATA, [app.privacy]);

  if (app.targetSdk && app.targetSdk < R.TARGET_SDK.existing) {
    add('error', 'listing-target-sdk', `Target SDK is ${app.targetSdk}: new users with a newer Android version cannot find the app`, `Publish an update with targetSdk ${R.TARGET_SDK.phone} or higher.`, R.TARGET_SDK.source);
  } else if (app.targetSdk && app.targetSdk < R.TARGET_SDK.phone && today >= R.TARGET_SDK.from) {
    add('warning', 'listing-target-sdk-update', `Target SDK is ${app.targetSdk}: the next update needs ${R.TARGET_SDK.phone} or higher`, 'The app stays online as it is. Raise targetSdk before you upload an update.', R.TARGET_SDK.source);
  }

  const word = app.title.match(PROMO)?.[2];
  if (word) add('warning', 'listing-title', `The app title contains "${word}"`, 'Google Play does not allow ranking, price or promotion words in a title. Ignore this if the word is part of your brand name.', R.METADATA, [app.title]);
  if (EMOJI.test(app.title)) add('error', 'listing-title-emoji', 'The app title contains an emoji', 'Remove it. Google Play does not allow emojis in a title.', R.METADATA, [app.title]);

  if (app.ads) {
    if (!app.website) add('warning', 'listing-app-ads', 'The app shows ads, but the store page has no developer website', 'Add your website in Play Console and put an app-ads.txt file on it. Ad networks look for it there.', R.APP_ADS);
    else if (web.appAds === 'missing') add('warning', 'listing-app-ads', 'The app shows ads, but there is no app-ads.txt on the developer website', 'Put the app-ads.txt file from your ad network at the top level of the website. Without it you can earn less.', R.APP_ADS, [app.website]);
  }
  if (app.website && web.website === 'missing') add('warning', 'listing-website', 'The developer website does not open', 'Put the site back online or correct the link in Play Console.', '', [app.website]);

  add('info', 'listing-only', 'Only the store page was checked, not the app itself', 'Google Play does not give out the app file. To find crashes, leaked keys and permission problems, check your APK or AAB file.');
  return findings;
}
