<img src="web/games-crusher-97.webp" width="120" alt="Games Crusher 97 logo">

# Bugs Finder

By [Games Crusher 97](https://gamescrusher97.com/)

**[Open the web page](https://gamescrusher97.github.io/bugs-finder/)**, no installation needed.

Checks an Android APK or AAB for store rejections, crashes and leaked keys before you upload it to Google Play or HUAWEI AppGallery.

- **Offline.** A file you check never leaves your computer.
- **No dependencies.** Plain JavaScript, needs Node.js 22 or newer.
- **Works on the finished file**, so it also sees what libraries added to your app.

```
$ node bin/bugs-finder.js test/fixtures/sample.apk

com.example.preflight 1.0 (3)

Must fix (5)
✖ Target SDK is 34, Google Play needs 36 or higher
✖ The app crashes when TrackService starts: a foreground service permission is missing
✖ 1 class is named in the manifest but not in the app: it crashes when Android opens it
    com.example.preflight.MissingReceiver
...
```

(shortened)

## Use it

With Node.js 22 or newer, no install needed:

```
npx bugs-finder path/to/app-release.aab
```

Or from the source:

```
git clone https://github.com/gamescrusher97/bugs-finder
cd bugs-finder
node bin/bugs-finder.js path/to/app-release.aab
```

You can also check an app that is already published, by its link:

```
node bin/bugs-finder.js "https://play.google.com/store/apps/details?id=com.example.app"
node bin/bugs-finder.js https://example.com/downloads/app.apk
```

- **Google Play page:** checks the store page: privacy policy, developer website, app-ads.txt, target SDK and title. Google Play does not give out the app file, so the app itself is not checked.
- **APK or AAB on a website**, or a page that links to one: downloads the file into memory and runs every check on it.

Only check apps that you made or are allowed to check.

| Option | What it does |
| --- | --- |
| `--store play` or `--store huawei` | Store to check for. Default: `play` |
| `--previous old.aab` | Compares with the build that is live now |
| `--run` | Also installs the APK on an emulator or phone and runs it |
| `--device emulator-5554` | Device for `--run`, when more than one is connected |
| `--format text`, `json` or `markdown` | Output format |
| `--fail-on error`, `warning` or `never` | When to exit with code 1. Default: `error` |

There is also a web page with the same checks for files, except `--run`. Start any static web server in this folder and open it, for example `python -m http.server`.

## What it finds

**Crashes and broken screens**
- Classes named in the manifest that are not in the app, for example removed by R8
- Native libraries that are missing for one type of phone, or do not support 16 KB memory pages
- Missing foreground service permissions, missing AdMob app ID
- Capacitor and Cordova apps: missing files, JavaScript syntax errors, a forgotten live reload address

**Store rules**
- Target SDK, 64-bit code, Play Billing Library version, size limits, `android:exported`
- Debuggable, unsigned or debug-signed files
- Restricted permissions that need a declaration, and the advertising ID
- For AppGallery: Google-only parts that do not work on phones without Google services

**Leaked secrets**
- Private keys, server keys of AWS, Stripe, GitHub, Slack, OpenAI, Anthropic, SendGrid and Firebase, keystores, `.env` files, source maps

**Broken updates** (`--previous`)
- Version code not higher, different signing key, lost phone types, new permissions added by a library

**While it runs** (`--run`)
- Crashes, freezes, blank screens and JavaScript errors
- On an emulator it makes 400 random taps and swipes. On a real phone it only opens the app, because random taps could buy something or click real ads. Some ad networks show real ads on an emulator too, so use test ads or turn its internet off.

## In GitHub Actions

```yaml
- uses: actions/checkout@v4
  with:
    repository: gamescrusher97/bugs-finder
    path: bugs-finder
- run: node bugs-finder/bin/bugs-finder.js app/build/outputs/bundle/release/app-release.aab
```

## What it cannot do

It reads the finished file and, with `--run`, taps at random. It does not understand what your app is meant to do, so it cannot find every bug. It does not check screenshots, or whether your texts and your privacy policy are correct. The stores make the final decision, so a clean result is no guarantee.

Store rules change. They are all in [src/rules.js](src/rules.js), each with a link to the official page. If one is out of date, please open an issue or a pull request.

## Development

`npm test` runs the tests, without internet. To add a check, put the fact in `src/rules.js`, the check in `src/check.js`, and a case in `test/check.test.js`.

## Privacy

A file you check is never uploaded, copied or shared. See the [privacy policy](privacy.html).

## Licence

MIT, except the Games Crusher 97 name and logo, which stay ours. Not connected to Google or Huawei. Google Play and HUAWEI AppGallery are trademarks of their owners.
