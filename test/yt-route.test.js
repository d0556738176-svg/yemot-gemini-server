import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { youtubeRoutes, noteResult, _reset, _setWarp, routeState } from '../yt-route.js';
import { directDownload } from '../youtube-direct.js';

test('a "not a bot" answer rests the route, escalating; a success resets it', () => {
  _reset(); _setWarp(null);
  const t = Date.now();
  assert.deepEqual(youtubeRoutes(t).map(r => r.via), ['direct']);
  noteResult('direct', false, "Sign in to confirm you're not a bot", t);
  assert.deepEqual(youtubeRoutes(t + 1000), []);
  assert.deepEqual(youtubeRoutes(t + 31 * 60e3).map(r => r.via), ['direct']);
  noteResult('direct', false, 'confirm you’re not a bot', t + 31 * 60e3);
  assert.deepEqual(youtubeRoutes(t + 62 * 60e3), [], 'second time rests an hour');
  noteResult('direct', true, '', t + 95 * 60e3);
  assert.equal(routeState(t + 95 * 60e3).direct.resting, false);
  noteResult('direct', false, 'HTTP Error 404', t);
  assert.equal(routeState(t).direct.bot, 2, 'other errors do not rest a route');
});

test('while the server address rests, WARP is used; both resting = no knock', () => {
  _reset(); _setWarp('socks5://127.0.0.1:40000');
  const t = Date.now();
  assert.deepEqual(youtubeRoutes(t).map(r => r.via), ['direct', 'warp']);
  noteResult('direct', false, 'Sign in to confirm you’re not a bot', t);
  const r = youtubeRoutes(t + 1);
  assert.deepEqual(r.map(x => x.via), ['warp']);
  assert.deepEqual(r[0].args, ['--proxy', 'socks5://127.0.0.1:40000']);
  noteResult('warp', false, 'Sign in to confirm you’re not a bot', t);
  assert.deepEqual(youtubeRoutes(t + 2), []);
});

test('download: one "not a bot" on the direct way, then WARP downloads it (no more player types on the blocked way)', async () => {
  _reset(); _setWarp('socks5://127.0.0.1:40000');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ytr-'));
  const log = path.join(dir, 'calls.txt');
  const bin = path.join(dir, 'fake-ytdlp.sh');
  await fs.writeFile(bin, `#!/bin/bash
echo "$@" >> ${log}
out=""; prev=""; for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done
case " $* " in *" --proxy "*) echo data > "$out"; echo "TITLE:ok"; exit 0;; esac
echo "ERROR: [youtube] abcdefghijk: Sign in to confirm you’re not a bot." >&2; exit 1
`, { mode: 0o755 });
  const out = path.join(dir, 'a.m4a');
  const r = await directDownload('abcdefghijk', out, { bin, withCaptions: false, log: { info() {}, warn() {} } });
  assert.equal(r.title, 'ok');
  const calls = (await fs.readFile(log, 'utf8')).trim().split('\n').filter(l => l.includes('-o'));
  assert.equal(calls.length, 2, 'one direct try, one WARP try: ' + calls.length);
  assert.ok(!calls[0].includes('--proxy') && calls[1].includes('--proxy socks5://127.0.0.1:40000'));
  // the direct way now rests: the next video goes to WARP at once
  await fs.writeFile(log, '');
  await directDownload('bcdefghijkl', path.join(dir, 'b.m4a'), { bin, withCaptions: false, log: { info() {}, warn() {} } });
  const calls2 = (await fs.readFile(log, 'utf8')).trim().split('\n').filter(l => l.includes('-o'));
  assert.equal(calls2.length, 1); assert.ok(calls2[0].includes('--proxy'));
});

test('download: every way resting -> fails at once with a "not a bot" error, no knock', async () => {
  _reset(); _setWarp(null);
  noteResult('direct', false, 'Sign in to confirm you’re not a bot');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ytr-'));
  const bin = path.join(dir, 'never.sh');
  await fs.writeFile(bin, `#!/bin/bash\ntouch ${dir}/knocked\nexit 1\n`, { mode: 0o755 });
  await assert.rejects(directDownload('abcdefghijk', path.join(dir, 'x.m4a'), { bin, withCaptions: false, log: { info() {}, warn() {} } }), /not a bot/);
  await assert.rejects(fs.stat(path.join(dir, 'knocked')));
});

test('2.12: a block met by the background news rests only the news, never the owner\'s downloads', async () => {
  const R = await import('../yt-route.js');
  R._reset(); const t = Date.now();
  R.background.run(true, () => R.noteResult('direct', false, "Sign in to confirm you're not a bot", t));
  assert.deepEqual(R.background.run(true, () => R.youtubeRoutes(t + 1000)).map(r => r.via), []);
  assert.deepEqual(R.youtubeRoutes(t + 1000).map(r => r.via), ['direct']);
  const done = R.userDownloadStarted(); let waited = false;
  const w = R.waitForUserDownloads(2000, 20).then(() => { waited = true; });
  await new Promise(r => setTimeout(r, 60)); assert.equal(waited, false);
  done(); await w; assert.equal(waited, true);
});

test('server address change clears the direct rests (owner 6.12)', async () => {
  const R = await import('../yt-route.js');
  R._reset(); R._setIp('1.1.1.1');
  R.noteResult('direct', false, "Sign in to confirm you're not a bot");
  assert.equal(R.youtubeRoutes().some(r => r.via === 'direct'), false);
  assert.equal(R.addressChanged('1.1.1.1'), false);
  assert.equal(R.youtubeRoutes().some(r => r.via === 'direct'), false);
  assert.equal(R.addressChanged('2.2.2.2'), true);
  assert.equal(R.youtubeRoutes().some(r => r.via === 'direct'), true);
});

test('6.12 (owner): extension 11 (background) never goes from the server address - WARP only, else nothing', async () => {
  const { background, backgroundArgs } = await import('../yt-route.js');
  _reset(); _setWarp('socks5://127.0.0.1:40000');
  const t = Date.now();
  assert.deepEqual(background.run(true, () => youtubeRoutes(t, {}).map(r => r.via)), ['warp']);
  assert.deepEqual(youtubeRoutes(t, {}).map(r => r.via), ['direct', 'warp'], 'extension 2 keeps the direct way first');
  assert.deepEqual(backgroundArgs(t, {}), ['--proxy', 'socks5://127.0.0.1:40000', '--sleep-requests', '1']);
  assert.deepEqual(youtubeRoutes(t, {}).find(r => r.via === 'warp').args, ['--proxy', 'socks5://127.0.0.1:40000'], 'extension 2 is not slowed');
  background.run(true, () => noteResult('warp', false, 'Sign in to confirm you’re not a bot', t));
  assert.deepEqual(background.run(true, () => youtubeRoutes(t + 1, {})), [], 'WARP resting: the news does not knock from the server address');
  assert.equal(backgroundArgs(t + 1, {}), null);
  _setWarp(null);
  assert.deepEqual(background.run(true, () => youtubeRoutes(t, {})), [], 'no WARP: still never direct');
  assert.deepEqual(background.run(true, () => youtubeRoutes(t, { NEWS11_DIRECT: 'on' }).map(r => r.via)), ['direct'], 'only the owner switch opens it');
});

test('6.12: the news check with no free way open does not run yt-dlp at all', async () => {
  const { probeVideo } = await import('../news-ext11.js');
  const r = await probeVideo('abcdefghijk', '/nonexistent/yt-dlp', 1000, null);
  assert.equal(r.live, 'error'); assert.match(r.error, /not a bot/);
});

test('6.12: extension 11 YouTube calls are spaced 5-15 s apart; extension 2 never waits', async () => {
  const { background, backgroundPace, backgroundGap, _resetPace } = await import('../yt-route.js');
  _resetPace();
  assert.equal(backgroundGap({}, () => 0), 5000); assert.equal(backgroundGap({}, () => 1), 15000);
  assert.equal(backgroundGap({ NEWS11_GAP_SEC: '2-4' }, () => 0.5), 3000);
  let clock = 1_000_000; const waits = [];
  const opts = { env: {}, now: () => clock, sleep: async ms => { waits.push(ms); clock += ms; } };
  assert.equal(await backgroundPace(opts), 0, 'not in extension 11: no wait');
  await background.run(true, () => backgroundPace(opts));
  await background.run(true, () => backgroundPace(opts));
  assert.equal(waits.length, 1); assert.ok(waits[0] >= 5000 && waits[0] <= 15000, String(waits[0]));
  _resetPace();
});
