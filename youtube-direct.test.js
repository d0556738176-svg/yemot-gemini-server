import test from 'node:test';
import assert from 'node:assert/strict';
import { argsFor, parseProgress, formatFor, directEnabled, directDownload, lowScore } from './youtube-direct.js';

test('progress line is read in bytes', () => {
  assert.deepEqual(parseProgress('[download]  50.0% of   10.00MiB at 1.00MiB/s ETA 00:05'), { done: 5242880, total: 10485760 });
  assert.equal(parseProgress('[youtube] abc: Downloading webpage'), null);
});
test('audio and video arguments', () => {
  const a = argsFor('jNQXAC9IVRw', '/tmp/x', { client: 'tv,web_safari' });
  assert.ok(a.includes('youtube:player_client=tv,web_safari'));
  assert.equal(a.at(-1), 'jNQXAC9IVRw');
  assert.match(formatFor('video', 480), /height<=480/);
  assert.ok(argsFor('jNQXAC9IVRw', '/tmp/x', { mode: 'video' }).includes('--merge-output-format'));
});
test('can be turned off', () => {
  assert.equal(directEnabled({ YOUTUBE_DIRECT: 'off' }), false);
  assert.equal(directEnabled({}), true);
});
test('every player type failing throws so the engine is used', async () => {
  await assert.rejects(directDownload('jNQXAC9IVRw', '/tmp/direct-test-x', { bin: '/bin/false', log: {} }), /exit|failed/);
});
test('direct download progress is announced as a direct download with percent', async () => {
  const { progressAnnouncement } = await import('./youtube-playback-progress.js');
  const a = progressAnnouncement({ stage: 'transferring', direct: true, bytes: 40, totalBytes: 100 });
  assert.match(a.text, /ישירות מיוטיוב/); assert.match(a.text, /40 אחוז/);
});
test('captions become clean lyrics text, Hebrew first', async () => {
  const fs = await import('node:fs');
  fs.writeFileSync('/tmp/cap-he.srt', '1\n00:00:00,000 --> 00:00:02,000\n<i>שלום עולם</i>\n\n2\n00:00:02,000 --> 00:00:03,000\nשלום עולם\n\n3\n00:00:03,000 --> 00:00:04,000\nשורה שנייה\n');
  const { lyricsText } = await import('./youtube-direct.js');
  assert.equal(lyricsText([{ lang: 'he', file: '/tmp/cap-he.srt' }]), 'שלום עולם\nשורה שנייה');
});

test('7.12: WARP downloads for the owner come in parallel DASH pieces; one piece otherwise', () => {
  const a = argsFor('jNQXAC9IVRw', '/tmp/x', { client: 'mweb', parallel: 8, proxy: 'socks5://127.0.0.1:40000' });
  assert.ok(a.includes('youtube:player_client=mweb;formats=dashy'));
  assert.equal(a[a.indexOf('--concurrent-fragments') + 1], '8');
  const b = argsFor('jNQXAC9IVRw', '/tmp/x', {});
  assert.equal(b[b.indexOf('--concurrent-fragments') + 1], '1'); assert.ok(!b.join(' ').includes('dashy'));
  assert.equal(formatFor('audio'), 'bestaudio/best[height<=360]/best');
});

test('15.12: audio asks the default player first (mweb first wasted a whole download on format 18)', async () => {
  const fs = await import('node:fs');
  const R = await import('./yt-route.js'); R._reset?.(); R._setWarp?.(null);
  const log = '/tmp/fake-ytdlp-' + process.pid + '.log', bin = '/tmp/fake-ytdlp-' + process.pid + '.sh';
  fs.writeFileSync(bin, `#!/bin/sh
echo "$@" >> ${log}
case "$*" in *player_client=mweb*) echo "ERROR: [youtube] x: Sign in to confirm you’re not a bot" >&2; exit 1;; esac
while [ "$1" != "-o" ]; do shift; done; echo data > "$2"; echo "TITLE:ok"; exit 0
`, { mode: 0o755 });
  fs.rmSync(log, { force: true });
  const r = await directDownload('jNQXAC9IVRw', '/tmp/direct-sc-' + process.pid, { bin, clients: ['mweb', '', 'tv,web_safari'], withCaptions: false, log: {} });
  assert.equal(r.client, '');
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(calls.length, 1, 'the default player succeeds first - mweb is not tried at all');
  assert.ok(!calls[0].includes('--proxy'), 'straight from the server address');
  assert.equal(R.routeState?.().direct?.resting ?? false, false, 'the address is not put to rest');
});

test('16.12: through WARP a sound download gets the info with the default player, then the media straight from the server', async () => {
  const fs = await import('node:fs');
  const R = await import('./yt-route.js'); R._reset?.(); R._setWarp('socks5://127.0.0.1:40000');
  const log = '/tmp/fake-ytdlp-w' + process.pid + '.log', bin = '/tmp/fake-ytdlp-w' + process.pid + '.sh';
  const out = '/tmp/direct-w-' + process.pid;
  fs.writeFileSync(bin, `#!/bin/sh
echo "$@" >> ${log}
case "$*" in
  *" -J "*) echo '{"title":"ok","formats":[{"format_id":"251","acodec":"opus","vcodec":"none","abr":130}]}'; exit 0;;
  *--load-info-json*) case "$*" in *--proxy*) echo "ERROR: unable to download video data: HTTP Error 403: Forbidden" >&2; exit 1;; esac; while [ "$1" != "-o" ]; do shift; done; echo data > "$2"; echo "TITLE:ok"; echo "FMT:251|NA|130"; exit 0;;
  *) echo "ERROR: unable to download video data: HTTP Error 403: Forbidden" >&2; exit 1;;
esac
`, { mode: 0o755 });
  fs.rmSync(log, { force: true });
  const r = await directDownload('jNQXAC9IVRw', out, { bin, clients: ['mweb', '', 'tv,web_safari'], withCaptions: false, log: {} });
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  const infoCall = calls.find(c => c.includes(' -J '));
  const mediaCall = calls.find(c => c.includes('--load-info-json'));
  assert.equal(r.client, ''); assert.ok(infoCall && infoCall.includes('--proxy'));
  assert.ok(!infoCall.includes('player_client') && !infoCall.includes('dashy'), infoCall);
  assert.ok(mediaCall && !mediaCall.includes('--proxy'), 'media came straight from the server');
  assert.equal(fs.readFileSync(out, 'utf8').trim(), 'data');
  R._setWarp(null); R._reset?.(); fs.rmSync(out, { force: true });
});

test('10.12 (owner): YouTube gave only its old 360p file -> the next player type is tried; the best wins', async () => {
  const fs = await import('node:fs');
  const { lowScore, parseFormat } = await import('./youtube-direct.js');
  assert.deepEqual(parseFormat('18|360|96'), { id: '18', height: 360, abr: 96 });
  assert.equal(lowScore(parseFormat('18|360|96'), 'video', 1080) > 0, true);
  assert.equal(lowScore(parseFormat('137+140|1080|129'), 'video', 1080), 0);
  assert.equal(lowScore(parseFormat('251|NA|135'), 'audio'), 0);
  assert.equal(lowScore(parseFormat('18|360|96'), 'audio') > 0, true);
  assert.equal(lowScore(null, 'video', 1080), 0, 'no format line (other sites): trusted as before');

  const R = await import('./yt-route.js'); R._reset?.(); R._setWarp?.(null);
  const log = '/tmp/fake-ytdlp-q' + process.pid + '.log', bin = '/tmp/fake-ytdlp-q' + process.pid + '.sh';
  // the default player: 360p only; tv: 1080p
  fs.writeFileSync(bin, `#!/bin/sh
echo "$@" >> ${log}
F="18|360|96"; case "$*" in *player_client=tv*) F="137+140|1080|129";; esac
while [ "$1" != "-o" ]; do shift; done; echo "$F" > "$2"; echo "TITLE:ok"; echo "FMT:$F"; exit 0
`, { mode: 0o755 });
  fs.rmSync(log, { force: true });
  const out = '/tmp/direct-q-' + process.pid;
  const r = await directDownload('jNQXAC9IVRw', out, { bin, mode: 'video', height: 1080, clients: ['mweb', '', 'tv,web_safari', 'android_vr'], withCaptions: false, log: {} });
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.ok(!calls[0].includes('player_client'), 'a video asks the default player first');
  assert.equal(r.client, 'tv,web_safari');
  assert.equal(fs.readFileSync(out, 'utf8').trim(), '137+140|1080|129');
  assert.equal(calls.length, 2, 'stops at the first good one');
  assert.ok(!fs.existsSync(out + '.low'));

  // every player gives 360p (the video has no more): the 360p file is used, not a failure
  fs.writeFileSync(bin, `#!/bin/sh
while [ "$1" != "-o" ]; do shift; done; echo low > "$2"; echo "TITLE:ok"; echo "FMT:18|360|96"; exit 0
`, { mode: 0o755 });
  const r2 = await directDownload('jNQXAC9IVRw', out, { bin, mode: 'video', height: 1080, clients: ['', 'tv'], withCaptions: false, log: {} });
  assert.equal(fs.readFileSync(out, 'utf8').trim(), 'low'); assert.ok(r2.bytes > 0);
  R._reset?.();
});

test('15.12: deferred captions return at once and finish in the background', async () => {
  const fs = await import('node:fs');
  const R = await import('./yt-route.js'); R._reset?.(); R._setWarp?.(null);
  const bin = '/tmp/fake-ytdlp-cap-' + process.pid + '.sh';
  fs.writeFileSync(bin, `#!/bin/sh
case "$*" in *write-subs*) sleep 2; exit 0;; esac
while [ "$1" != "-o" ]; do shift; done; echo data > "$2"; echo "TITLE:ok"; exit 0
`, { mode: 0o755 });
  const out = '/tmp/direct-cap-' + process.pid;
  const t0 = Date.now();
  const r = await directDownload('jNQXAC9IVRw', out, { bin, clients: [''], withCaptions: true, deferCaptions: true, log: {} });
  const waited = Date.now() - t0;
  assert.ok(r.bytes > 0);
  assert.ok(r.captionsPromise, 'the background captions promise is handed back');
  assert.ok(waited < 1800, 'the download did not wait ~2 s for the captions (waited ' + waited + ' ms)');
  await r.captionsPromise; // the copy waits for this, playback never does
  assert.ok(Date.now() - t0 >= 1900, 'the captions really ran in the background');
  R._reset?.();
});

test('16.12: a WARP 403 only fails that player type, the next WARP player type still downloads', async () => {
  const fs = await import('node:fs');
  const R = await import('./yt-route.js'); R._reset?.(); R._setWarp('socks5://127.0.0.1:40000');
  const log = '/tmp/fake-ytdlp-w403-' + process.pid + '.log', bin = '/tmp/fake-ytdlp-w403-' + process.pid + '.sh';
  const out = '/tmp/direct-w403-' + process.pid;
  fs.writeFileSync(bin, `#!/bin/sh
echo "$@" >> ${log}
case "$*" in
  *--proxy*) case "$*" in *player_client=tv*) ;; *) echo "ERROR: unable to download video data: HTTP Error 403: Forbidden" >&2; exit 1;; esac;;
  *) echo "ERROR: [youtube] x: Sign in to confirm you’re not a bot" >&2; exit 1;;
esac
while [ "$1" != "-o" ]; do shift; done; echo good > "$2"; echo "TITLE:ok"; echo "FMT:251|NA|130"; exit 0
`, { mode: 0o755 });
  fs.rmSync(log, { force: true });
  const r = await directDownload('jNQXAC9IVRw', out, { bin, clients: ['', 'tv,web_safari'], withCaptions: false, log: {} });
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  // 23.12: the WARP info request comes first (it fails here), then the server's own address, then WARP's player types.
  assert.equal(calls.length, 4, calls.join('\n'));
  assert.ok(calls[0].includes(' -J ') && calls[0].includes('--proxy'), 'split info request comes first');
  assert.ok(!calls[1].includes('--proxy'));
  assert.ok(calls[2].includes('--proxy') && !calls[2].includes('player_client=tv'), 'WARP default 403 did not stop the loop');
  assert.ok(calls[3].includes('--proxy') && calls[3].includes('player_client=tv,web_safari'));
  assert.equal(r.client, 'tv,web_safari');
  assert.equal(fs.readFileSync(out, 'utf8').trim(), 'good');
  assert.equal(R.routeState().warp.resting, false, 'a WARP 403 is not the WARP address resting');
  fs.rmSync(out, { force: true }); R._reset?.();
});

test('16.12: a low file from direct leaves that address alone and WARP gets the better file once', async () => {
  const fs = await import('node:fs');
  const R = await import('./yt-route.js'); R._reset?.(); R._setWarp('socks5://127.0.0.1:40000');
  const log = '/tmp/fake-ytdlp-lowwarp-' + process.pid + '.log', bin = '/tmp/fake-ytdlp-lowwarp-' + process.pid + '.sh';
  const out = '/tmp/direct-lowwarp-' + process.pid;
  fs.writeFileSync(bin, `#!/bin/sh
echo "$@" >> ${log}
case "$*" in
  *" -J "*) echo '{"title":"ok","formats":[{"format_id":"251","acodec":"opus","vcodec":"none","abr":130}]}'; exit 0;;
  *--load-info-json*) while [ "$1" != "-o" ]; do shift; done; echo full > "$2"; echo "TITLE:ok"; echo "FMT:251|NA|130"; exit 0;;
  *) while [ "$1" != "-o" ]; do shift; done; echo low > "$2"; echo "TITLE:ok"; echo "FMT:18|360|96"; exit 0;;
esac
`, { mode: 0o755 });
  fs.rmSync(log, { force: true });
  await directDownload('jNQXAC9IVRw', out, { bin, clients: ['', 'tv,web_safari'], withCaptions: false, log: {} });
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  // 23.12: WARP+direct first - the server's own address is never knocked, no low file at all.
  assert.equal(calls.length, 2, calls.join('\n'));
  assert.ok(calls[0].includes(' -J ') && calls[0].includes('--proxy'), 'WARP info');
  assert.ok(calls[1].includes('--load-info-json') && !calls[1].includes('--proxy'), 'WARP info, direct media');
  assert.equal(fs.readFileSync(out, 'utf8').trim(), 'full');
  fs.rmSync(out, { force: true }); fs.rmSync(out + '.low', { force: true }); R._reset?.();
});

test('16.12: argsFor can download a file from saved info without a URL, and uses WARP only when asked', () => {
  const a = argsFor('jNQXAC9IVRw', '/tmp/x', { infoFile: '/tmp/info.json' });
  assert.ok(a.includes('--load-info-json') && a[a.indexOf('--load-info-json') + 1] === '/tmp/info.json');
  assert.ok(!a.includes('jNQXAC9IVRw') && !a.includes('--extractor-args'));
  assert.ok(!a.includes('--proxy'));
  const b = argsFor('jNQXAC9IVRw', '/tmp/x', { infoFile: '/tmp/info.json', proxy: 'socks5://127.0.0.1:40000' });
  assert.equal(b[b.indexOf('--proxy') + 1], 'socks5://127.0.0.1:40000');
});

test('16.12: WARP asks only for the video info, then the media comes straight from the server', async () => {
  const fs = await import('node:fs');
  const R = await import('./yt-route.js'); R._reset?.(); R._setWarp('socks5://127.0.0.1:40000');
  const log = '/tmp/fake-ytdlp-split-' + process.pid + '.log', bin = '/tmp/fake-ytdlp-split-' + process.pid + '.sh';
  const out = '/tmp/direct-split-' + process.pid;
  fs.writeFileSync(bin, `#!/bin/sh
echo "$@" >> ${log}
case "$*" in
  *" -J "*) echo '{"title":"Split Song","formats":[{"format_id":"251","acodec":"opus","vcodec":"none","abr":130}]}'; exit 0;;
  *--load-info-json*) while [ "$1" != "-o" ]; do shift; done; echo media > "$2"; echo "TITLE:Split Song"; echo "FMT:251|NA|130"; exit 0;;
  *) echo "ERROR: [youtube] x: Sign in to confirm you’re not a bot" >&2; exit 1;;
esac
`, { mode: 0o755 });
  fs.rmSync(log, { force: true });
  const r = await directDownload('jNQXAC9IVRw', out, { bin, clients: [''], withCaptions: false, log: {} });
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  // 23.12: no player request from the server's own address at all (it was refused on nearly every first try).
  assert.equal(calls.length, 2, calls.join('\n'));
  assert.ok(calls[0].includes(' -J ') && calls[0].includes('--proxy socks5://127.0.0.1:40000'), 'info through WARP');
  assert.ok(calls[1].includes('--load-info-json') && !calls[1].includes('--proxy'), 'media straight from the server');
  assert.equal(r.title, 'Split Song');
  assert.equal(fs.readFileSync(out, 'utf8').trim(), 'media');
  assert.ok(!fs.existsSync(out + '.warp-info.json'), 'saved info is deleted');
  const st = R.routeState();
  assert.equal(st.direct.resting, false, 'the server address was not knocked'); assert.equal(st.direct.bot, 0); assert.equal(st.warp.ok, 1);
  fs.rmSync(out, { force: true }); R._reset?.();
});

test('16.12: if the direct media is refused, the same WARP info downloads the media through WARP', async () => {
  const fs = await import('node:fs');
  const R = await import('./yt-route.js'); R._reset?.(); R._setWarp('socks5://127.0.0.1:40000');
  const log = '/tmp/fake-ytdlp-splitw-' + process.pid + '.log', bin = '/tmp/fake-ytdlp-splitw-' + process.pid + '.sh';
  const out = '/tmp/direct-splitw-' + process.pid;
  fs.writeFileSync(bin, `#!/bin/sh
echo "$@" >> ${log}
case "$*" in
  *" -J "*) echo '{"title":"Split Song","formats":[{"format_id":"251","acodec":"opus","vcodec":"none","abr":130}]}'; exit 0;;
  *--load-info-json*)
    case "$*" in *--proxy*) ;; *) echo "ERROR: unable to download video data: HTTP Error 403: Forbidden" >&2; exit 1;; esac
    while [ "$1" != "-o" ]; do shift; done; echo warpmedia > "$2"; echo "FMT:251|NA|130"; exit 0;;
  *) echo "ERROR: [youtube] x: Sign in to confirm you’re not a bot" >&2; exit 1;;
esac
`, { mode: 0o755 });
  fs.rmSync(log, { force: true });
  const r = await directDownload('jNQXAC9IVRw', out, { bin, clients: [''], withCaptions: false, log: {} });
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(calls.length, 3, calls.join('\n'));
  assert.ok(calls[1].includes('--load-info-json') && !calls[1].includes('--proxy'));
  assert.ok(calls[2].includes('--load-info-json') && calls[2].includes('--proxy socks5://127.0.0.1:40000'));
  assert.equal(fs.readFileSync(out, 'utf8').trim(), 'warpmedia');
  assert.equal(R.routeState().warp.resting, false);
  fs.rmSync(out, { force: true }); R._reset?.();
});

// 23.12 (owner: fastest, never blocked, holds under load)
test('23.12: the same video asked again reuses YouTube\'s answer - no new knock', async () => {
  const fs = await import('node:fs');
  const R = await import('./yt-route.js'); R._reset?.(); R._setWarp('socks5://127.0.0.1:40000');
  const log = '/tmp/fake-ytdlp-cache-' + process.pid + '.log', bin = '/tmp/fake-ytdlp-cache-' + process.pid + '.sh';
  const out = '/tmp/direct-cache-' + process.pid;
  const exp = Math.floor(Date.now() / 1000) + 6 * 3600;
  fs.writeFileSync(bin, `#!/bin/sh
echo "$@" >> ${log}
case "$*" in
  *" -J "*) echo '{"title":"S","formats":[{"format_id":"251","url":"https://r1.googlevideo.com/videoplayback?expire=${exp}&x=1","acodec":"opus","vcodec":"none","abr":130}]}'; exit 0;;
  *--load-info-json*) while [ "$1" != "-o" ]; do shift; done; echo media > "$2"; echo "TITLE:S"; echo "FMT:251|NA|130"; exit 0;;
  *) echo "ERROR: [youtube] x: Sign in to confirm you’re not a bot" >&2; exit 1;;
esac
`, { mode: 0o755 });
  fs.rmSync(log, { force: true });
  await directDownload('jNQXAC9IVRw', out, { bin, clients: [''], withCaptions: false, log: {} });
  await directDownload('jNQXAC9IVRw', out, { bin, clients: [''], withCaptions: false, log: {} });
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(calls.filter(c => c.includes(' -J ')).length, 1, calls.join('\n'));
  assert.equal(calls.length, 3);
  assert.equal(R.routeState().infoCache, 1);
  fs.rmSync(out, { force: true }); R._reset?.();
});

test('23.12: a quiet refusal (no media offered) twice stops the way; the background lanes rest', async () => {
  const fs = await import('node:fs');
  const R = await import('./yt-route.js'); R._reset?.(); R._setWarp('socks5://127.0.0.1:40000');
  const log = '/tmp/fake-ytdlp-soft-' + process.pid + '.log', bin = '/tmp/fake-ytdlp-soft-' + process.pid + '.sh';
  fs.writeFileSync(bin, `#!/bin/sh
echo "$@" >> ${log}
echo "ERROR: [youtube] x: Requested format is not available. Use --list-formats for a list of available formats" >&2; exit 1
`, { mode: 0o755 });
  fs.rmSync(log, { force: true });
  await assert.rejects(R.background.run(true, () => directDownload('jNQXAC9IVRw', '/tmp/direct-soft-' + process.pid, { bin, clients: ['', 'tv', 'android_vr', 'mweb'], withCaptions: false, log: {} })), /not a bot/);
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(calls.length, 2, 'two player types, not all four: ' + calls.join('\n'));
  assert.equal(R.routeState().news.warp.resting, true, 'the news rest that way');
  assert.equal(R.routeState().warp.resting, false, 'the owner\'s downloads are not touched');
  R._reset?.();
});

test('23.12: at most 3 player requests at once for the owner, 1 for the background; the rest wait', async () => {
  const R = await import('./yt-route.js'); R._reset?.();
  let now = 0, peak = 0;
  const job = () => R.ytGate(async () => { now++; peak = Math.max(peak, now); await new Promise(r => setTimeout(r, 20)); now--; return 1; });
  const r = await Promise.all(Array.from({ length: 10 }, job));
  assert.equal(r.length, 10); assert.equal(peak, 3);
  now = 0; peak = 0;
  await R.background.run(true, () => Promise.all(Array.from({ length: 5 }, job)));
  assert.equal(peak, 1);
  R._reset?.();
});

test('23.12: a "not a bot" on WARP asks the keeper to heal WARP', async () => {
  const fs = await import('node:fs');
  const R = await import('./yt-route.js'); R._reset?.();
  fs.rmSync('/tmp/yt-route-test/warp-heal-request', { force: true });
  R.noteResult('warp', false, 'Sign in to confirm you’re not a bot');
  assert.ok(fs.existsSync('/tmp/yt-route-test/warp-heal-request'));
  R._reset?.();
});

test('23.12: YouTube\'s sound file 251 at 99 kbit/s is not "low"', () => {
  assert.equal(lowScore({ id: '251', height: null, abr: 99.47 }, 'audio'), 0);
  assert.ok(lowScore({ id: '18', height: 360, abr: 96 }, 'audio') > 0);
  assert.ok(lowScore({ id: '139', height: null, abr: 48 }, 'audio') > 0);
});

test('24.12 (owner 233): media straight from the server is fetched in 2M ranges, never through WARP', async () => {
  const fs = await import('node:fs');
  const { directChunk } = await import('./youtube-direct.js');
  assert.equal(directChunk({}), '2M');
  assert.equal(directChunk({ BRANCH2_DIRECT_CHUNK: '10M' }), '10M');
  assert.equal(directChunk({ BRANCH2_DIRECT_CHUNK: 'off' }), null);
  const R = await import('./yt-route.js'); R._reset?.(); R._setWarp('socks5://127.0.0.1:40000');
  const log = '/tmp/fake-ytdlp-chunk-' + process.pid + '.log', bin = '/tmp/fake-ytdlp-chunk-' + process.pid + '.sh';
  const out = '/tmp/direct-chunk-' + process.pid;
  fs.writeFileSync(bin, `#!/bin/sh
echo "$@" >> ${log}
case "$*" in
  *" -J "*) echo '{"title":"Chunk Song","formats":[{"format_id":"251","acodec":"opus","vcodec":"none","abr":130}]}'; exit 0;;
  *--load-info-json*) case "$*" in *--proxy*) echo "ERROR: unable to download video data: HTTP Error 403: Forbidden" >&2; exit 1;; esac; while [ "$1" != "-o" ]; do shift; done; echo media > "$2"; echo "TITLE:Chunk Song"; echo "FMT:251|NA|130"; exit 0;;
  *) echo "ERROR: [youtube] x: Sign in to confirm you’re not a bot" >&2; exit 1;;
esac
`, { mode: 0o755 });
  fs.rmSync(log, { force: true });
  delete process.env.BRANCH2_DIRECT_CHUNK;
  const r = await directDownload('jNQXAC9IVRw', out, { bin, clients: [''], withCaptions: false, log: {} });
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  const mediaCall = calls.find(c => c.includes('--load-info-json'));
  assert.ok(mediaCall && mediaCall.includes('--http-chunk-size 2M'), 'the straight media is asked in ranges: ' + mediaCall);
  assert.ok(!mediaCall.includes('--proxy'), 'the media itself needs no proxy knock');
  assert.equal(r.title, 'Chunk Song');
  assert.equal(fs.readFileSync(out, 'utf8').trim(), 'media');
  fs.rmSync(out, { force: true }); R._reset?.();
});
