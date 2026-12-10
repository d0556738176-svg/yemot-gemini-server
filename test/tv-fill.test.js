import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readdirSync, statSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ffmpegStatic from 'ffmpeg-static';
import { SYSTEM_FFMPEG } from '../live-relay.js';
import { existsSync } from 'node:fs';
// The server's own ffmpeg (as the filler uses); ffmpeg-static where there is none.
const ffmpeg = [...SYSTEM_FFMPEG, '/usr/local/bin/ffmpeg'].find(b => existsSync(b)) || ffmpegStatic;
import { missingRanges, nameToMs, msToName, hourRange, fillRange } from '../tv-fill.js';
import { parseMedia } from '../tv-dvr.js';

test('Israel wall-clock names and hours', () => {
  const ms = nameToMs('20261209-153143');
  assert.equal(new Date(ms).toISOString(), '2026-12-09T13:31:43.000Z');
  assert.equal(msToName(ms), '20261209-153143');
  assert.deepEqual(hourRange('20260701-10').map(x => new Date(x).toISOString()), ['2026-07-01T07:00:00.000Z', '2026-07-01T08:00:00.000Z']);
});

test('what no piece covers, holes under 4 s ignored', () => {
  const P = [{ start: 0, end: 600000 }, { start: 699000, end: 1300000 }, { start: 1302000, end: 3500000 }];
  assert.deepEqual(missingRanges(P, 0, 3600000), [[600000, 699000], [3500000, 3600000]]);
  assert.deepEqual(missingRanges([], 0, 3600000), [[0, 3600000]]);
});

test('playlist segments get their wall-clock times', () => {
  const p = parseMedia('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:7\n#EXT-X-MAP:URI="init.mp4"\n#EXT-X-PROGRAM-DATE-TIME:2026-12-09T14:00:00Z\n#EXTINF:6,\na.m4s\n#EXTINF:6,\nb.m4s\n', 'https://cdn/x/p.m3u8');
  assert.equal(p.segs[1].at - p.segs[0].at, 6000); assert.equal(p.segs[0].map, 'https://cdn/x/init.mp4'); assert.equal(p.windowSec, 12);
});

// Some ffmpeg-static builds crash decoding MPEG-TS on certain machines (a CI sandbox): then the test cannot say anything about our code.
const canDecodeTs = (() => {
  const t = path.join(os.tmpdir(), 'tsprobe-' + process.pid + '.ts');
  const a = spawnSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=duration=1', '-c:a', 'aac', '-f', 'mpegts', t]);
  const b = spawnSync(ffmpeg, ['-loglevel', 'error', '-y', '-i', t, '-f', 'null', '-']);
  return a.status === 0 && b.status === 0;
})();
test('a hole is cut out of the stream window into its own piece', { timeout: 120000, skip: !canDecodeTs && 'this ffmpeg cannot decode MPEG-TS here' }, async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'fill-'));
  const rec = path.join(tmp, 'rec'), dir = path.join(rec, '2'); spawnSync('mkdir', ['-p', dir]);
  // The stream: 40 segments of 6 s, newest ending "now" (CDN time).
  const now = nameToMs('20261209-151000') + 30000;
  const segs = [];
  for (let i = 0; i < 40; i++) {
    const f = path.join(tmp, 'seg' + i + '.ts');
    spawnSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=' + (300 + i * 20) + ':duration=6', '-c:a', 'aac', '-f', 'mpegts', f]);
    segs.push(f);
  }
  const t0 = now - 40 * 6000;
  const pl = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:1\n' + segs.map((f, i) => '#EXT-X-PROGRAM-DATE-TIME:' + new Date(t0 + i * 6000).toISOString() + '\n#EXTINF:6.0,\nseg' + i + '.ts').join('\n') + '\n';
  writeFileSync(path.join(rec, '.args-2.json'), JSON.stringify(['-i', 'https://cdn.test/live/p.m3u8', '-headers', 'Referer: https://x/\r\n']));
  const fetchImpl = async url => {
    const u = new URL(url);
    if (u.pathname.endsWith('.m3u8')) return new Response(pl);
    const n = u.pathname.split('/').pop(); return new Response(readFileSync(path.join(tmp, n)));
  };
  // Recorded: 15:07:00-15:08:00 and 15:09:30 on (a 90 s hole), 64 kbit/s MP3.
  const mk = (name, sec) => spawnSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=' + sec, '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '64k', path.join(dir, name + '.mp3')]);
  mk('20261209-150700', 60); mk('20261209-150930', 20);
  const lag = 3 * 6000; // the recorder plays 3 segments behind; the playlist's newest ends "now"
  const got = await fillRange({ key: '2', dir, recDir: rec, from: nameToMs('20261209-150700'), to: nameToMs('20261209-150950'), bin: ffmpeg, fetchImpl, log: {}, now });
  const names = readdirSync(dir).sort();
  assert.ok(names.includes('20261209-150800.mp3'), names.join(','));
  const sec = statSync(path.join(dir, '20261209-150800.mp3')).size / 8000;
  assert.ok(got >= 90 && sec >= 90 && sec <= 97, 'filled ' + got + ' / ' + sec + ' s (lag ' + lag + ')');
});

test('the age of a signed stream token (channel 12)', async () => {
  const { tokenAgeMs } = await import('../branch2-tv.js');
  const tok = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ path: '/k12dvr/master.m3u8', timestamp: 1796825184627 })).toString('base64url') + '.sig';
  assert.equal(tokenAgeMs('https://cdn/k12dvr/master.m3u8?b-in-range=0-800&token=' + tok, 1796825184627 + 41 * 60000), 41 * 60000);
  assert.equal(tokenAgeMs('https://cdn/live/p.m3u8'), null);
});
