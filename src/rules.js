// Store facts used by the checks. Every rule has the page it comes from and, where it matters, the date it starts.
// Policies change: when a page changes, edit this file only.
export const RULES_UPDATED = '2026-12-19';

const HELP = 'https://support.google.com/googleplay/android-developer/answer/';

export const TARGET_SDK = {
  from: '2026-08-31', phone: 36, existing: 35, wear: 35, automotive: 35, tv: 34, xr: 34,
  source: HELP + '11926878',
};

export const PAGE_16K = {
  blocksUpdatesFrom: '2027-02-01', minTargetSdk: 35,
  source: 'https://developer.android.com/guide/practices/page-sizes',
};

export const ABI_64 = 'https://developer.android.com/google/play/requirements/64-bit';
export const APP_BUNDLE = 'https://developer.android.com/guide/app-bundle';
export const EXPORTED = 'https://developer.android.com/about/versions/12/behavior-changes-12#exported';
export const FGS = 'https://developer.android.com/about/versions/14/changes/fgs-types-required';
export const CLEARTEXT = 'https://developer.android.com/privacy-and-security/risks/cleartext-communications';
export const USER_DATA = HELP + '10144311';
export const METADATA = HELP + '9898842';
export const APP_ADS = 'https://support.google.com/admob/answer/9363762';
export const AD_ID = HELP + '6048248';
export const HUAWEI_REVIEW = 'https://developer.huawei.com/consumer/en/doc/app/50104-04';

// Permissions that Google Play restricts or asks you to declare in Play Console.
const P = 'android.permission.';
export const SENSITIVE = [
  { names: ['READ_SMS', 'SEND_SMS', 'RECEIVE_SMS', 'RECEIVE_MMS', 'RECEIVE_WAP_PUSH', 'READ_CALL_LOG', 'WRITE_CALL_LOG', 'PROCESS_OUTGOING_CALLS'],
    why: 'SMS and call log access is only for a few approved uses, such as the default SMS or phone app.', source: HELP + '10208820' },
  { names: ['QUERY_ALL_PACKAGES'], why: 'Seeing every installed app needs a core feature that depends on it. A <queries> block is usually enough.', source: HELP + '10158779' },
  { names: ['MANAGE_EXTERNAL_STORAGE'], why: 'All files access is only for apps such as file managers and backup apps.', source: HELP + '10467955' },
  { names: ['ACCESS_BACKGROUND_LOCATION'], why: 'Background location needs a declaration and a video of the feature.', source: HELP + '9799150' },
  { names: ['REQUEST_INSTALL_PACKAGES'], why: 'Installing other packages must be a core feature of the app.', source: HELP + '12085295' },
  { names: ['READ_MEDIA_IMAGES', 'READ_MEDIA_VIDEO'], why: 'Broad photo and video access needs a core feature. The Android photo picker needs no permission.', source: HELP + '16935362' },
  { names: ['USE_FULL_SCREEN_INTENT'], why: 'Full screen notifications are meant for alarms and calls, and need a declaration.', source: HELP + '13392821' },
  { names: ['USE_EXACT_ALARM'], why: 'Exact alarms are meant for alarm clock and calendar apps.', source: HELP + '16558241' },
].map(x => ({ ...x, names: x.names.map(n => P + n) }));

// Foreground service types: manifest name, bit in the binary manifest, permission needed from Android 14 (API 34).
export const FGS_TYPES = [
  ['dataSync', 1, 'DATA_SYNC'], ['mediaPlayback', 2, 'MEDIA_PLAYBACK'], ['phoneCall', 4, 'PHONE_CALL'], ['location', 8, 'LOCATION'],
  ['connectedDevice', 16, 'CONNECTED_DEVICE'], ['mediaProjection', 32, 'MEDIA_PROJECTION'], ['camera', 64, 'CAMERA'], ['microphone', 128, 'MICROPHONE'],
  ['health', 256, 'HEALTH'], ['remoteMessaging', 512, 'REMOTE_MESSAGING'], ['systemExempted', 1024, 'SYSTEM_EXEMPTED'],
  ['mediaProcessing', 8192, 'MEDIA_PROCESSING'], ['specialUse', 1 << 30, 'SPECIAL_USE'],
].map(([name, bit, p]) => ({ name, bit, permission: `${P}FOREGROUND_SERVICE_${p}` }));

// Play Billing Library: last day a new app or update with this major version is accepted. Anything older than 5 is long expired.
export const BILLING = {
  oldest: 5, until: { 5: '2024-08-31', 6: '2025-08-31', 7: '2026-08-31', 8: '2027-08-31', 9: '2028-08-31' },
  source: 'https://developer.android.com/google/play/billing/deprecation-faq',
};

const MB = 1024 * 1024;
export const SIZE = { baseModule: 500 * MB, apk: 100 * MB, source: HELP + '9859372' };

// Ad SDKs, recognised by the classes they bring.
export const AD_SDKS = {
  AdMob: 'com.google.android.gms.ads.', AppLovin: 'com.applovin.', 'Unity Ads': 'com.unity3d.ads.', Meta: 'com.facebook.ads.', ironSource: 'com.ironsource.',
  Pangle: 'com.bytedance.sdk.openadsdk.', Liftoff: 'com.vungle.', InMobi: 'com.inmobi.', 'HUAWEI Ads': 'com.huawei.hms.ads.',
};
