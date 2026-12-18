// Runs the app on an emulator or phone through adb and reports crashes, freezes, blank screens and script errors.
import { spawnSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
const bundled = sdk && join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const ADB = bundled && existsSync(bundled) ? bundled : 'adb';

function adb(serial, args, { binary = false, timeout = 120000 } = {}) {
  const r = spawnSync(ADB, [...(serial ? ['-s', serial] : []), ...args], { encoding: binary ? 'buffer' : 'utf8', maxBuffer: 1 << 28, timeout });
  if (r.error?.code === 'ENOENT') throw new Error('adb was not found. Install Android platform-tools, or set ANDROID_HOME.');
  return binary ? r.stdout : `${r.stdout || ''}${r.stderr || ''}`;
}

export function pickDevice(wanted) {
  const list = adb(null, ['devices']).split('\n').slice(1).map(l => l.trim().split(/\s+/)).filter(x => x[1] === 'device').map(x => x[0]);
  if (wanted) { if (list.includes(wanted)) return wanted; throw new Error(`Device ${wanted} is not connected. Connected: ${list.join(', ') || 'none'}`); }
  if (list.length === 1) return list[0];
  throw new Error(list.length ? `More than one device is connected. Choose one with --device: ${list.join(', ')}` : 'No emulator or phone is connected.');
}

// Share of the screen that has one single colour, without the system bars.
function sameColour(raw) {
  if (!raw || raw.length < 16) return 0;
  const w = raw.readUInt32LE(0), h = raw.readUInt32LE(4), head = raw.length - w * h * 4, count = new Map();
  if (head < 12 || head > 16) return 0;
  let n = 0;
  for (let y = Math.floor(h * 0.08); y < h * 0.92; y += 6) for (let x = 0; x < w; x += 6) { const c = raw.readUInt32LE(head + (y * w + x) * 4); count.set(c, (count.get(c) || 0) + 1); n++; }
  return Math.max(...count.values()) / n;
}

export async function runOnDevice(file, pkg, serial, { events = 400 } = {}) {
  const findings = [], add = (level, id, title, fix, where = []) => findings.push({ level, id, title, fix, source: '', where });
  const sh = (cmd, o) => adb(serial, ['shell', cmd], o);
  const emulator = serial.startsWith('emulator-') || sh('getprop ro.kernel.qemu').trim() === '1';

  const installed = adb(serial, ['install', '-r', file], { timeout: 300000 });
  if (!/^Success/m.test(installed)) {
    add('error', 'install-failed', 'The app cannot be installed on this device', 'Look up the code below. It names the exact reason.', [installed.match(/INSTALL_[A-Z_]+[^\n]*|Failure[^\n]*/)?.[0] ?? installed.trim().slice(0, 300)]);
    return findings;
  }

  const since = `${sh('date +%s').trim()}.000`;
  const open = () => sh(`monkey -p ${pkg} -c android.intent.category.LAUNCHER 1`);
  open();
  await wait(10000);
  const running = sh(`pidof ${pkg}`).trim() !== '';
  const inFront = sh('dumpsys activity activities').split('\n').some(l => /ResumedActivity/.test(l) && l.includes(`${pkg}/`));
  if (running && inFront && sameColour(adb(serial, ['exec-out', 'screencap'], { binary: true })) > 0.995) add('warning', 'blank-screen', 'The screen was one single colour 10 seconds after opening the app', 'Open the app on this device and look. Apps that block screenshots also look like this.');

  // Random taps only on an emulator: on a real phone they could buy things or click real ads.
  let monkey = '';
  if (emulator && running) monkey = sh(`monkey -p ${pkg} -s 1 --throttle 100 --pct-syskeys 0 --pct-appswitch 0 --pct-anyevent 0 ${events}`, { timeout: 180000 });

  const log = adb(serial, ['logcat', '-d', '-v', 'brief', '-T', since, '-b', 'main,system,crash']).split('\n').map(l => l.trimEnd());
  const body = l => l.replace(/^[A-Z]\/[^(]*\(\s*\d+\):\s?/, '');
  const crashes = new Set();
  for (let i = 0; i < log.length; i++) {
    if (!/AndroidRuntime.*FATAL EXCEPTION/.test(log[i])) continue;
    const block = log.slice(i, i + 80).filter(l => /AndroidRuntime/.test(l)).map(body);
    if (!block[1]?.includes(`Process: ${pkg},`)) continue;
    const cause = Math.max(2, block.findLastIndex(l => l.startsWith('Caused by: ')));   // the last cause is the real one
    crashes.add([block[cause].replace('Caused by: ', ''), ...block.slice(cause + 1).filter(l => /^\s+at /.test(l)).slice(0, 3).map(l => l.trim())].join(' | '));
  }
  for (const l of log) if (l.includes(`>>> ${pkg} <<<`)) crashes.add(`Crash in native code: ${body(l)}`);
  if (crashes.size) add('error', 'crash', 'The app crashed while it was running', 'The first line names the error, the next ones the place in the code.', [...crashes]);
  else if (!running) add('error', 'closed-itself', 'The app closed itself within 10 seconds after opening', 'Run adb logcat while you open the app to see why.');
  if (monkey.includes(`NOT RESPONDING: ${pkg}`) || log.some(l => l.includes(`ANR in ${pkg}`))) add('error', 'freeze', 'The app stopped responding (ANR)', 'Move slow work such as network, files and databases off the main thread.');
  const scripts = new Set(log.filter(l => /chromium|Console/.test(l.slice(0, 40)) && /Uncaught/.test(l)).map(l => body(l).slice(0, 300)));
  if (scripts.size) add('warning', 'script-runtime-error', 'JavaScript errors happened while the app was running', 'Each one can leave a button or a screen that does nothing.', [...scripts]);
  sh(`am force-stop ${pkg}`);
  if (!findings.length) add('info', 'device-ok', `The app opened and ran without a crash${emulator ? ` through ${events} random taps and swipes` : ''}`, emulator ? 'Random taps do not reach every screen, so still test the important ones yourself.' : 'On a real phone it is only opened, not tapped.');
  return findings;
}
